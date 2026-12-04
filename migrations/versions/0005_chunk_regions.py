"""Store where each chunk sits in its PDF, for highlighted citations.

Adds ``chunks.regions``: a JSON list with one entry per element the chunk was
built from, ``{page, x0, y0, x1, y1, kind, text}``, the box given as fractions
of the page (``src/chunk.py:Region``). It is always read together with its
chunk and never searched, so it is one JSONB column rather than a table.
Existing rows start with an empty list until their PDF is extracted again.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-04
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    """Add the regions column, empty for existing chunks."""
    op.add_column("chunks", sa.Column("regions", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")))


def downgrade() -> None:
    """Drop the regions column."""
    op.drop_column("chunks", "regions")
