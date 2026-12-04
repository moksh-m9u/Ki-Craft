"""Postgres tables that hold the corpus, and the usage counts.

Where it sits: ingestion writes these tables (``src/ingestion/pipeline.py``),
retrieval searches ``chunks.embedding`` with pgvector and
``chunks.search_words`` with BM25 (``src/retrieval/search.py``), and ``src/db/browse.py`` lists documents and
chunks from them. The migrations in ``migrations/versions/`` create them.

One chunk of a document is spread over three tables:

    documents.source                the document's name (its PDF file name)
    documents.name, maker, literature  how people know it (LM317, Texas Instruments, SLVS044Z)
    chunks.id (UUID)                the record id in figure URLs /v1/images/{record_id}/{position}
    chunks.chunk_id                 1, 2, ... in reading order within the document
    chunks.summary                  the vision summary, and chunks.embedding its vector(768)
    chunks.raw_text, tables_html    the original text and tables (text[])
    chunks.search_words, search_length  the words keyword search scores, computed by Postgres
    chunks.regions                  where the chunk sits in its PDF: page and box per element (JSONB)
    images                          one row per figure: its position and file path

One more table counts usage, not corpus: ``query_usage`` holds, per key and
UTC day, how many questions were asked and how many model tokens were spent
(``src/db/quota.py``). A key is a signed-in user, a guest's browser or a
guest's IP address (hashed).

SQLAlchemy Core is used, not its ORM: each ``Table`` is a plain description
of columns that queries are written against, with no classes or sessions.
"""

from __future__ import annotations

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    ARRAY,
    BigInteger,
    CheckConstraint,
    Column,
    Computed,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR, UUID

# The watsonx Granite embedding model's output size (src/models/embed.py). A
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
    # How people know the document, shown by the site: the name printed on it
    # (LM317), its maker, and the maker's literature number of the ingested
    # revision (SLVS044Z). Empty when ingestion was not given them.
    Column("name", Text),
    Column("maker", Text),
    Column("literature", Text),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
)

chunks = Table(
    "chunks",
    metadata,
    # No server default: ingestion assigns each chunk's id (uuid4), and figure
    # URLs carry it, so the id must come from the data, never from the database.
    Column("id", UUID(as_uuid=True), primary_key=True),
    Column("document_id", UUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE"), nullable=False),
    Column("chunk_id", Integer, nullable=False),
    Column("raw_text", Text, nullable=False, server_default=""),
    Column("tables_html", ARRAY(Text), nullable=False, server_default=text("'{}'")),
    Column("summary", Text, nullable=False),
    Column("embedding", Vector(EMBEDDING_DIMENSIONS), nullable=False),
    # Keyword search's words and word count. Postgres computes both from the
    # summary, text and tables on every write (migration 0002 defines the
    # functions), so nothing inserts them and they can never drift.
    Column("search_words", TSVECTOR, Computed("chunk_search_words(summary, raw_text, tables_html)", persisted=True)),
    Column(
        "search_length",
        Integer,
        Computed("tsvector_word_count(chunk_search_words(summary, raw_text, tables_html))", persisted=True),
    ),
    # One {page, x0, y0, x1, y1, kind, text} per element (src/chunk.py:Region),
    # for highlighting a cited chunk in its PDF. Always read with its chunk and
    # never searched, so a JSONB column rather than a table (migration 0005).
    Column("regions", JSONB, nullable=False, server_default=text("'[]'::jsonb")),
    UniqueConstraint("document_id", "chunk_id"),
    # A GIN index maps each word to the chunks holding it, so keyword search
    # reads only chunks that share a word with the question.
    Index("chunks_search_words", "search_words", postgresql_using="gin"),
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

query_usage = Table(
    "query_usage",
    metadata,
    # Who is counted: a Clerk user id (user_...), a guest's browser
    # (guest:<cookie id>) or a guest's IP address (guest-ip:<hash>); see
    # src/db/quota.py:guest_keys.
    Column("user_id", Text, primary_key=True),
    # The UTC day the questions were asked on; a new day starts a new row, so
    # the limit resets without any job clearing old counts.
    Column("day", Date, primary_key=True),
    # Questions asked that day: the number guests are limited by; for
    # signed-in users it is kept for the record only.
    Column("used", Integer, nullable=False),
    # Model tokens spent that day, the number the daily budget limits.
    Column("tokens", BigInteger, nullable=False, server_default="0"),
    CheckConstraint("used >= 0", name="query_usage_used_not_negative"),
    CheckConstraint("tokens >= 0", name="query_usage_tokens_not_negative"),
)
