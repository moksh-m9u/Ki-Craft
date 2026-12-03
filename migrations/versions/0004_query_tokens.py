"""Count the model tokens each user spends per day, for the daily token budget.

Adds ``query_usage.tokens``. The daily limit moves from a number of questions
to a number of model tokens (``QUERY_DAILY_TOKENS``), because one long answer
can cost as much as three short ones. Existing rows start at 0 tokens, so a
user who asked questions earlier today gets the full budget for the rest of
the day. ``used`` stays and keeps counting questions, but no longer limits.

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-03
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    """Add the tokens column and its check."""
    op.add_column("query_usage", sa.Column("tokens", sa.BigInteger, nullable=False, server_default="0"))
    op.create_check_constraint("query_usage_tokens_not_negative", "query_usage", "tokens >= 0")


def downgrade() -> None:
    """Drop the tokens column (its check goes with it)."""
    op.drop_column("query_usage", "tokens")
