"""Tests for the Postgres schema and the migrations that build it (no database needed)."""

import importlib.util
import io
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateColumn, CreateTable

from src.db import schema

VERSIONS = Path(__file__).resolve().parents[2] / "migrations" / "versions"
MIGRATION = VERSIONS / "0001_documents_chunks_images.py"
SEARCH_WORDS_MIGRATION = VERSIONS / "0002_chunk_search_words.py"
QUERY_USAGE_MIGRATION = VERSIONS / "0003_query_usage.py"
QUERY_TOKENS_MIGRATION = VERSIONS / "0004_query_tokens.py"
CHUNK_REGIONS_MIGRATION = VERSIONS / "0005_chunk_regions.py"
DOCUMENT_CATALOGUE_MIGRATION = VERSIONS / "0006_document_catalogue.py"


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
        "documents": ["id", "source", "name", "maker", "literature", "created_at"],
        "chunks": [
            "id", "document_id", "chunk_id", "raw_text", "tables_html", "summary", "embedding",
            "search_words", "search_length", "regions",
        ],
        "images": ["chunk_id", "position", "path"],
        "query_usage": ["user_id", "day", "used", "tokens"],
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
        # Migration 0001 creates every column except the computed ones 0002 adds, regions (0005)
        # and the document's name, maker and literature number (0006).
        expected = _ddl(CreateTable(table))
        for column in [*_computed_columns(), schema.chunks.c.regions, *_catalogue_columns()]:
            expected = expected.replace(_ddl(CreateColumn(column)) + ", ", "")
        assert expected in first, f"migration 0001 and schema.py disagree on {table.name}"
    second = _words(_migration_sql("upgrade", SEARCH_WORDS_MIGRATION))
    assert [column.name for column in _computed_columns()] == ["search_words", "search_length"]
    for column in _computed_columns():
        assert f"add column {_ddl(CreateColumn(column))}" in second, f"migration 0002 and schema.py disagree on {column.name}"
    assert "create index chunks_search_words on chunks using gin (search_words)" in second
    third = _words(_migration_sql("upgrade", QUERY_USAGE_MIGRATION))
    tokens = schema.query_usage.c.tokens
    tokens_check = "constraint query_usage_tokens_not_negative check (tokens >= 0)"
    expected = _ddl(CreateTable(schema.query_usage))
    expected = expected.replace(_ddl(CreateColumn(tokens)) + ", ", "").replace(", " + tokens_check, "")
    assert expected in third, "migration 0003 and schema.py disagree on query_usage"
    fourth = _words(_migration_sql("upgrade", QUERY_TOKENS_MIGRATION))
    assert f"add column {_ddl(CreateColumn(tokens))}" in fourth, "migration 0004 and schema.py disagree on tokens"
    assert "add constraint query_usage_tokens_not_negative check (tokens >= 0)" in fourth
    fifth = _words(_migration_sql("upgrade", CHUNK_REGIONS_MIGRATION))
    regions = schema.chunks.c.regions
    assert f"alter table chunks add column {_ddl(CreateColumn(regions))}" in fifth, "migration 0005 and schema.py disagree on regions"
    sixth = _words(_migration_sql("upgrade", DOCUMENT_CATALOGUE_MIGRATION))
    for column in _catalogue_columns():
        assert f"alter table documents add column {_ddl(CreateColumn(column))}" in sixth, f"migration 0006 and schema.py disagree on {column.name}"
    assert "('lm317', 'lm317', 'texas instruments', 'slvs044z')" in sixth and "where documents.source = known.source" in sixth


def _catalogue_columns() -> list:
    """What people call a document, which migration 0006 adds."""
    return [schema.documents.c.name, schema.documents.c.maker, schema.documents.c.literature]


def test_document_catalogue_migration_downgrade_drops_the_columns():
    sql = _words(_migration_sql("downgrade", DOCUMENT_CATALOGUE_MIGRATION))
    assert all(f"alter table documents drop column {name}" in sql for name in ("name", "maker", "literature"))


def test_chunk_regions_migration_downgrade_drops_the_column():
    assert "alter table chunks drop column regions" in _words(_migration_sql("downgrade", CHUNK_REGIONS_MIGRATION))


def test_query_usage_migration_downgrade_drops_it():
    assert "drop table query_usage" in _words(_migration_sql("downgrade", QUERY_USAGE_MIGRATION))


def test_query_tokens_migration_downgrade_drops_the_column():
    assert "alter table query_usage drop column tokens" in _words(_migration_sql("downgrade", QUERY_TOKENS_MIGRATION))


def test_daily_tokens_are_checked_and_reserved_in_one_statement():
    """The budget check is the upsert's WHERE, so questions sent at once are counted one after the other."""
    from src.db.quota import Reservation, release_tokens, reserve_tokens, settle_tokens

    class Recorder:
        """An engine that records the SQL it is given and answers with a fixed token count."""

        def __init__(self, tokens):
            self.sql, self.tokens = [], tokens

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, statement):
            self.sql.append(_words(str(statement.compile(dialect=postgresql.dialect()))).replace(" = ", "="))
            return self

        def scalar_one_or_none(self):
            return self.tokens

    engine = Recorder(tokens=48_000)
    reservation = reserve_tokens(engine, "user_a", budget=50_000, reserve=8_000)
    assert reservation is not None and reservation.reserved == 8_000
    assert "on conflict (user_id, day) do update set used=(query_usage.used +" in engine.sql[0]
    assert "tokens=(query_usage.tokens +" in engine.sql[0]
    assert "where query_usage.tokens <" in engine.sql[0] and "returning query_usage.tokens" in engine.sql[0]
    assert reserve_tokens(Recorder(tokens=None), "user_a", budget=50_000, reserve=8_000) is None

    settle_tokens(engine, Reservation("user_a", reservation.day, 8_000), spent=7_000)
    release_tokens(engine, Reservation("user_a", reservation.day, 8_000))
    for sql in engine.sql[1:]:
        assert "tokens=greatest(query_usage.tokens +" in sql and "used=greatest(query_usage.used +" in sql


def test_search_words_migration_downgrade_undoes_it():
    sql = _words(_migration_sql("downgrade", SEARCH_WORDS_MIGRATION))
    assert "drop column search_length, drop column search_words" in sql
    for function in ("tsvector_word_count", "chunk_search_words", "search_words"):
        assert f"drop function {function}(" in sql


def test_migration_downgrade_drops_the_tables_children_first():
    sql = _migration_sql("downgrade")
    drops = [line for line in sql.splitlines() if line.startswith("DROP TABLE")]
    assert drops == ["DROP TABLE images;", "DROP TABLE chunks;", "DROP TABLE documents;"]


def test_guest_questions_are_checked_on_insert_as_well_as_on_update():
    """A browser's first question of a new day must still count its questions on earlier days."""
    from datetime import date

    from src.db.quota import _asked, _count_if_room

    class Recorder:
        """A connection that records the SQL it is given and reports one row added."""

        sql = ""

        def execute(self, statement):
            self.sql = _words(str(statement.compile(dialect=postgresql.dialect())))
            return self

        def scalar_one_or_none(self):
            return 1

    connection = Recorder()
    assert _count_if_room(connection, "guest:abc", date(2026, 12, 3), _asked("guest:abc") < 2)
    insert_part, _, update_part = connection.sql.partition("on conflict")
    assert "insert into query_usage (user_id, day, used, tokens) select" in insert_part
    assert "where (select coalesce(sum(query_usage.used)" in insert_part, "the insert is guarded"
    assert "do update set used=(query_usage.used +" in update_part.replace(" = ", "=")
    assert "where (select coalesce(sum(query_usage.used)" in update_part, "and so is the update"
    assert "query_usage.day" not in insert_part.split("where", 1)[1], "a browser's questions are summed over all days"
