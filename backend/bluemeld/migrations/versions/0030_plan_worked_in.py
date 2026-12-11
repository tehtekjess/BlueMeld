"""plan: the investigation that works a technical question, and the cards its results cite

`plan_rows.investigation_id` is the investigation that works a technical question (SPEC 2.21), empty for every one
there is today; it empties again when the investigation goes. `plan_step_cards` holds the cards of that investigation
that a result cites. It carries the organization, so export, handover and purge cover it, and a row of it goes with the
result or the card.

A new nullable column with its index and constraint, and a new table; the downgrade drops them.

Revision ID: 0030_plan_worked_in
Revises: 0029_plan_links
Create Date: 2026-12-10 22:30:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0030_plan_worked_in"
down_revision = "0029_plan_links"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("plan_rows", schema=None) as batch_op:
        batch_op.add_column(sa.Column("investigation_id", sa.String(length=40), nullable=True))
        batch_op.create_index(batch_op.f("ix_plan_rows_investigation_id"), ["investigation_id"], unique=False)
        batch_op.create_foreign_key(
            batch_op.f("fk_plan_rows_investigation_id_investigations"),
            "investigations",
            ["investigation_id"],
            ["id"],
            ondelete="SET NULL",
        )

    op.create_table(
        "plan_step_cards",
        sa.Column("step_id", sa.String(length=40), nullable=False),
        sa.Column("card_id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.ForeignKeyConstraint(
            ["card_id"], ["cards.id"], name=op.f("fk_plan_step_cards_card_id_cards"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_step_cards_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["step_id"], ["plan_steps.id"], name=op.f("fk_plan_step_cards_step_id_plan_steps"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("step_id", "card_id", name=op.f("pk_plan_step_cards")),
    )
    with op.batch_alter_table("plan_step_cards", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_step_cards_card_id"), ["card_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_step_cards_org_id"), ["org_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("plan_step_cards", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_step_cards_org_id"))
        batch_op.drop_index(batch_op.f("ix_plan_step_cards_card_id"))

    op.drop_table("plan_step_cards")

    with op.batch_alter_table("plan_rows", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_plan_rows_investigation_id_investigations"), type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_plan_rows_investigation_id"))
        batch_op.drop_column("investigation_id")
