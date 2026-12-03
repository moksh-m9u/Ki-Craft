"""Retrieval: find the stored chunks that answer a question.

The chunks live in Postgres (``src/db/schema.py``). Two searches run there:
pgvector compares the question's embedding with every chunk's
(``nearest_chunks``), and BM25 scores the words the question shares with each
chunk (``keyword_chunks``). Hybrid search, the default, merges the two
rankings with Reciprocal Rank Fusion (``reciprocal_rank_fusion``).

``PostgresRetriever`` is what the API builds per request, ``search_postgres``
applies the search type (hybrid, similarity, MMR, or score threshold, with
parameters from ``config/settings.py``), and ``retrieve_chunks`` is a traced
run so retrieval shows up as its own child run inside the ``AnswerQuery``
trace.
"""

from __future__ import annotations

from collections.abc import Hashable
from dataclasses import dataclass
from typing import Protocol

import numpy as np
from langchain_core.embeddings import Embeddings
from langchain_core.vectorstores.utils import maximal_marginal_relevance
from langsmith import traceable
from sqlalchemy import Engine, Float, Row, text
from sqlalchemy.dialects.postgresql import UUID

from config.settings import (
    RETRIEVAL_FETCH_K,
    RETRIEVAL_K,
    RETRIEVAL_LAMBDA_MULT,
    RETRIEVAL_MERGE_DEPTH,
    RETRIEVAL_RRF_K,
    RETRIEVAL_SCORE_THRESHOLD,
    RETRIEVAL_SEARCH_TYPE,
)
from src.chunk import Chunk
from src.db.chunks import chunk_from_row, stored_chunks_query
from src.db.schema import chunks
from src.logger import get_logger

logger = get_logger(__name__)

# BM25's two constants, at the values most search engines use: k1 limits how
# much repeating a word helps (the fifth "RB" adds far less than the first),
# and b how much a long chunk's scores are scaled down (0 none, 1 fully).
BM25_K1 = 1.2
BM25_B = 0.75

# BM25 over every chunk sharing a word with the question, best first. The
# words come from search_words() (migration 0002), the rule chunks were
# indexed with; each question word counts once. Per word and chunk:
#   rarity  ln(1 + (chunks - holders + 0.5) / (holders + 0.5))
#   times   count * (k1 + 1) / (count + k1 * (1 - b + b * length / average length))
# The @@ test lets the GIN index on search_words skip chunks with none of the words.
_BM25_SCORES = text("""
    WITH question AS (SELECT array_agg(lexeme) AS words FROM unnest(search_words(:question))),
    corpus AS (SELECT count(*) AS chunks, avg(search_length) AS average_length FROM chunks),
    found AS (
        SELECT c.id, c.search_length, word.lexeme, array_length(word.positions, 1) AS count
        FROM chunks AS c CROSS JOIN question AS q, unnest(c.search_words) AS word
        WHERE c.search_words @@ websearch_to_tsquery('simple'::regconfig, array_to_string(q.words, ' or '))
          AND word.lexeme = ANY (q.words)
    ),
    holders AS (SELECT lexeme, count(*) AS holders FROM found GROUP BY lexeme)
    SELECT f.id, sum(
        ln(1 + (corpus.chunks - h.holders + 0.5) / (h.holders + 0.5))
        * f.count * (:k1 + 1) / (f.count + :k1 * (1 - :b + :b * f.search_length / corpus.average_length))
    ) AS score
    FROM found AS f JOIN holders AS h USING (lexeme) CROSS JOIN corpus
    GROUP BY f.id
""").columns(id=UUID(as_uuid=True), score=Float)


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


def keyword_chunks(engine: Engine, question: str, n: int) -> list[Row]:
    """The ``n`` chunks with the highest BM25 score for the words of ``question``, best first.

    BM25 adds, for each question word a chunk contains, how rare the word is
    across all chunks times how often this chunk uses it, damped so repeats
    and long chunks do not dominate (``BM25_K1``, ``BM25_B``). Chunks that
    share no word with the question are left out, so fewer than ``n`` may
    come back. Postgres computes everything; see ``_BM25_SCORES``.

    Args:
        engine: The Postgres engine.
        question: The user's question, as typed.
        n: How many chunks to return at most.

    Returns:
        Rows of ``stored_chunks_query`` plus ``score``.
    """
    scores = _BM25_SCORES.bindparams(question=question, k1=BM25_K1, b=BM25_B).subquery("scores")
    # Ties are broken by record id so the order never varies.
    query = (
        stored_chunks_query(scores.c.score)
        .join(scores, scores.c.id == chunks.c.id)
        .order_by(scores.c.score.desc(), chunks.c.id)
        .limit(n)
    )
    with engine.connect() as connection:
        return list(connection.execute(query))


def reciprocal_rank_fusion[T: Hashable](
    rankings: list[list[T]], k: int = RETRIEVAL_RRF_K, depth: int = RETRIEVAL_MERGE_DEPTH
) -> list[T]:
    """Merge rankings of record ids into one by Reciprocal Rank Fusion.

    The evaluation (``evals/experiments/corpus_search.py``) merges rankings of row
    numbers with this same function, so the measured and the live merge
    cannot drift apart.

    Each id scores ``1 / (k + rank)`` for every ranking it appears in within
    the first ``depth`` places, and the scores add up. Only positions count,
    never the rankings' own scores, so a cosine similarity never has to be
    compared with a BM25 score. A chunk near the top of both rankings beats
    one that tops only one.

    Args:
        rankings: Record ids (or any hashable items), best first, one list per search.
        k: RRF's constant; larger values flatten the gap between ranks.
        depth: How many places of each ranking count.

    Returns:
        Every id that appears, best first; ties keep the order they were first seen.
    """
    scores: dict[T, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking[:depth], start=1):
            scores[item] = scores.get(item, 0.0) + 1 / (k + rank)
    return sorted(scores, key=lambda item: -scores[item])


def search_postgres(engine: Engine, question: str, vector: list[float], search_type: str, k: int) -> list[Chunk]:
    """Find chunks for one question with the configured search type.

    * ``hybrid``: the ``RETRIEVAL_MERGE_DEPTH`` nearest chunks and the
      ``RETRIEVAL_MERGE_DEPTH`` best by BM25, merged with
      ``reciprocal_rank_fusion``; the first ``k`` are returned, best first.

    The other types are the search types of LangChain's vector store
    retrievers, and use only the embedding:

    * ``similarity``: the ``k`` nearest chunks.
    * ``mmr``: the ``RETRIEVAL_FETCH_K`` nearest (at least ``k``), then
      LangChain's ``maximal_marginal_relevance`` keeps ``k`` that are
      relevant and unlike each other (``RETRIEVAL_LAMBDA_MULT``), returned
      nearest first.
    * ``similarity_score_threshold``: the ``k`` nearest whose score,
      1 minus the cosine distance, is at least ``RETRIEVAL_SCORE_THRESHOLD``.

    Args:
        engine: The Postgres engine.
        question: The user's question, as typed (keyword search reads its words).
        vector: The question's embedding.
        search_type: One of ``RETRIEVAL_SEARCH_TYPES``.
        k: How many chunks to return (fewer for the threshold type).

    Returns:
        The chunks, best first.

    Raises:
        ValueError: If ``search_type`` is not a known search type.
    """
    if search_type == "hybrid":
        nearest = nearest_chunks(engine, vector, RETRIEVAL_MERGE_DEPTH)
        best_words = keyword_chunks(engine, question, RETRIEVAL_MERGE_DEPTH)
        rows_by_id = {str(row.id): row for row in [*nearest, *best_words]}
        merged = reciprocal_rank_fusion([[str(row.id) for row in nearest], [str(row.id) for row in best_words]])
        rows = [rows_by_id[record_id] for record_id in merged[:k]]
    elif search_type == "similarity":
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
        return search_postgres(self.engine, query, self.embedding_model.embed_query(query), self.search_type, self.k)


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
