"""Retrieval: find the stored chunks that answer a question.

The chunks live in Postgres (``src/db/schema.py``); pgvector compares the
question's embedding with every chunk's. ``PostgresRetriever`` is what the API
builds per request, ``search_postgres`` applies the search type (similarity,
MMR, or score threshold, with parameters from ``config/settings.py``), and
``retrieve_chunks`` is a traced run so retrieval shows up as its own child
run inside the ``AnswerQuery`` trace.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

import numpy as np
from langchain_core.embeddings import Embeddings
from langchain_core.vectorstores.utils import maximal_marginal_relevance
from langsmith import traceable
from sqlalchemy import Engine, Row

from config.settings import (
    RETRIEVAL_FETCH_K,
    RETRIEVAL_K,
    RETRIEVAL_LAMBDA_MULT,
    RETRIEVAL_SCORE_THRESHOLD,
    RETRIEVAL_SEARCH_TYPE,
)
from src.chunk import Chunk
from src.db.chunks import chunk_from_row, stored_chunks_query
from src.db.schema import chunks
from src.logger import get_logger

logger = get_logger(__name__)


def nearest_chunks(engine: Engine, vector: list[float], n: int) -> list[Row]:
    """The ``n`` chunks whose embeddings are closest to ``vector``, nearest first.

    pgvector's ``<=>`` operator is cosine distance (0 = same direction).
    Every row is compared: an exact scan, fast at this size; an HNSW index
    can be added when the corpus grows.

    Args:
        engine: The Postgres engine (``src/db/connection.py``).
        vector: The question's embedding.
        n: How many chunks to return.

    Returns:
        Rows of ``stored_chunks_query`` plus ``embedding`` and ``distance``.
    """
    distance = chunks.c.embedding.cosine_distance(vector)
    # Ties (identical embeddings) are broken by record id so the order never varies.
    query = (
        stored_chunks_query(chunks.c.embedding, distance.label("distance"))
        .order_by(distance, chunks.c.id)
        .limit(n)
    )
    with engine.connect() as connection:
        return list(connection.execute(query))


def search_postgres(engine: Engine, vector: list[float], search_type: str, k: int) -> list[Chunk]:
    """Find chunks for one question embedding with the configured search type.

    The types are the search types of LangChain's vector store retrievers:

    * ``similarity``: the ``k`` nearest chunks.
    * ``mmr``: the ``RETRIEVAL_FETCH_K`` nearest (at least ``k``), then
      LangChain's ``maximal_marginal_relevance`` keeps ``k`` that are
      relevant and unlike each other (``RETRIEVAL_LAMBDA_MULT``), returned
      nearest first.
    * ``similarity_score_threshold``: the ``k`` nearest whose score,
      1 minus the cosine distance, is at least ``RETRIEVAL_SCORE_THRESHOLD``.

    Args:
        engine: The Postgres engine.
        vector: The question's embedding.
        search_type: One of ``RETRIEVAL_SEARCH_TYPES``.
        k: How many chunks to return (fewer for the threshold type).

    Returns:
        The chunks, best first.

    Raises:
        ValueError: If ``search_type`` is not a known search type.
    """
    if search_type == "similarity":
        rows = nearest_chunks(engine, vector, k)
    elif search_type == "mmr":
        pool = nearest_chunks(engine, vector, max(k, RETRIEVAL_FETCH_K))
        picked = maximal_marginal_relevance(
            np.array(vector, dtype=np.float32), [row.embedding for row in pool], RETRIEVAL_LAMBDA_MULT, k
        )
        # Nearest first, not in the order MMR picked them: the order sets the
        # C1..C5 labels and which figures fit under the image cap.
        rows = [pool[i] for i in sorted(picked)]
    elif search_type == "similarity_score_threshold":
        rows = [row for row in nearest_chunks(engine, vector, k) if 1 - row.distance >= RETRIEVAL_SCORE_THRESHOLD]
    else:
        raise ValueError(f"Unknown search type {search_type!r}")
    return [chunk_from_row(row) for row in rows]


class Retriever(Protocol):
    """Anything that turns a question into chunks, best first.

    ``PostgresRetriever`` is the one the API uses; tests pass small fakes.
    """

    def invoke(self, query: str) -> list[Chunk]:
        """Return the chunks for ``query``."""
        ...


@dataclass(frozen=True)
class PostgresRetriever:
    """Embeds a question and searches Postgres; ``invoke`` matches a LangChain retriever's.

    Attributes:
        engine: The Postgres engine.
        embedding_model: The model the chunks were embedded with.
        k: How many chunks each question returns.
        search_type: One of ``RETRIEVAL_SEARCH_TYPES``.
    """

    engine: Engine
    embedding_model: Embeddings
    k: int = RETRIEVAL_K
    search_type: str = RETRIEVAL_SEARCH_TYPE

    def invoke(self, query: str) -> list[Chunk]:
        """Return the chunks for ``query`` (one watsonx call, one or two SQL queries)."""
        return search_postgres(self.engine, self.embedding_model.embed_query(query), self.search_type, self.k)


def _trace_documents(chunks: list[Chunk]) -> dict:
    """Record the chunks in the layout LangSmith shows as retrieved documents.

    LangSmith renders a ``retriever`` run's output as a list of documents when
    each has ``page_content`` and ``metadata``, as LangChain's ``Document``
    does. The figure paths are left out; the trace attaches the figures sent.
    """
    return {
        "documents": [
            {
                "type": "Document",
                "page_content": chunk.summary,
                "metadata": {
                    "record_id": chunk.record_id,
                    "source": chunk.source,
                    "chunk_id": chunk.chunk_id,
                    "tables": len(chunk.tables_html),
                    "figures": len(chunk.image_paths),
                },
            }
            for chunk in chunks
        ]
    }


@traceable(run_type="retriever", name="RetrieveChunks", process_outputs=_trace_documents)
def retrieve_chunks(retriever: Retriever, query: str) -> list[Chunk]:
    """Run retrieval and return matching chunks.

    Args:
        retriever: The retriever to ask, usually a ``PostgresRetriever``.
        query: The user's question.

    Returns:
        List of retrieved document chunks.
    """
    chunks = retriever.invoke(query)
    total_images = sum(len(chunk.image_paths) for chunk in chunks)
    total_tables = sum(len(chunk.tables_html) for chunk in chunks)
    logger.info(
        "Retrieved %d chunks (%d images, %d tables)",
        len(chunks),
        total_images,
        total_tables,
    )
    return chunks
