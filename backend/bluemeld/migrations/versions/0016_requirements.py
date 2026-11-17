"""requirements: what Management needs to know about the incident, and the Intel cell's answers

`requirements` holds an organization's priority intelligence requirements: the question, why it
matters, its place in the list, its status (open, answered or closed) and the current answer.
`requirement_answers` keeps every answer, the current one included. `questions.requirement_id`
files a question under the requirement it helps answer (SPEC 2.19); existing questions are filed
under none.

Two new tables, and one nullable column with no default added in place (see 0011_guided_ux). The
downgrade drops the column with ALTER TABLE DROP COLUMN, its index first, then the tables.

Revision ID: 0016_requirements
Revises: 0015_intel_production
Create Date: 2026-10-20 12:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0016_requirements"
down_revision = "0015_intel_production"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "requirements",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("why", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("confidence", sa.String(length=10), nullable=True),
        sa.Column("answered_by", sa.String(length=40), nullable=True),
        sa.Column("answered_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.String(length=40), nullable=True),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("closed_by", sa.String(length=40), nullable=True),
        sa.Column("closed_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_requirements_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_requirements")),
    )
    with op.batch_alter_table("requirements", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_requirements_org_id"), ["org_id"], unique=False)
    op.create_table(
        "requirement_answers",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("requirement_id", sa.String(length=40), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("confidence", sa.String(length=10), nullable=False),
        sa.Column("answered_by", sa.String(length=40), nullable=True),
        sa.Column("answered_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["requirement_id"],
            ["requirements.id"],
            name=op.f("fk_requirement_answers_requirement_id_requirements"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_requirement_answers")),
    )
    with op.batch_alter_table("requirement_answers", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_requirement_answers_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_requirement_answers_requirement_id"), ["requirement_id"], unique=False)
    op.add_column("questions", sa.Column("requirement_id", sa.String(length=40), nullable=True))
    op.create_index(op.f("ix_questions_requirement_id"), "questions", ["requirement_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_questions_requirement_id"), table_name="questions")
    op.drop_column("questions", "requirement_id")
    with op.batch_alter_table("requirement_answers", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_requirement_answers_requirement_id"))
        batch_op.drop_index(batch_op.f("ix_requirement_answers_org_id"))
    op.drop_table("requirement_answers")
    with op.batch_alter_table("requirements", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_requirements_org_id"))
    op.drop_table("requirements")
