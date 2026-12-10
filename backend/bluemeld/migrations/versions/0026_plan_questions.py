"""plan: a team's questions

`plan_questions` holds what a team has to find out, each question under one of its hypotheses or straight under a
requirement (SPEC 2.21): the ones on its plan, in their order of work (`level`, then `position`), those suggested and
waiting for approval, a change suggested to one (a row that names it in `changes_id` and the fields it sets in
`change_fields`, and leaves the rest empty), and those declined, withdrawn or removed. `plan_question_answers` holds
every answer given to one. Both carry the organization, so export, handover and purge cover them. (The questions one
team asks another are the table `questions`.)

Two new tables, nothing else changed; the downgrade drops them, their indexes first.

Revision ID: 0026_plan_questions
Revises: 0025_plan_hypotheses
Create Date: 2026-12-10 10:01:29
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

import bluemeld.db

revision = "0026_plan_questions"
down_revision = "0025_plan_hypotheses"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_questions",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("hypothesis_id", sa.String(length=40), nullable=True),
        sa.Column("requirement_id", sa.String(length=40), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("position", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("owner_id", sa.String(length=40), nullable=True),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("answered_by", sa.String(length=40), nullable=True),
        sa.Column("answered_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("reopened_why", sa.Text(), nullable=False),
        sa.Column("reopened_by", sa.String(length=40), nullable=True),
        sa.Column("reopened_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("state", sa.String(length=10), nullable=False),
        sa.Column("changes_id", sa.String(length=40), nullable=True),
        sa.Column(
            "change_fields",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("created_by", sa.String(length=40), nullable=True),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("decided_by", sa.String(length=40), nullable=True),
        sa.Column("decided_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["hypothesis_id"],
            ["plan_hypotheses.id"],
            name=op.f("fk_plan_questions_hypothesis_id_plan_hypotheses"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_questions_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["requirement_id"],
            ["requirements.id"],
            name=op.f("fk_plan_questions_requirement_id_requirements"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_plan_questions_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_questions")),
    )
    with op.batch_alter_table("plan_questions", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_questions_changes_id"), ["changes_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_questions_hypothesis_id"), ["hypothesis_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_questions_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_questions_requirement_id"), ["requirement_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_questions_workspace_id"), ["workspace_id"], unique=False)

    op.create_table(
        "plan_question_answers",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("question_id", sa.String(length=40), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("answered_by", sa.String(length=40), nullable=True),
        sa.Column("answered_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_plan_question_answers_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["question_id"],
            ["plan_questions.id"],
            name=op.f("fk_plan_question_answers_question_id_plan_questions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_question_answers")),
    )
    with op.batch_alter_table("plan_question_answers", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_question_answers_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_question_answers_question_id"), ["question_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("plan_question_answers", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_question_answers_question_id"))
        batch_op.drop_index(batch_op.f("ix_plan_question_answers_org_id"))

    op.drop_table("plan_question_answers")
    with op.batch_alter_table("plan_questions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_questions_workspace_id"))
        batch_op.drop_index(batch_op.f("ix_plan_questions_requirement_id"))
        batch_op.drop_index(batch_op.f("ix_plan_questions_org_id"))
        batch_op.drop_index(batch_op.f("ix_plan_questions_hypothesis_id"))
        batch_op.drop_index(batch_op.f("ix_plan_questions_changes_id"))

    op.drop_table("plan_questions")
