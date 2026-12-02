"""Compare retrieval strategies on the golden set, without touching the production search.

``score_retrieval.py`` scores the search the API runs today. This script asks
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
text is saved in ``query_variants.json`` with the prompts that made it; a later
run reuses it unless a prompt changes, so every strategy sees the same text and
the numbers can be reproduced. No answer is generated. Embeddings are cached in
``evals/cache/`` (not committed). Everything else runs in memory over every
stored chunk, read once from the ``dev`` database, and is scored with the same
rules as ``score_retrieval.py``.

Usage:
    python -m evals.compare_retrieval
    python -m evals.compare_retrieval --reviewed-only
"""

from __future__ import annotations

import argparse
import json
import math
import re
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from langchain_core.messages import HumanMessage
from langchain_core.vectorstores.utils import maximal_marginal_relevance

from config.settings import DATABASE_URL, GEMINI_API_KEY, GENERATION_MODEL, GENERATION_PROVIDER
from evals.score_retrieval import GOLDEN_SET, QuestionScore, grouped, score_question, summarise
from src.db.chunks import stored_chunks_query
from src.db.connection import create_db_engine
from src.db.schema import chunks
from src.embed import load_embedding_model
from src.llm import create_llm

HERE = Path(__file__).parent
VARIANTS_FILE = HERE / "query_variants.json"
VECTOR_CACHE = HERE / "cache" / "vectors.json"

FINAL_K = 5
POOL_K = 20
# How many results of each ranking a merge (RRF) looks at.
MERGE_DEPTH = 50
# Gemini's free tier allows 15 requests a minute per model; stay just under it.
SECONDS_PER_CALL = 4.2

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
    """Return each question's ``rewrite`` and ``hyde`` text, calling Gemini only for what is missing.

    A variant is made again when its prompt or the model changed since it was
    saved. Temperature is 0, so a run gives the same text as far as the model
    allows. Calls are paced for the free tier, and the file is saved after each
    question, so an interrupted run keeps what it made.

    Returns:
        ``{question_id: {"rewrite": text, "hyde": text}}``.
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
            time.sleep(max(0.0, SECONDS_PER_CALL - (time.monotonic() - started)))
    return variants


def embed_all(texts: set[str]) -> dict[str, np.ndarray]:
    """Embed each text with the model the chunks were embedded with, reusing cached vectors."""
    cache: dict[str, list[float]] = json.loads(VECTOR_CACHE.read_text()) if VECTOR_CACHE.exists() else {}
    missing = sorted(texts - cache.keys())
    if missing:
        model = load_embedding_model()
        for text in missing:
            cache[text] = model.embed_query(text)
        VECTOR_CACHE.parent.mkdir(exist_ok=True)
        VECTOR_CACHE.write_text(json.dumps(cache))
    return {text: np.array(cache[text], dtype=np.float32) for text in texts}


TOKEN = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")


def tokens(text: str) -> list[str]:
    """Lower-case words and numbers, keeping decimals such as ``1.25`` whole."""
    return TOKEN.findall(text.lower())


@dataclass
class Corpus:
    """Every stored chunk, held in memory for the comparison.

    Attributes:
        ids: Record ids, in one fixed order that every array below follows.
        sources: Each chunk's document.
        vectors: The embeddings, as stored.
        unit: The embeddings scaled to length 1, so a dot product is cosine similarity.
        terms: Each chunk's word counts for keyword search, over its summary, text and tables.
    """

    ids: list[str]
    sources: list[str]
    vectors: np.ndarray
    unit: np.ndarray
    terms: list[Counter]

    def dense(self, vector: np.ndarray) -> list[int]:
        """Chunk positions by cosine similarity to ``vector``, best first; ties keep record-id order."""
        scores = self.unit @ (vector / np.linalg.norm(vector))
        return [int(i) for i in np.lexsort((self.ids, -scores))]

    def keyword(self, text: str, k1: float = 1.2, b: float = .75) -> list[int]:
        """Chunk positions by BM25 score for the words of ``text``, best first; chunks sharing no word are left out.

        BM25 adds, for each query word a chunk contains, how rare the word is
        across chunks (idf) times how often the chunk uses it, damped so that
        repeats and long chunks do not dominate (``k1`` and ``b``, the usual values).
        """
        lengths = [sum(counts.values()) for counts in self.terms]
        average = sum(lengths) / len(lengths)
        scores = np.zeros(len(self.ids))
        for word in set(tokens(text)):
            holders = [i for i, counts in enumerate(self.terms) if word in counts]
            if not holders:
                continue
            idf = math.log(1 + (len(self.ids) - len(holders) + .5) / (len(holders) + .5))
            for i in holders:
                count = self.terms[i][word]
                scores[i] += idf * count * (k1 + 1) / (count + k1 * (1 - b + b * lengths[i] / average))
        return [int(i) for i in np.argsort(-scores, kind="stable") if scores[i] > 0]


def load_corpus() -> Corpus:
    """Read every stored chunk with its embedding from the ``dev`` database."""
    with create_db_engine(DATABASE_URL).connect() as connection:
        rows = list(connection.execute(stored_chunks_query(chunks.c.embedding)))
    vectors = np.array([np.array(row.embedding, dtype=np.float32) for row in rows])
    tables = [" ".join(re.sub(r"<[^>]+>", " ", table) for table in row.tables_html or []) for row in rows]
    return Corpus(
        ids=[str(row.id) for row in rows],
        sources=[row.source for row in rows],
        vectors=vectors,
        unit=vectors / np.linalg.norm(vectors, axis=1, keepdims=True),
        terms=[Counter(tokens(f"{row.summary} {row.raw_text or ''} {table}")) for row, table in zip(rows, tables)],
    )


def rrf(*rankings: list[int], k: int = 60) -> list[int]:
    """Merge rankings by Reciprocal Rank Fusion: each item scores ``1 / (k + rank)`` per ranking it is in."""
    score: dict[int, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking[:MERGE_DEPTH], start=1):
            score[item] = score.get(item, 0) + 1 / (k + rank)
    return sorted(score, key=lambda item: -score[item])


def mentioned_documents(question: str, sources: set[str]) -> set[str]:
    """The documents whose part number the question names.

    A document matches on its name's number (``317`` for ``lm317``, ``555``
    for both ``lm555`` and ``ne555``), so ``SE555`` or ``LM317T`` still match.
    """
    text = question.lower()
    found = set()
    for source in sources:
        number = re.sub(r"^[a-z]+", "", source.lower())
        if number and re.search(rf"(?<!\d){number}(?!\d)", text):
            found.add(source)
    return found


@dataclass(frozen=True)
class Search:
    """One question's rankings for one query variant, which every method picks from.

    Attributes:
        dense: Chunk positions by embedding similarity.
        words: Chunk positions by keyword score.
        vector: The vector MMR measures relevance against.
        named: Documents the question names (``mentioned_documents``).
        own: The question's own documents, as a user who chose them would.
    """

    dense: list[int]
    words: list[int]
    vector: np.ndarray
    named: set[str]
    own: set[str]


Method = Callable[[Search, Corpus], tuple[list[int], list[int]]]


def _within(ranking: list[int], corpus: Corpus, documents: set[str]) -> list[int]:
    """Keep only chunks of ``documents``; all of ``ranking`` when the set is empty."""
    return [i for i in ranking if corpus.sources[i] in documents] if documents else ranking


def _mmr(search: Search, corpus: Corpus, pool: list[int], lambda_mult: float) -> list[int]:
    """Pick ``FINAL_K`` from ``pool`` with LangChain's MMR, nearest first, as the API does."""
    picked = maximal_marginal_relevance(search.vector, [corpus.vectors[i] for i in pool], lambda_mult, FINAL_K)
    return [pool[i] for i in sorted(picked)]


def _hybrid(search: Search, corpus: Corpus, documents: set[str]) -> list[int]:
    """Embedding and keyword rankings within ``documents``, merged with RRF."""
    return rrf(_within(search.dense, corpus, documents), _within(search.words, corpus, documents))


def _per_document(search: Search, corpus: Corpus) -> list[int]:
    """Hybrid ranking that takes turns across the named documents, so each gets chunks in the final picks.

    With one named document it is a filter; with none, plain hybrid.
    """
    if len(search.named) < 2:
        return _hybrid(search, corpus, search.named)
    lists = [_hybrid(search, corpus, {document}) for document in sorted(search.named)]
    turns = [item for group in zip(*lists) for item in group]
    return turns + [item for item in _hybrid(search, corpus, search.named) if item not in turns]


METHODS: dict[str, Method] = {
    "similarity": lambda s, c: (s.dense[:FINAL_K], s.dense[:POOL_K]),
    "mmr 0.5 (live)": lambda s, c: (_mmr(s, c, s.dense[:POOL_K], .5), s.dense[:POOL_K]),
    "mmr 0.9": lambda s, c: (_mmr(s, c, s.dense[:POOL_K], .9), s.dense[:POOL_K]),
    "similarity, 8 chunks": lambda s, c: (s.dense[:8], s.dense[:POOL_K]),
    "keyword": lambda s, c: (s.words[:FINAL_K], s.words[:POOL_K]),
    "hybrid": lambda s, c: (_hybrid(s, c, set())[:FINAL_K], _hybrid(s, c, set())[:POOL_K]),
    "hybrid, named docs": lambda s, c: (_hybrid(s, c, s.named)[:FINAL_K], _hybrid(s, c, s.named)[:POOL_K]),
    "hybrid, per named doc": lambda s, c: (_per_document(s, c)[:FINAL_K], _per_document(s, c)[:POOL_K]),
    "hybrid, chosen docs": lambda s, c: (_hybrid(s, c, s.own)[:FINAL_K], _hybrid(s, c, s.own)[:POOL_K]),
}

# Query2doc keeps the question and adds the generated text. Keyword search repeats the question so its own
# words still outweigh the added ones (the paper repeats it 5 times beside a longer passage).
QUESTION_REPEATS = 3


def query_texts(question: str, variants: dict[str, str]) -> dict[str, tuple[str, str]]:
    """Each query variant as ``(text to embed, text for keyword search)``.

    ``question``, ``rewrite``, ``hyde`` and ``summary hyde`` search with that
    text alone; the ``q + ...`` variants search with the question plus it.
    """
    alone = {
        "question": question,
        "rewrite": variants["rewrite"],
        "hyde": variants["hyde"],
        "summary hyde": variants["summary_hyde"],
    }
    texts = {kind: (text, text) for kind, text in alone.items()}
    for kind in ["rewrite", "hyde", "summary hyde"]:
        texts[f"q + {kind}"] = (f"{question}\n{alone[kind]}", " ".join([question] * QUESTION_REPEATS + [alone[kind]]))
    return texts


# Questions the prompts were tried on while they were written; --held-out leaves them out.
PROMPT_TRIAL_QUESTIONS = {"lm317-08", "lm317-10", "lm317-14", "an699-11", "selection-02", "selection-05"}
LIVE = ("mmr 0.5 (live)", "question")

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


def compare(questions: list[dict]) -> dict[tuple[str, str], list[QuestionScore]]:
    """Score every method with every query variant; keys are ``(method, variant)``."""
    variants = generate_variants(questions)
    corpus = load_corpus()
    texts = {
        dense for question in questions for dense, _ in query_texts(question["question"], variants[question["id"]]).values()
    }
    vectors = embed_all(texts)
    results: dict[tuple[str, str], list[QuestionScore]] = {}
    for question in questions:
        searches = build_searches(question, variants[question["id"]], vectors, corpus)
        for method_name, method in METHODS.items():
            for variant in VARIANTS:
                final, pool = method(searches[variant], corpus)
                as_pairs = lambda items: [(corpus.ids[i], corpus.sources[i]) for i in items]  # noqa: E731
                results.setdefault((method_name, variant), []).append(
                    score_question(question, as_pairs(final), as_pairs(pool))
                )
    return results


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


def paired_difference(base: list[QuestionScore], other: list[QuestionScore], rounds: int = 10000) -> tuple[float, float, float]:
    """How much better ``other`` hits than ``base`` on the same questions, with a 95% bootstrap interval.

    Each round redraws the questions with replacement and takes the mean of the
    per-question differences (1, 0 or -1). When the interval stays above 0, the
    lead is unlikely to be luck in which questions the set happens to hold.

    Returns:
        The difference in hit rate, and the interval's low and high ends.
    """
    differences = np.array([int(b.final_hit) - int(a.final_hit) for a, b in zip(base, other)])
    draws = np.random.default_rng(0).integers(0, len(differences), (rounds, len(differences)))
    means = differences[draws].mean(axis=1)
    return float(differences.mean()), float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def significance(results: dict[tuple[str, str], list[QuestionScore]], best: int = 10) -> str:
    """The ``best`` strategies against the live setting, and against the best one that needs no LLM call."""
    no_llm = max((key for key in results if key[1] == "question"), key=lambda key: summarise(results[key])["final_hit"])
    lines = []
    for label, base in [("live setting", LIVE), (f"{no_llm[0]} / question (no LLM call)", no_llm)]:
        lines.append(f"Against the {label}, paired, 95% interval:")
        ranked = sorted(results, key=lambda key: -summarise(results[key])["final_hit"])[:best]
        for key in ranked:
            if key == base:
                continue
            difference, low, high = paired_difference(results[base], results[key])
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
    questions = json.loads(GOLDEN_SET.read_text())["questions"]
    if args.reviewed_only:
        questions = [question for question in questions if question["reviewed"]]
    if args.held_out:
        questions = [question for question in questions if question["id"] not in PROMPT_TRIAL_QUESTIONS]
    print(f"Questions: {len(questions)}. Final picks: {FINAL_K} (8 where named); pool: {POOL_K}.\n")
    results = compare(questions)
    print(report(results))
    print(significance(results))


if __name__ == "__main__":
    main()
