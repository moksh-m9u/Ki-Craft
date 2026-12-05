"""MMR search over the database, the live search before 2026-12-03, kept only so the evaluation can re-run it.

MMR (maximal marginal relevance) takes the ``POOL_K`` chunks whose embeddings
are nearest the question's (``src/retrieval/search.py:nearest_chunks``, the
same query the API's hybrid search uses) and keeps ``FINAL_K`` that are
relevant and unlike each other, with LangChain's ``maximal_marginal_relevance``
at ``LAMBDA_MULT`` (1 ranks purely by relevance, 0 purely by variety). The
kept chunks come back nearest first, as the old API returned them: that order
set the prompt's ``C1`` to ``C5`` labels and which figures fit under the
image cap.

The API no longer ships it; the pipeline's ``mmr`` search
(``evals/stages/results_folder.py``) answers and records with it, so the old
baseline in ``evals/results/<model>-live-mmr/`` can be measured again on the
current corpus. ``evals/experiments/compare_retrieval.py`` has its own
in-memory MMR over the same pool, to try other ``LAMBDA_MULT`` values.
"""

from __future__ import annotations

import numpy as np
from langchain_core.vectorstores.utils import maximal_marginal_relevance
from sqlalchemy import Engine

from config.settings import DATABASE_URL
from evals.shared.corpus_search import FINAL_K, POOL_K, embed_all
from src.chunk import Chunk
from src.db.chunks import chunk_from_row
from src.db.connection import create_db_engine
from src.retrieval.search import nearest_chunks

# The value the API ran with: LangChain's default.
LAMBDA_MULT = 0.5


def mmr_search(engine: Engine, vector: list[float], k: int = FINAL_K) -> tuple[list[Chunk], list[Chunk]]:
    """MMR's ``k`` chunks for one question, and the pool they were picked from.

    Args:
        engine: The Postgres engine (the ``dev`` database).
        vector: The question's embedding.
        k: How many chunks to keep.

    Returns:
        ``(final, pool)``: the kept chunks, nearest first, and the
        ``max(k, POOL_K)`` nearest chunks, nearest first.
    """
    rows = nearest_chunks(engine, vector, max(k, POOL_K))
    picked = maximal_marginal_relevance(np.array(vector, dtype=np.float32), [row.embedding for row in rows], LAMBDA_MULT, k)
    pool = [chunk_from_row(row) for row in rows]
    return [pool[i] for i in sorted(picked)], pool


class MMRRetriever:
    """MMR search as a retriever (``invoke(query) -> list[Chunk]``), so ``answer_query_stream`` can answer with it."""

    def __init__(self, k: int = FINAL_K) -> None:
        """Connect to the ``dev`` database; nothing is read until the first question."""
        self.engine = create_db_engine(DATABASE_URL)
        self.k = k

    def invoke(self, query: str) -> list[Chunk]:
        """The ``k`` chunks MMR keeps for ``query`` (one cached watsonx embedding)."""
        return mmr_search(self.engine, embed_all({query})[query].tolist(), self.k)[0]
