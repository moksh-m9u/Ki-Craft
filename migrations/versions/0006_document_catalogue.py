"""Name each document for people: its printed name, its maker and its literature number.

Adds ``documents.name``, ``maker`` and ``literature``, which the site shows
for a document (``GET /v1/documents``) instead of keeping its own list, so a
newly ingested document is named the same way. All three may be empty:
ingestion sets them from ``scripts.ingest --name --maker --literature``, and
a document stored without them shows its ``source``. The six documents
already stored get the values the site used to hold (``data/README.md``
lists the same literature numbers).

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-04
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None

# source -> (name, maker, literature) for the documents stored when this ran.
_KNOWN = {
    "AN699": ("AN699", "Microchip", "DS00699B"),
    "lm2596": ("LM2596", "Texas Instruments", "SNVS124G"),
    "lm317": ("LM317", "Texas Instruments", "SLVS044Z"),
    "lm555": ("LM555", "Texas Instruments", "SNAS548D"),
    "ne555": ("NE555", "Texas Instruments", "SLFS022K"),
    "tlv1117": ("TLV1117", "Texas Instruments", "SLVS561O"),
}


def upgrade() -> None:
    """Add the three columns, then fill them in for the documents already stored."""
    for column in ("name", "maker", "literature"):
        op.add_column("documents", sa.Column(column, sa.Text, nullable=True))
    # One statement with literal values, so `alembic upgrade --sql` prints it complete too.
    rows = ", ".join(f"('{source}', '{name}', '{maker}', '{literature}')" for source, (name, maker, literature) in _KNOWN.items())
    op.execute(
        "UPDATE documents SET name = known.name, maker = known.maker, literature = known.literature "
        f"FROM (VALUES {rows}) AS known (source, name, maker, literature) WHERE documents.source = known.source"
    )


def downgrade() -> None:
    """Drop the three columns."""
    for column in ("literature", "maker", "name"):
        op.drop_column("documents", column)
