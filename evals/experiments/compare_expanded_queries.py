"""Benchmark query variants against the expanded golden set and the stored indexes.

The local ingestion model writes three query variants from each question alone.
The V1 experiment's rankers reuse those texts across methods. Gold evidence is
used only to score results and to identify the chosen-document upper bound.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from itertools import batched
from pathlib import Path

import numpy as np

from config.settings import EMBEDDING_BATCH_SIZE, SUMMARY_MODEL
from evals.dataset import GOLDEN_SET, golden_set_version, load_questions
from evals.experiments.compare_retrieval import METHODS, VARIANTS, build_searches, query_texts
from evals.graders.code.retrieval import score_question, summarise
from evals.shared.corpus_search import VECTOR_CACHE, load_corpus
from evals.shared.stats import paired_difference
from evals.stages.results_folder import RESULTS_DIR
from src.models.embed import load_embedding_model

DATASET = GOLDEN_SET.with_name("golden_set_expanded.json")
OUTPUT = RESULTS_DIR / "v2-query-variants"
SOURCE_LABEL = re.compile(r"\b(table|figure|section)\s+\d+(?:[.-]\d+)*[a-z]?\b", re.IGNORECASE)
NUMBER = re.compile(r"(?<![\w.])[+−-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:st|nd|rd|th)?")
PROMPTS = {
    "rewrite": (
        "Write one short search query for semiconductor datasheets. Start with the exact part number or document "
        "name and the parameter asked about. Keep package, suffix, chip revision, min/typ/max, units and test "
        "conditions when the question gives them. Add up to two specific datasheet synonyms. Never add a "
        "table number, figure number, part number or numerical value. Avoid generic tags. Output only the "
        "search query, at most 28 words."
    ),
    "hyde": (
        "Draft a short hypothetical datasheet excerpt about the requested specification. Use this format: "
        "[exact part from question] — [likely section heading]. This section specifies [parameter] "
        "for [variant and test conditions from the question]. Give a likely unit or parameter symbol if helpful. "
        "Spell any answer value as [unspecified]. Never guess a value or add a section, table or figure number. "
        "Never assume the question's premise is correct. Output two brief plain-text sentences, at most 55 words."
    ),
    "summary_hyde": (
        "Write a compact search index entry for the hypothetical electronics document chunk that would address "
        "the question. Start with the exact part or document and the parameter or circuit, then say what its "
        "table, figure or text covers. Keep any chip revision, package, test conditions, units and min/typ/max "
        "distinctions from the question. Follow the description with one 'Questions this chunk answers' question "
        "and up to two other search terms. Avoid generic openings. Never add a numerical value, locator or part "
        "that the question did not supply. Never assert the question's premise. "
        "Output only the entry, at most 70 words."
    ),
}


def _clean_output(output: str, question: str) -> str:
    """Remove unsupported numeric literals and numbered source locators from a query."""
    locators = {match.group().casefold() for match in SOURCE_LABEL.finditer(question)}
    numbers = {match.group().replace("−", "-") for match in NUMBER.finditer(question)}
    output = SOURCE_LABEL.sub(lambda m: m.group() if m.group().casefold() in locators else m.group(1), output)
    return NUMBER.sub(lambda m: m.group() if m.group().replace("−", "-") in numbers else "[unspecified]", output)


def _save(path: Path, data: object) -> None:
    """Replace a JSON file after writing its complete contents."""
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def _variants(questions: list[dict]) -> dict[str, dict[str, str]]:
    """Generate and checkpoint query texts with the cached Qwen ingestion model."""
    from mlx_vlm import generate, load
    from mlx_vlm.prompt_utils import apply_chat_template

    path = OUTPUT / "query-variants.json"
    saved = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    config = {"model": SUMMARY_MODEL, "prompts": PROMPTS}
    entries = saved["questions"] if saved.get("configuration") == config else {}
    model = processor = None

    for index, question in enumerate(questions, 1):
        entry = entries.setdefault(question["id"], {})
        if entry.get("question") != question["question"]:
            entry.clear()
            entry["question"] = question["question"]
        for kind, instruction in PROMPTS.items():
            if kind in entry:
                continue
            if model is None:
                model, processor = load(SUMMARY_MODEL)
            prompt = apply_chat_template(
                processor, model.config, f"{instruction}\n\nQuestion: {question['question']}",
                num_images=0, enable_thinking=False,
            )
            output = " ".join(generate(model, processor, prompt, max_tokens=120, temperature=0.0, verbose=False).text.split())
            if not output:
                raise ValueError(f"Qwen returned no text for {question['id']} ({kind})")
            entry[kind] = _clean_output(output, question["question"])
            _save(path, {"configuration": config, "questions": entries})
        if index % 10 == 0:
            print(f"Prepared variants for {index}/{len(questions)} questions")
    return entries


def _embeddings(texts: set[str]) -> dict[str, np.ndarray]:
    """Reuse the pipeline's cached vectors and checkpoint new variant embeddings by batch."""
    saved = json.loads(VECTOR_CACHE.read_text()) if VECTOR_CACHE.exists() else {}
    path = VECTOR_CACHE.with_name("expanded-query-variants.json")
    variant_cache = json.loads(path.read_text()) if path.exists() else {}
    missing = sorted(texts - saved.keys() - variant_cache.keys())
    if missing:
        path.parent.mkdir(parents=True, exist_ok=True)
        model = load_embedding_model()
        for index, batch in enumerate(batched(missing, EMBEDDING_BATCH_SIZE), 1):
            vectors = model.embed_documents(list(batch))
            variant_cache.update(zip(batch, vectors, strict=True))
            _save(path, variant_cache)
            print(f"Embedded new query batch {index}")
    cache = saved | variant_cache
    return {text: np.asarray(cache[text], dtype=np.float32) for text in texts}


def main() -> None:
    """Write each strategy's paired retrieval scores and the hybrid evidence rankings."""
    OUTPUT.mkdir(parents=True, exist_ok=True)
    questions = load_questions(DATASET)
    variants = _variants(questions)
    texts = {dense for q in questions for dense, _ in query_texts(q["question"], variants[q["id"]]).values()}
    vectors = _embeddings(texts)
    corpus = load_corpus()
    matches = [(c.record_id, c.source, c.chunk_id) for c in corpus.chunks]
    scores = defaultdict(list)
    hybrid_chunks = {}

    for q in questions:
        searches = build_searches(q, variants[q["id"]], vectors, corpus)
        hybrid_chunks[q["id"]] = {}
        for method, rank in METHODS.items():
            for variant in VARIANTS:
                final, pool = rank(searches[variant], corpus)
                final_matches = [matches[index] for index in final]
                score = score_question(q, final_matches, [matches[index] for index in pool])
                scores[method, variant].append(score)
                if method == "hybrid":
                    hybrid_chunks[q["id"]][variant] = final_matches

    rows = []
    for (method, variant), scored in scores.items():
        baseline = scores[method, "question"]
        paired = [(a.final_hit, b.final_hit) for a, b in zip(baseline, scored, strict=True) if a.final_hit is not None]
        base_hits, variant_hits = zip(*paired, strict=True)
        rows.append({
            "method": method,
            "variant": variant,
            **summarise(scored),
            "hits": [q.final_hit for q in scored],
            "delta_95_interval": paired_difference(list(base_hits), list(variant_hits)),
            "by_case": {
                case: summarise([score for q, score in zip(questions, scored, strict=True) if q["case"] == case])
                for case in dict.fromkeys(q["case"] for q in questions)
            },
        })
    _save(OUTPUT / "retrieval-comparison.json", {
        "dataset": DATASET.name,
        "dataset_hash": golden_set_version(DATASET),
        "corpus": corpus.fingerprint(),
        "model": SUMMARY_MODEL,
        "question_ids": [q["id"] for q in questions],
        "rows": rows,
        "hybrid_final_chunks": hybrid_chunks,
    })
    for row in rows:
        if row["method"] == "hybrid":
            print(f"{row['variant']:<18} top 5 {row['final_hit']:6.1%}  pool {row['pool_hit']:6.1%}")
    print(f"Saved retrieval results in {OUTPUT}")


if __name__ == "__main__":
    main()
