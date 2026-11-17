"""card revisions: each card's earlier texts, one per editing session

`card_revisions` keeps a card's text as it was before an editing session changed it, with who edited
it (their id and their name as shown) and when (SPEC 2.2). A session is an edit lock taken afresh, so
the autosaves under one lock keep one earlier text. `cards.revision_due` says the card's lock was
taken afresh and its text has not changed since; `cards.revision_count` says how many earlier texts
the card has, so the stream shows **edited** without reading the history; `cards.posting_lock` says
the lock is the one its author took when posting the card, under which the composer goes on writing
it. Existing cards have no history: nothing kept the text they had before.

A revision names its card in a plain column, with no foreign key, so a deleted card keeps its history;
its board's foreign key cascades, so the retention sweep removes it with the board.

The table is created; the three columns are added to `cards` in place, never by copying the table, with
the literal default "0" (see 0011_guided_ux). The downgrade drops the columns with ALTER TABLE DROP
COLUMN, then the table, and with it every revision.

Revision ID: 0017_card_revisions
Revises: 0016_requirements
Create Date: 2026-10-20 09:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0017_card_revisions"
down_revision = "0016_requirements"
branch_labels = None
depends_on = None

FALSE: Final = "0"
ZERO: Final = "0"


def upgrade() -> None:
    op.create_table(
        "card_revisions",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("card_id", sa.String(length=40), nullable=False),
        sa.Column("investigation_id", sa.String(length=40), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("edited_by", sa.String(length=40), nullable=True),
        sa.Column("edited_by_name", sa.String(length=200), nullable=False),
        sa.Column("edited_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["investigation_id"],
            ["investigations.id"],
            name=op.f("fk_card_revisions_investigation_id_investigations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_card_revisions")),
    )
    op.create_index(op.f("ix_card_revisions_card_id"), "card_revisions", ["card_id"])
    op.create_index(op.f("ix_card_revisions_investigation_id"), "card_revisions", ["investigation_id"])
    op.add_column("cards", sa.Column("revision_due", sa.Boolean(), nullable=False, server_default=FALSE))
    op.add_column("cards", sa.Column("revision_count", sa.Integer(), nullable=False, server_default=ZERO))
    op.add_column("cards", sa.Column("posting_lock", sa.Boolean(), nullable=False, server_default=FALSE))


def downgrade() -> None:
    op.drop_column("cards", "posting_lock")
    op.drop_column("cards", "revision_count")
    op.drop_column("cards", "revision_due")
    op.drop_index(op.f("ix_card_revisions_investigation_id"), table_name="card_revisions")
    op.drop_index(op.f("ix_card_revisions_card_id"), table_name="card_revisions")
    op.drop_table("card_revisions")
