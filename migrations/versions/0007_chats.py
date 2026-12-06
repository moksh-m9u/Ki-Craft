"""Save the site's chats: one row per chat and one per question asked in it.

Adds ``chats`` (who owns the chat, its title, when it was last used) and
``chat_turns`` (each question with its retrieved chunks, answer and error,
as JSONB exactly as the API sent them). A chat belongs to a signed-in user
or a guest's browser, keyed as ``query_usage`` keys them. Deleting a chat
deletes its questions (``ON DELETE CASCADE``). ``src/db/chats.py`` reads and
writes them.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-06
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    """Create the chats and chat_turns tables and the index the chat list reads."""
    op.create_table(
        "chats",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("owner", sa.Text, nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("chats_owner_updated", "chats", ["owner", "updated_at"])
    op.create_table(
        "chat_turns",
        sa.Column("chat_id", UUID(as_uuid=True), sa.ForeignKey("chats.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("position", sa.Integer, primary_key=True),
        sa.Column("question", sa.Text, nullable=False),
        sa.Column("mode", sa.Text, nullable=False),
        sa.Column("stage", sa.Text, nullable=False),
        sa.Column("text", sa.Text, nullable=False, server_default=""),
        sa.Column("retrieval", JSONB),
        sa.Column("answer", JSONB),
        sa.Column("error", JSONB),
        sa.Column("seconds", sa.Float),
        sa.Column("saved_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("position >= 0", name="chat_turns_position_not_negative"),
        sa.CheckConstraint("mode IN ('answer', 'retrieve')", name="chat_turns_mode_known"),
        sa.CheckConstraint("stage IN ('complete', 'stopped', 'error')", name="chat_turns_stage_settled"),
    )


def downgrade() -> None:
    """Drop chat_turns, then chats with its index."""
    op.drop_table("chat_turns")
    op.drop_index("chats_owner_updated", table_name="chats")
    op.drop_table("chats")
