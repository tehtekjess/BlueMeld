"""plan: a question's investigation plan

`plan_rows` holds the technical questions that would answer a question on a team's plan (SPEC 2.21), `plan_sources`
where each is looked into, and `plan_steps` the queries and actions run on a source, with what came of each. All three
carry the organization, so export, handover and purge cover them.

Three new tables, nothing else changed; the downgrade drops them, their indexes first.

Revision ID: 0028_plan_rows
Revises: 0027_plan_unexpected_tactics
Create Date: 2026-12-10 15:12:40
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

import bluemeld.db

revision = "0028_plan_rows"
down_revision = "0027_plan_unexpected_tactics"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_rows",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("question_id", sa.String(length=40), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("why", sa.Text(), nullable=False),
        sa.Column(
            "ttps", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=False
        ),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("answered_by", sa.String(length=40), nullable=True),
        sa.Column("answered_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_rows_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["plan_questions.id"],
            name=op.f("fk_plan_rows_question_id_plan_questions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_rows")),
    )
    with op.batch_alter_table("plan_rows", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_rows_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_rows_question_id"), ["question_id"], unique=False)

    op.create_table(
        "plan_sources",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("row_id", sa.String(length=40), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("gap", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_sources_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["row_id"], ["plan_rows.id"], name=op.f("fk_plan_sources_row_id_plan_rows"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_sources")),
    )
    with op.batch_alter_table("plan_sources", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_sources_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_sources_row_id"), ["row_id"], unique=False)

    op.create_table(
        "plan_steps",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("source_id", sa.String(length=40), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("what", sa.Text(), nullable=False),
        sa.Column("looking_for", sa.Text(), nullable=False),
        sa.Column("outcome", sa.String(length=10), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("done_by", sa.String(length=40), nullable=True),
        sa.Column("done_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_steps_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["source_id"], ["plan_sources.id"], name=op.f("fk_plan_steps_source_id_plan_sources"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_steps")),
    )
    with op.batch_alter_table("plan_steps", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_steps_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_steps_source_id"), ["source_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("plan_steps", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_steps_source_id"))
        batch_op.drop_index(batch_op.f("ix_plan_steps_org_id"))

    op.drop_table("plan_steps")
    with op.batch_alter_table("plan_sources", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_sources_row_id"))
        batch_op.drop_index(batch_op.f("ix_plan_sources_org_id"))

    op.drop_table("plan_sources")
    with op.batch_alter_table("plan_rows", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_rows_question_id"))
        batch_op.drop_index(batch_op.f("ix_plan_rows_org_id"))

    op.drop_table("plan_rows")
