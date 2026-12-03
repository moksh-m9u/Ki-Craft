"""Tests for the Postgres schema and the migrations that build it (no database needed)."""

import importlib.util
import io
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateColumn, CreateTable

from src.db import schema

VERSIONS = Path(__file__).resolve().parent.parent / "migrations" / "versions"
MIGRATION = VERSIONS / "0001_documents_chunks_images.py"
SEARCH_WORDS_MIGRATION = VERSIONS / "0002_chunk_search_words.py"
QUERY_USAGE_MIGRATION = VERSIONS / "0003_query_usage.py"


def _words(sql: str) -> str:
    """SQL with its whitespace collapsed and lower-cased, so layout and keyword case do not matter."""
    return " ".join(sql.split()).lower()


def _ddl(element) -> str:
    """Compile a schema element to Postgres DDL, as compared words."""
    return _words(str(element.compile(dialect=postgresql.dialect())))


def _migration_sql(direction: str, migration: Path = MIGRATION) -> str:
    """Run a migration's upgrade or downgrade in offline mode and return its SQL."""
    spec = importlib.util.spec_from_file_location(migration.stem, migration)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    buffer = io.StringIO()
    context = MigrationContext.configure(
        dialect_name="postgresql", opts={"as_sql": True, "output_buffer": buffer}
    )
    with Operations.context(context):
        getattr(module, direction)()
    return buffer.getvalue()


def test_tables_and_columns():
    assert {name: [c.name for c in table.columns] for name, table in schema.metadata.tables.items()} == {
        "documents": ["id", "source", "created_at"],
        "chunks": [
            "id", "document_id", "chunk_id", "raw_text", "tables_html", "summary", "embedding",
            "search_words", "search_length",
        ],
        "images": ["chunk_id", "position", "path"],
        "query_usage": ["user_id", "day", "used"],
    }


def test_embedding_matches_the_watsonx_model():
    assert schema.chunks.c.embedding.type.dim == 768 == schema.EMBEDDING_DIMENSIONS


def test_chunk_ids_come_from_ingestion_not_the_database():
    # Figure URLs carry the chunk's record id, which ingestion assigns, so the database must not invent one.
    assert schema.chunks.c.id.server_default is None
    assert schema.documents.c.id.server_default is not None


def test_deleting_a_document_deletes_its_chunks_and_images():
    (chunk_fk,) = schema.chunks.c.document_id.foreign_keys
    (image_fk,) = schema.images.c.chunk_id.foreign_keys
    assert (chunk_fk.column.table.name, chunk_fk.ondelete) == ("documents", "CASCADE")
    assert (image_fk.column.table.name, image_fk.ondelete) == ("chunks", "CASCADE")


def _computed_columns() -> list:
    """The columns Postgres computes itself, which migration 0002 adds."""
    return [column for column in schema.chunks.columns if column.computed is not None]


def test_migrations_create_exactly_the_schema():
    first = _words(_migration_sql("upgrade"))
    assert "create extension if not exists vector" in first
    for table in (schema.documents, schema.chunks, schema.images):
        # Migration 0001 creates every column except the computed ones 0002 adds.
        expected = _ddl(CreateTable(table))
        for column in _computed_columns():
            expected = expected.replace(_ddl(CreateColumn(column)) + ", ", "")
        assert expected in first, f"migration 0001 and schema.py disagree on {table.name}"
    second = _words(_migration_sql("upgrade", SEARCH_WORDS_MIGRATION))
    assert [column.name for column in _computed_columns()] == ["search_words", "search_length"]
    for column in _computed_columns():
        assert f"add column {_ddl(CreateColumn(column))}" in second, f"migration 0002 and schema.py disagree on {column.name}"
    assert "create index chunks_search_words on chunks using gin (search_words)" in second
    third = _words(_migration_sql("upgrade", QUERY_USAGE_MIGRATION))
    assert _ddl(CreateTable(schema.query_usage)) in third, "migration 0003 and schema.py disagree on query_usage"


def test_query_usage_migration_downgrade_drops_it():
    assert "drop table query_usage" in _words(_migration_sql("downgrade", QUERY_USAGE_MIGRATION))


def test_daily_count_is_checked_and_raised_in_one_statement():
    """The limit check is the upsert's WHERE, so two questions at once cannot both take the last place."""
    from sqlalchemy.dialects import postgresql

    from src.quota import Allowance, return_query, take_query

    class Recorder:
        """An engine that records the SQL it is given and answers with a fixed count."""

        def __init__(self, used):
            self.sql, self.used = [], used

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, statement):
            self.sql.append(_words(str(statement.compile(dialect=postgresql.dialect()))))
            return self

        def scalar_one_or_none(self):
            return self.used

    engine = Recorder(used=3)
    allowance = take_query(engine, "user_a", limit=5)
    assert allowance is not None and allowance.remaining == 2
    assert "on conflict (user_id, day) do update set used = (query_usage.used +" in engine.sql[0]
    assert "where query_usage.used <" in engine.sql[0] and "returning query_usage.used" in engine.sql[0]
    assert take_query(Recorder(used=None), "user_a", limit=5) is None

    return_query(engine, Allowance("user_a", allowance.day, 2))
    assert "used=(query_usage.used -" in engine.sql[1].replace(" = ", "=") and "query_usage.used >" in engine.sql[1]


def test_search_words_migration_downgrade_undoes_it():
    sql = _words(_migration_sql("downgrade", SEARCH_WORDS_MIGRATION))
    assert "drop column search_length, drop column search_words" in sql
    for function in ("tsvector_word_count", "chunk_search_words", "search_words"):
        assert f"drop function {function}(" in sql


def test_migration_downgrade_drops_the_tables_children_first():
    sql = _migration_sql("downgrade")
    drops = [line for line in sql.splitlines() if line.startswith("DROP TABLE")]
    assert drops == ["DROP TABLE images;", "DROP TABLE chunks;", "DROP TABLE documents;"]
