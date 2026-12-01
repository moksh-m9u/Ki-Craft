"""Postgres tables that hold the corpus (Checkpoint 6).

Where it sits: ingestion writes these tables (``src/ingestion/pipeline.py``),
retrieval searches ``chunks.embedding`` with pgvector
(``src/retrieval/search.py``), and ``src/browse.py`` lists documents and
chunks from them. The migration in ``migrations/versions/`` creates them.

One chunk of a document is spread over three tables:

    documents.source                the document's name (its PDF file name)
    chunks.id (UUID)                the record id in figure URLs /v1/images/{record_id}/{position}
    chunks.chunk_id                 1, 2, ... in reading order within the document
    chunks.summary                  the vision summary, and chunks.embedding its vector(768)
    chunks.raw_text, tables_html    the original text and tables (text[])
    images                          one row per figure: its position and file path

Page numbers and bounding boxes arrive with Checkpoint 7.

SQLAlchemy Core is used, not its ORM: each ``Table`` is a plain description
of columns that queries are written against, with no classes or sessions.
"""

from __future__ import annotations

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    ARRAY,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    MetaData,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID

# The watsonx Granite embedding model's output size (src/embed.py). A
# different embedding model means a new column and re-embedding every chunk.
EMBEDDING_DIMENSIONS = 768

metadata = MetaData()

documents = Table(
    "documents",
    metadata,
    Column("id", UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")),
    # The PDF's file name without .pdf; the API's document_id in
    # /v1/documents/{document_id}, so it must stay unique and unchanged.
    Column("source", Text, nullable=False, unique=True),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
)

chunks = Table(
    "chunks",
    metadata,
    # No server default: ingestion assigns each chunk's id (uuid4), and the first
    # chunks kept the ids they had before Postgres, so their figure URLs still work.
    Column("id", UUID(as_uuid=True), primary_key=True),
    Column("document_id", UUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE"), nullable=False),
    Column("chunk_id", Integer, nullable=False),
    Column("raw_text", Text, nullable=False, server_default=""),
    Column("tables_html", ARRAY(Text), nullable=False, server_default=text("'{}'")),
    Column("summary", Text, nullable=False),
    Column("embedding", Vector(EMBEDDING_DIMENSIONS), nullable=False),
    UniqueConstraint("document_id", "chunk_id"),
)

images = Table(
    "images",
    metadata,
    Column("chunk_id", UUID(as_uuid=True), ForeignKey("chunks.id", ondelete="CASCADE"), primary_key=True),
    # 0-based, the {position} in /v1/images/{record_id}/{position}.
    Column("position", Integer, primary_key=True),
    # Relative to the repository root, e.g. dbv2/images/lm317_c4_img0.jpg;
    # the image endpoint still serves only files inside IMAGES_DIR.
    Column("path", Text, nullable=False),
)
