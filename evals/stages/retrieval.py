"""Stage ``retrieval``: record what search returns for every golden-set question.

For each question it writes one line to the run's ``retrieval.jsonl``: the
final chunks the model would see (``RETRIEVAL_K``, normally 5) and the pool
they were picked from (``RETRIEVAL_FETCH_K``, normally 20), each as
``[record_id, source]``, best first. The pool is the same search asked for
more chunks; for MMR, which picks from the nearest chunks, it is those
nearest chunks. Nothing is scored here: the grade stage applies
``evals/graders/code/retrieval.py``.

It reads the ``dev`` database and no chat model. Question embeddings come
from ``evals/cache/vectors.json`` (``embed_all``), so watsonx is called only
for a question whose wording is new. It is cheap, so every run records it
afresh.
"""

from __future__ import annotations

import numpy as np

from config.settings import DATABASE_URL, RETRIEVAL_FETCH_K, RETRIEVAL_K, RETRIEVAL_SEARCH_TYPE
from evals.experiments.corpus_search import HybridRetriever, embed_all, load_corpus
from evals.stages.results_folder import ResultsFolder, record_stage, write_lines
from src.db.connection import create_db_engine
from src.retrieval.search import nearest_chunks, search_postgres


def _live_search(questions: list[dict], vectors: dict[str, np.ndarray]) -> list[tuple[list, list]]:
    """The live Postgres search's final chunks and pool for each question."""
    engine = create_db_engine(DATABASE_URL)
    found = []
    for question in questions:
        text = question["question"]
        vector = vectors[text].tolist()
        if RETRIEVAL_SEARCH_TYPE == "mmr":
            pool = [(str(row.id), row.source) for row in nearest_chunks(engine, vector, RETRIEVAL_FETCH_K)]
        else:
            pool = [(c.record_id, c.source) for c in search_postgres(engine, text, vector, RETRIEVAL_SEARCH_TYPE, RETRIEVAL_FETCH_K)]
        if RETRIEVAL_SEARCH_TYPE in ("hybrid", "similarity"):
            # These rank once and cut, so the final chunks are the pool's first ones: one search instead of two.
            final = pool[:RETRIEVAL_K]
        else:
            final = [(c.record_id, c.source) for c in search_postgres(engine, text, vector, RETRIEVAL_SEARCH_TYPE, RETRIEVAL_K)]
        found.append((final, pool))
    return found


def run_retrieval(results: ResultsFolder, questions: list[dict]) -> None:
    """Search for every question with the run's search and write ``retrieval.jsonl``.

    Args:
        results: The results folder; its ``search`` picks the live search or an in-memory hybrid one.
        questions: Golden-set questions.
    """
    vectors = embed_all({question["question"] for question in questions})
    if results.search == "live":
        found = _live_search(questions, vectors)
        corpus = load_corpus().fingerprint()
        settings = {"search_type": RETRIEVAL_SEARCH_TYPE, "k": RETRIEVAL_K, "pool": RETRIEVAL_FETCH_K}
    else:
        retriever = HybridRetriever(named_only=results.search == "hybrid-named", k=RETRIEVAL_FETCH_K)
        pools = [[(c.record_id, c.source) for c in retriever.invoke(q["question"])] for q in questions]
        found = [(pool[:RETRIEVAL_K], pool) for pool in pools]
        corpus = retriever.corpus.fingerprint()
        settings = {"search_type": results.search, "k": RETRIEVAL_K, "pool": RETRIEVAL_FETCH_K}
    rows = [
        {"id": question["id"], "question": question["question"], "corpus": corpus, "final": final, "pool": pool}
        for question, (final, pool) in zip(questions, found)
    ]
    write_lines(results.path("retrieval.jsonl"), rows)
    record_stage(results, "retrieval", corpus=corpus, settings=settings, questions=len(rows))
    print(f"retrieval: recorded {len(rows)} questions.")
