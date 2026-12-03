"""Give every chunk its keyword-search words, for the BM25 half of hybrid search.

Adds two generated columns to ``chunks``, which Postgres computes from the
chunk's summary, text and tables whenever a row is written, so ingestion and
``scripts/copy_document.py`` need no change:

    search_words   tsvector: each word of the chunk with the positions it appears at
    search_length  integer: how many words the chunk has, for BM25's length term

and a GIN index on ``search_words``, so a search reads only the chunks that
share a word with the question. ``src/retrieval/search.py:keyword_chunks``
scores those chunks with the BM25 formula.

Words follow the evaluation's rule (``evals/experiments/corpus_search.py:tokens``):
lower-case runs of letters and digits, decimals such as ``1.25`` kept whole,
HTML tags in tables dropped. Postgres's own word splitter would split
hyphenated part numbers differently and change the rankings the evaluation
measured; with this rule the two agree on every golden-set question.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-03
"""

from __future__ import annotations

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    """Create the word functions, the two generated columns and the index."""
    # A generated column may only call IMMUTABLE functions. These are: the
    # same input always gives the same words. The 'simple' configuration
    # only lower-cases, with no stemming and no stop words.
    op.execute(r"""
        CREATE FUNCTION search_words(content text) RETURNS tsvector
        LANGUAGE sql IMMUTABLE PARALLEL SAFE
        RETURN to_tsvector('simple'::regconfig, array_to_string(ARRAY(
            SELECT match[1] FROM regexp_matches(lower(content), '([a-z0-9]+(?:\.[0-9]+)?)', 'g') AS match
        ), ' '))
    """)
    op.execute(r"""
        CREATE FUNCTION chunk_search_words(summary text, raw_text text, tables_html text[]) RETURNS tsvector
        LANGUAGE sql IMMUTABLE PARALLEL SAFE
        RETURN search_words(summary || ' ' || raw_text || ' '
            || regexp_replace(array_to_string(tables_html, ' '), '<[^>]+>', ' ', 'g'))
    """)
    op.execute("""
        CREATE FUNCTION tsvector_word_count(words tsvector) RETURNS integer
        LANGUAGE sql IMMUTABLE PARALLEL SAFE
        RETURN (SELECT coalesce(sum(array_length(positions, 1)), 0)::integer FROM unnest(words))
    """)
    op.execute("""
        ALTER TABLE chunks
            ADD COLUMN search_words tsvector
                GENERATED ALWAYS AS (chunk_search_words(summary, raw_text, tables_html)) STORED,
            ADD COLUMN search_length integer
                GENERATED ALWAYS AS (tsvector_word_count(chunk_search_words(summary, raw_text, tables_html))) STORED
    """)
    op.execute("CREATE INDEX chunks_search_words ON chunks USING gin (search_words)")


def downgrade() -> None:
    """Drop the index, the columns and the functions."""
    op.execute("DROP INDEX chunks_search_words")
    op.execute("ALTER TABLE chunks DROP COLUMN search_length, DROP COLUMN search_words")
    op.execute("DROP FUNCTION tsvector_word_count(tsvector)")
    op.execute("DROP FUNCTION chunk_search_words(text, text, text[])")
    op.execute("DROP FUNCTION search_words(text)")
