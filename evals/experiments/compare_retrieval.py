"""Compare retrieval strategies on the golden set, without touching the production search.

``evals/stages/retrieval.py`` records the search the API runs today. This script asks
what else would do better. It crosses two choices:

* **What is searched with** (the query variant), each built once per question:
  ``question`` as typed; ``rewrite``, a search query Gemini rewrites it into;
  ``hyde``, a short passage Gemini writes as a datasheet might answer it, whose
  embedding is searched with instead of the question's (HyDE, "hypothetical
  document embeddings"); ``summary hyde``, the same written in the form of the
  chunk summaries the index embeds; ``q + ...``, the question with one of those
  added rather than replaced (Query2doc); and ``fusion``, the four single texts
  searched and their rankings merged.
* **How chunks are picked** (the method): similarity, MMR, keyword search
  (BM25), hybrid (embedding and keyword rankings merged with RRF), and three
  ways to use the documents a question is about.

Gemini is called only to build the variants, three calls per question, and the
text is saved in ``query_variants.json`` with the prompts that made it and the
question it was made from; a later run reuses it unless a prompt, the model or
the question's wording changes, so every strategy sees the same text and
the numbers can be reproduced. No answer is generated. The search methods
themselves (embedding, BM25, RRF, hybrid) live in ``evals/shared/corpus_search.py`` and run
in memory over every stored chunk; this script adds the query variants, MMR
and the per-document variant, and scores everything with the same rules as the
pipeline (``evals/graders/code/retrieval.py``). Results are saved to
``results/retrieval-comparison.json`` (with ``-held-out`` or ``-reviewed`` in
the name for those runs), with a worked example of hybrid search on
``EXAMPLE_QUESTION``, for the website's evaluation page.

Usage:
    python -m evals.experiments.compare_retrieval
    python -m evals.experiments.compare_retrieval --reviewed-only
"""

from __future__ import annotations

import argparse
import json
import time
from collections.abc import Callable
from pathlib import Path

import numpy as np
from langchain_core.messages import HumanMessage
from langchain_core.vectorstores.utils import maximal_marginal_relevance

from config.settings import GEMINI_API_KEY, GENERATION_MODEL, GENERATION_PROVIDER
from evals.shared.corpus_search import (
    FINAL_K, MERGE_DEPTH, POOL_K, Corpus, Search, embed_all, hybrid_ranking, load_corpus, mentioned_documents, rrf, tokens,
)
from evals.shared.rate_limit import wait_for_next_call
from evals.dataset import load_questions
from evals.graders.code.retrieval import QuestionScore, grouped, score_question, summarise
from evals.shared.stats import paired_difference
from src.models.llm import create_llm

HERE = Path(__file__).parent
VARIANTS_FILE = HERE / "query_variants.json"
RESULTS_DIR = HERE / "results"
# The question the saved worked example of hybrid search follows (its answer is in lm555 chunk 8).
EXAMPLE_QUESTION = "lm555-08"

PROMPTS = {
    "rewrite": (
        "Rewrite this question as a keyword search query for a library of electronics datasheets and application "
        "notes. Keep the part numbers it names and add no others. Add the parameter names, synonyms and units a "
        "datasheet would use for what is asked. Plain text, no LaTeX, one line, at most 25 words. "
        "Reply with the query only.\n\nQuestion: {question}"
    ),
    "hyde": (
        "Write the short passage (2 or 3 sentences) a datasheet or application note would contain to answer this "
        "question, in datasheet wording: parameter names, test conditions and units. Name only the part numbers "
        "the question names. The passage is used only to find the real one, so leave out any value you are unsure "
        "of. Plain text, no LaTeX. Reply with the passage only.\n\nQuestion: {question}"
    ),
    # The index embeds the vision model's chunk summaries, not datasheet text, so this HyDE copies their form.
    "summary_hyde": (
        "A search index holds one summary per datasheet section, written like this: \"This chunk details <what the "
        "section covers: part number, parameters, conditions and values>. Questions this chunk answers: 1. ... "
        "2. ...\" Write the summary of the section that would answer the question below, in that form: two or "
        "three sentences, then two questions. Name only the part numbers the question names, and leave out any "
        "value you are unsure of. Plain text, no LaTeX. Reply with the summary only.\n\nQuestion: {question}"
    ),
}


def generate_variants(questions: list[dict]) -> dict[str, dict[str, str]]:
    """Return each question's ``rewrite``, ``hyde`` and ``summary_hyde`` text, calling Gemini only for what is missing.

    A variant is made again when its prompt or the model changed since it was
    saved, and all three when the question's wording changed (each entry keeps
    the ``question`` it was made from). Temperature is 0, so a run gives the same text as far as the model
    allows. Calls are paced for the free tier, and the file is saved after each
    question, so an interrupted run keeps what it made.

    Returns:
        ``{question_id: {"question": text, "rewrite": text, "hyde": text, "summary_hyde": text}}``.
    """
    saved = json.loads(VARIANTS_FILE.read_text()) if VARIANTS_FILE.exists() else {}
    stale = {
        kind for kind, prompt in PROMPTS.items()
        if saved.get("prompts", {}).get(kind) != prompt or saved.get("model") != GENERATION_MODEL
    }
    variants: dict[str, dict[str, str]] = saved.get("questions", {})
    for entry in variants.values():
        for kind in stale:
            entry.pop(kind, None)
    model = None
    for question in questions:
        entry = variants.setdefault(question["id"], {})
        if entry.get("question") != question["question"]:
            entry.clear()
            entry["question"] = question["question"]
        for kind, prompt in PROMPTS.items():
            if kind in entry:
                continue
            if model is None:
                model = create_llm(GENERATION_PROVIDER, GENERATION_MODEL, GEMINI_API_KEY, temperature=0, max_tokens=300)
            started = time.monotonic()
            reply = model.client.invoke([HumanMessage(prompt.format(question=question["question"]))])
            entry[kind] = " ".join(reply.text.split())
            snapshot = {"model": GENERATION_MODEL, "prompts": PROMPTS, "questions": variants}
            VARIANTS_FILE.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n")
            wait_for_next_call(started)
    return variants


Method = Callable[[Search, Corpus], tuple[list[int], list[int]]]


def _mmr(search: Search, corpus: Corpus, pool: list[int], lambda_mult: float) -> list[int]:
    """Pick ``FINAL_K`` from ``pool`` with LangChain's MMR, nearest first, as the API does."""
    picked = maximal_marginal_relevance(search.vector, [corpus.vectors[i] for i in pool], lambda_mult, FINAL_K)
    return [pool[i] for i in sorted(picked)]


def _per_document(search: Search, corpus: Corpus) -> list[int]:
    """Hybrid ranking that takes turns across the named documents, so each gets chunks in the final picks.

    With one named document it is a filter; with none, plain hybrid.
    """
    if len(search.named) < 2:
        return hybrid_ranking(search, corpus, search.named)
    lists = [hybrid_ranking(search, corpus, {document}) for document in sorted(search.named)]
    turns = [item for group in zip(*lists) for item in group]
    return turns + [item for item in hybrid_ranking(search, corpus, search.named) if item not in turns]


METHODS: dict[str, Method] = {
    "similarity": lambda s, c: (s.dense[:FINAL_K], s.dense[:POOL_K]),
    "mmr 0.5": lambda s, c: (_mmr(s, c, s.dense[:POOL_K], .5), s.dense[:POOL_K]),
    "mmr 0.9": lambda s, c: (_mmr(s, c, s.dense[:POOL_K], .9), s.dense[:POOL_K]),
    "similarity, 8 chunks": lambda s, c: (s.dense[:8], s.dense[:POOL_K]),
    "keyword": lambda s, c: (s.words[:FINAL_K], s.words[:POOL_K]),
    "hybrid": lambda s, c: (hybrid_ranking(s, c, set())[:FINAL_K], hybrid_ranking(s, c, set())[:POOL_K]),
    "hybrid, named docs": lambda s, c: (hybrid_ranking(s, c, s.named)[:FINAL_K], hybrid_ranking(s, c, s.named)[:POOL_K]),
    "hybrid, per named doc": lambda s, c: (_per_document(s, c)[:FINAL_K], _per_document(s, c)[:POOL_K]),
    "hybrid, chosen docs": lambda s, c: (hybrid_ranking(s, c, s.own)[:FINAL_K], hybrid_ranking(s, c, s.own)[:POOL_K]),
}

def query_texts(question: str, variants: dict[str, str]) -> dict[str, tuple[str, str]]:
    """Each query variant as ``(text to embed, text for keyword search)``.

    ``question``, ``rewrite``, ``hyde`` and ``summary hyde`` search with that
    text alone; the ``q + ...`` variants (Query2doc) search with the question
    plus it. Keyword search scores each distinct query word once
    (``Corpus.keyword``), so the question's words count once whatever the
    added text says; repeating the question, as the Query2doc paper does for
    a BM25 that weighs repeated query words, would change nothing here.
    """
    alone = {
        "question": question,
        "rewrite": variants["rewrite"],
        "hyde": variants["hyde"],
        "summary hyde": variants["summary_hyde"],
    }
    texts = {kind: (text, text) for kind, text in alone.items()}
    for kind in ["rewrite", "hyde", "summary hyde"]:
        combined = f"{question}\n{alone[kind]}"
        texts[f"q + {kind}"] = (combined, combined)
    return texts


# Questions the prompts were tried on while they were written; --held-out leaves them out.
PROMPT_TRIAL_QUESTIONS = {"lm317-08", "lm317-10", "lm317-14", "an699-11", "selection-02", "selection-05"}
BASELINE = ("mmr 0.5", "question")

VARIANTS = [
    "question", "rewrite", "hyde", "summary hyde", "q + rewrite", "q + hyde", "q + summary hyde", "fusion",
]


def build_searches(question: dict, variants: dict[str, str], vectors: dict[str, np.ndarray], corpus: Corpus) -> dict[str, Search]:
    """The ``Search`` of each query variant for one question."""
    named = mentioned_documents(question["question"], set(corpus.sources))
    own = {source["document"] for source in question["sources"]} if "sources" in question else {question["document"]}
    single = {
        kind: Search(corpus.dense(vectors[dense]), corpus.keyword(words), vectors[dense], named, own)
        for kind, (dense, words) in query_texts(question["question"], variants).items()
    }
    alone = [single[kind] for kind in ["question", "rewrite", "hyde", "summary hyde"]]
    single["fusion"] = Search(
        rrf(*(search.dense for search in alone)),
        rrf(*(search.words for search in alone)),
        vectors[question["question"]],
        named,
        own,
    )
    return single


def worked_example(question: dict, search: Search, corpus: Corpus) -> dict:
    """How hybrid search ranks one question's chunks, step by step, for the evaluation page.

    Returns the embedding ranking's top 6 with cosine similarity, the BM25
    ranking's top 5, how rare each question word is (BM25's idf), and the
    hybrid top 5 with each chunk's rank in both rankings and its RRF score.
    """
    relevant = set(question["relevant_record_ids"])
    similarity = corpus.unit @ (search.vector / np.linalg.norm(search.vector))

    def chunk(i: int) -> dict:
        return {"source": corpus.sources[i], "chunk_id": corpus.chunks[i].chunk_id, "relevant": corpus.ids[i] in relevant}

    def rank(ranking: list[int], i: int) -> int | None:
        return ranking.index(i) + 1 if i in ranking[:MERGE_DEPTH] else None

    merged = []
    for i in rrf(search.dense, search.words)[:FINAL_K]:
        dense, words = rank(search.dense, i), rank(search.words, i)
        score = sum(1 / (60 + r) for r in (dense, words) if r)
        merged.append(chunk(i) | {"dense_rank": dense, "keyword_rank": words, "rrf": round(score, 4)})
    return {
        "id": question["id"],
        "question": question["question"],
        "words": [
            {"word": word, "chunks": sum(1 for counts in corpus.terms if word in counts), "idf": round(corpus.idf(word), 2)}
            for word in dict.fromkeys(tokens(question["question"]))
        ],
        "dense": [chunk(i) | {"similarity": round(float(similarity[i]), 3)} for i in search.dense[:6]],
        "keyword": [chunk(i) for i in search.words[:FINAL_K]],
        "hybrid": merged,
    }


def compare(questions: list[dict]) -> tuple[dict[tuple[str, str], list[QuestionScore]], dict | None]:
    """Score every method with every query variant; keys are ``(method, variant)``.

    Returns the scores and, when ``EXAMPLE_QUESTION`` is among the questions,
    its ``worked_example``.
    """
    variants = generate_variants(questions)
    corpus = load_corpus()
    texts = {
        dense for question in questions for dense, _ in query_texts(question["question"], variants[question["id"]]).values()
    }
    vectors = embed_all(texts)
    results: dict[tuple[str, str], list[QuestionScore]] = {}
    example = None
    for question in questions:
        searches = build_searches(question, variants[question["id"]], vectors, corpus)
        if question["id"] == EXAMPLE_QUESTION:
            example = worked_example(question, searches["question"], corpus)
        for method_name, method in METHODS.items():
            for variant in VARIANTS:
                final, pool = method(searches[variant], corpus)
                as_pairs = lambda items: [(corpus.ids[i], corpus.sources[i]) for i in items]  # noqa: E731
                results.setdefault((method_name, variant), []).append(
                    score_question(question, as_pairs(final), as_pairs(pool))
                )
    return results, example


def save(results: dict[tuple[str, str], list[QuestionScore]], example: dict | None, path: Path) -> None:
    """Write every strategy's per-question hits, its summary and the worked example as JSON.

    The website's evaluation page is built from this file
    (``evals/publish_site_data.py``); per-question hits let it
    compute any paired interval without rerunning the search.
    """
    scores = next(iter(results.values()))
    rows = [
        {
            "method": method, "variant": variant,
            "final_hit": summarise(question_scores)["final_hit"],
            "by_type": {kind: row["final_hit"] for kind, row in grouped(question_scores, "type").items()},
            "mrr": summarise(question_scores)["mrr"],
            "own_document": summarise(question_scores)["own_document"],
            "hits": [int(score.final_hit) for score in question_scores],
        }
        for (method, variant), question_scores in results.items()
    ]
    data = {
        "question_ids": [score.id for score in scores],
        "types": [score.type for score in scores],
        "final_k": FINAL_K,
        "rows": rows,
        "example": example,
    }
    path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")


def report(results: dict[tuple[str, str], list[QuestionScore]]) -> str:
    """One row per method and variant: the final-pick hit rate overall and per type, MRR and own-document rate."""
    types = ["text", "table", "figure", "not_stated", "selection"]
    header = f"{'method':<22} {'query':<17} {'all':>5} " + " ".join(f"{t[:9]:>9}" for t in types) + f" {'mrr':>5} {'own':>5}"
    lines = [header, "-" * len(header)]
    for method_name in METHODS:
        for variant in VARIANTS:
            scores = results[(method_name, variant)]
            total = summarise(scores)
            by_type = grouped(scores, "type")
            cells = " ".join(f"{by_type[t]['final_hit']:>9.0%}" if t in by_type else f"{'-':>9}" for t in types)
            lines.append(
                f"{method_name:<22} {variant:<17} {total['final_hit']:>5.0%} {cells}"
                f" {total['mrr']:>5.2f} {total['own_document']:>5.0%}"
            )
        lines.append("")
    return "\n".join(lines)


def significance(results: dict[tuple[str, str], list[QuestionScore]], best: int = 10) -> str:
    """The ``best`` strategies against the old live search (MMR), and against the best one that needs no LLM call."""
    no_llm = max((key for key in results if key[1] == "question"), key=lambda key: summarise(results[key])["final_hit"])
    lines = []
    for label, base in [("old live search (MMR)", BASELINE), (f"{no_llm[0]} / question (no LLM call)", no_llm)]:
        lines.append(f"Against the {label}, paired, 95% interval:")
        ranked = sorted(results, key=lambda key: -summarise(results[key])["final_hit"])[:best]
        for key in ranked:
            if key == base:
                continue
            hits = lambda scores: [score.final_hit for score in scores]  # noqa: E731
            difference, low, high = paired_difference(hits(results[base]), hits(results[key]))
            verdict = "real" if low > 0 else "worse" if high < 0 else "within noise"
            lines.append(f"  {key[0]:<22} {key[1]:<17} {difference:+6.1%}  [{low:+.1%}, {high:+.1%}]  {verdict}")
        lines.append("")
    return "\n".join(lines)


def main() -> None:
    """Parse arguments, compare every strategy, and print the table."""
    parser = argparse.ArgumentParser(description="Compare retrieval strategies on the golden set.")
    parser.add_argument("--reviewed-only", action="store_true", help="use only questions the owner has reviewed")
    parser.add_argument("--held-out", action="store_true", help="leave out the questions the prompts were tried on")
    args = parser.parse_args()
    questions = load_questions()
    if args.reviewed_only:
        questions = [question for question in questions if question["reviewed"]]
    if args.held_out:
        questions = [question for question in questions if question["id"] not in PROMPT_TRIAL_QUESTIONS]
    print(f"Questions: {len(questions)}. Final picks: {FINAL_K} (8 for 'similarity, 8 chunks'); pool: {POOL_K}.\n")
    results, example = compare(questions)
    print(report(results))
    print(significance(results))
    suffix = "-reviewed" * args.reviewed_only + "-held-out" * args.held_out
    path = RESULTS_DIR / f"retrieval-comparison{suffix}.json"
    save(results, example, path)
    print(f"Saved {path.relative_to(HERE.parents[1])}.")


if __name__ == "__main__":
    main()
