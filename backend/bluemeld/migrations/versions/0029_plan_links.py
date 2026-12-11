"""plan: the investigations linked to a question

`plan_question_investigations` links a question on a team's plan to the investigations that work it (SPEC 2.21), any
number each way, with who linked them and when. It carries the organization, so export, handover and purge cover it,
and a link goes with its question or its investigation.

A new table; the downgrade drops it.

Revision ID: 0029_plan_links
Revises: 0028_plan_rows
Create Date: 2026-12-10 20:40:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0029_plan_links"
down_revision = "0028_plan_rows"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_question_investigations",
        sa.Column("question_id", sa.String(length=40), nullable=False),
        sa.Column("investigation_id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("linked_by", sa.String(length=40), nullable=True),
        sa.Column("linked_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["investigation_id"],
            ["investigations.id"],
            name=op.f("fk_plan_question_investigations_investigation_id_investigations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_plan_question_investigations_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["plan_questions.id"],
            name=op.f("fk_plan_question_investigations_question_id_plan_questions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("question_id", "investigation_id", name=op.f("pk_plan_question_investigations")),
    )
    with op.batch_alter_table("plan_question_investigations", schema=None) as batch_op:
        batch_op.create_index(
            batch_op.f("ix_plan_question_investigations_investigation_id"), ["investigation_id"], unique=False
        )
        batch_op.create_index(batch_op.f("ix_plan_question_investigations_org_id"), ["org_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("plan_question_investigations", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_question_investigations_org_id"))
        batch_op.drop_index(batch_op.f("ix_plan_question_investigations_investigation_id"))

    op.drop_table("plan_question_investigations")
