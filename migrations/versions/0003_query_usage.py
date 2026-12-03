"""Count each signed-in user's questions per day, for the daily limit.

Adds ``query_usage``: one row per user and UTC day, holding how many
questions that user asked with the server's model key that day.
``src/db/quota.py`` raises the count in the same statement that checks it
against the limit, so two questions sent at once cannot both pass the last
free place.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-03
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    """Create the query_usage table."""
    op.create_table(
        "query_usage",
        sa.Column("user_id", sa.Text, primary_key=True),
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("used", sa.Integer, nullable=False),
        sa.CheckConstraint("used >= 0", name="query_usage_used_not_negative"),
    )


def downgrade() -> None:
    """Drop the query_usage table."""
    op.drop_table("query_usage")
