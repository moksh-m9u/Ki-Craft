"""Stage ``retrieval``: record what search returns for every golden-set question.

For each question it writes one line to the run's ``retrieval.jsonl``: the
final chunks the model would see (``RETRIEVAL_K``, normally 5) and the pool
they were picked from (``POOL_K``, 20), each as ``[record_id, source]``, best
first. The pool is the same search asked for more chunks; for MMR, which
picks from the nearest chunks, it is those nearest chunks. Nothing is scored here: the grade stage applies
``evals/graders/code/retrieval.py``.

It reads the ``dev`` database and no chat model. Question embeddings come
from ``evals/cache/vectors.json`` (``embed_all``), so watsonx is called only
for a question whose wording is new. It is cheap, so every run records it
afresh.
"""

from __future__ import annotations

import numpy as np

from config.settings import DATABASE_URL, RETRIEVAL_K
from evals.shared.corpus_search import POOL_K, HybridRetriever, embed_all, load_corpus
from evals.shared.mmr_search import mmr_search
from evals.stages.results_folder import ResultsFolder, record_stage, write_lines
from src.chunk import Chunk
from src.db.connection import create_db_engine
from src.retrieval.search import search_postgres


def _pairs(chunks: list[Chunk]) -> list[tuple[str, str]]:
    """Chunks as the ``[record_id, source]`` pairs the records hold."""
    return [(chunk.record_id, chunk.source) for chunk in chunks]


def _database_search(questions: list[dict], vectors: dict[str, np.ndarray], mmr: bool) -> list[tuple[list, list]]:
    """The final chunks and pool of the live hybrid search, or of MMR, for each question."""
    engine = create_db_engine(DATABASE_URL)
    found = []
    for question in questions:
        text = question["question"]
        vector = vectors[text].tolist()
        if mmr:
            # MMR picks its final chunks from the nearest ones, so those are its pool.
            final, pool = mmr_search(engine, vector, RETRIEVAL_K)
            found.append((_pairs(final), _pairs(pool)))
        else:
            # Hybrid ranks once and cuts, so the final chunks are the pool's first ones: one search instead of two.
            pool = _pairs(search_postgres(engine, text, vector, POOL_K))
            found.append((pool[:RETRIEVAL_K], pool))
    return found


def run_retrieval(results: ResultsFolder, questions: list[dict]) -> None:
    """Search for every question with the run's search and write ``retrieval.jsonl``.

    Args:
        results: The results folder; its ``search`` picks the live search or an in-memory hybrid one.
        questions: Golden-set questions.
    """
    vectors = embed_all({question["question"] for question in questions})
    if results.search in ("live", "mmr"):
        found = _database_search(questions, vectors, mmr=results.search == "mmr")
        corpus = load_corpus().fingerprint()
    else:
        retriever = HybridRetriever(named_only=results.search == "hybrid-named", k=POOL_K)
        pools = [_pairs(retriever.invoke(q["question"])) for q in questions]
        found = [(pool[:RETRIEVAL_K], pool) for pool in pools]
        corpus = retriever.corpus.fingerprint()
    settings = {"search_type": "hybrid" if results.search == "live" else results.search, "k": RETRIEVAL_K, "pool": POOL_K}
    rows = [
        {"id": question["id"], "question": question["question"], "corpus": corpus, "final": final, "pool": pool}
        for question, (final, pool) in zip(questions, found)
    ]
    write_lines(results.path("retrieval.jsonl"), rows)
    record_stage(results, "retrieval", corpus=corpus, settings=settings, questions=len(rows))
    print(f"retrieval: recorded {len(rows)} questions.")
