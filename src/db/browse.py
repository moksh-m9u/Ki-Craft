"""Browse the stored corpus: which documents exist, their chunks in order, one figure's file.

Sits beside retrieval, not inside it: these reads use no embedding and no
vector search, only plain SQL on the Postgres tables (``src/db/schema.py``).
``api/service.py`` calls :func:`list_documents` for ``GET /v1/documents`` and
:func:`figure_path` for ``GET /v1/images/{record_id}/{position}``.
:func:`document_chunks` is for local tools only (the golden-set review page,
``evals/dataset/review.py``): the API does not serve stored chunks, whose
summaries are internal.

A document is identified by its ``source``, the PDF's file name without
``.pdf`` (``lm317``). Chunks come back in reading order, by the ``chunk_id``
stored at ingestion, which counts from 1 within each document. The database
counts and sorts; Python only shapes the result.
"""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import Engine, func, select

from src.chunk import Chunk
from src.db.chunks import chunk_from_row, stored_chunks_query
from src.db.schema import chunks, documents, images


@dataclass(frozen=True)
class DocumentSummary:
    """One stored document and how much it holds.

    Attributes:
        id: The document's ``source`` name, such as ``lm317``.
        chunk_count: Stored chunks.
        image_count: Figures across those chunks.
        table_count: Tables across those chunks.
        name: The name printed on it, such as ``LM317``; None when not recorded.
        maker: Who publishes it; None when not recorded.
        literature: The maker's literature number; None when not recorded.
    """

    id: str
    chunk_count: int
    image_count: int
    table_count: int
    name: str | None = None
    maker: str | None = None
    literature: str | None = None


def list_documents(engine: Engine) -> list[DocumentSummary]:
    """Summarise every stored document, sorted by name.

    One query: per document, count its chunks, add up the tables in each
    chunk's ``tables_html`` array, and count its figures. Figures are counted
    in a subquery per chunk, because joining ``images`` directly would repeat
    each chunk once per figure and inflate the other counts.

    Args:
        engine: The Postgres engine.

    Returns:
        One summary per document, including a document with no chunks.
    """
    figures_per_chunk = (
        select(func.count()).where(images.c.chunk_id == chunks.c.id).scalar_subquery()
    )
    query = (
        select(
            documents.c.source,
            func.count(chunks.c.id),
            func.coalesce(func.sum(figures_per_chunk), 0),
            func.coalesce(func.sum(func.cardinality(chunks.c.tables_html)), 0),
            documents.c.name,
            documents.c.maker,
            documents.c.literature,
        )
        .select_from(documents)
        .outerjoin(chunks, chunks.c.document_id == documents.c.id)
        .group_by(documents.c.id)
        .order_by(documents.c.source)
    )
    with engine.connect() as connection:
        return [
            DocumentSummary(source, int(n), int(f), int(t), name, maker, literature)
            for source, n, f, t, name, maker, literature in connection.execute(query)
        ]


def document_chunks(engine: Engine, document_id: str) -> list[Chunk]:
    """Return every chunk of a document, in reading order.

    Args:
        engine: The Postgres engine.
        document_id: The document's ``source`` name.

    Returns:
        The chunks as ``Chunk`` objects; empty for an unknown document.
    """
    query = stored_chunks_query().where(documents.c.source == document_id).order_by(chunks.c.chunk_id)
    with engine.connect() as connection:
        return [chunk_from_row(row) for row in connection.execute(query)]


def figure_path(engine: Engine, record_id: str, position: int) -> str | None:
    """The stored path of one figure, or None when the chunk or position does not exist.

    Args:
        engine: The Postgres engine.
        record_id: The chunk's record id (a UUID string).
        position: 0-based position of the figure within the chunk.

    Returns:
        The path as stored at ingestion, relative to the repository root. The
        caller still checks it lies inside ``IMAGES_DIR``
        (``src/figures.py:figure_file``).
    """
    query = select(images.c.path).where(images.c.chunk_id == record_id, images.c.position == position)
    with engine.connect() as connection:
        return connection.execute(query).scalar_one_or_none()
