"""Stage ``retrieval``: record what search returns for every golden-set question.

For each question it writes the final chunks the model would see and the pool
they came from, best first. An identity holds the record id and source. For
expanded evidence it also holds the document's chunk position. The pool is
the same search asked for more chunks; for MMR, which
picks from the nearest chunks, it is those nearest chunks. Nothing is scored here: the grade stage applies
``evals/graders/code/retrieval.py``.

It reads the ``dev`` database and no chat model. Question embeddings come
from ``evals/cache/vectors.json`` (``embed_all``), so the embedding Space is called only
for a question whose wording is new. It is cheap, so every run records it
afresh.
"""

from __future__ import annotations

from config.settings import RETRIEVAL_K
from evals.graders.code.retrieval import ChunkMatch
from evals.shared.corpus_search import POOL_K, embed_all
from evals.shared.searches import open_search
from evals.stages.results_folder import ResultsFolder, record_stage, write_lines
from src.chunk import Chunk


def _identities(chunks: list[Chunk], include_position: bool) -> list[ChunkMatch]:
    """Record the identities needed to grade against the selected evidence format."""
    if include_position:
        return [(chunk.record_id, chunk.source, chunk.chunk_id) for chunk in chunks]
    return [(chunk.record_id, chunk.source) for chunk in chunks]


def run_retrieval(results: ResultsFolder, questions: list[dict]) -> None:
    """Search for every question with the run's search and write ``retrieval.jsonl``.

    Args:
        results: The results folder; its ``search`` picks the search (``evals/shared/searches.py``).
        questions: Golden-set questions.
    """
    # Embed every new wording in one go; each search then reads the cache.
    embed_all({question["question"] for question in questions})
    search, corpus = open_search(results.search)
    found = []
    for question in questions:
        final, pool = search.final_and_pool(question["question"])
        include_position = "evidence" in question
        found.append((_identities(final, include_position), _identities(pool, include_position)))
    settings = {"search_type": "hybrid" if results.search == "live" else results.search, "k": RETRIEVAL_K, "pool": POOL_K}
    rows = [
        {"id": question["id"], "question": question["question"], "corpus": corpus, "final": final, "pool": pool}
        for question, (final, pool) in zip(questions, found)
    ]
    write_lines(results.path("retrieval.jsonl"), rows)
    record_stage(results, "retrieval", corpus=corpus, settings=settings, questions=len(rows))
    print(f"retrieval: recorded {len(rows)} questions.")
