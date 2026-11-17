"""custom observable types: names people give values no built-in type fits

Revision ID: 0005_custom_types
Revises: 0004_link_chart
Create Date: 2026-09-30 22:10:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0005_custom_types"
down_revision = "0004_link_chart"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "custom_observable_types",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("key", sa.String(length=20), nullable=False),
        sa.Column("label", sa.String(length=60), nullable=False),
        sa.Column("created_by", sa.String(length=40), nullable=True),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_custom_observable_types_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_custom_observable_types")),
        sa.UniqueConstraint("org_id", "key", name=op.f("uq_custom_observable_types_org_id")),
    )
    with op.batch_alter_table("custom_observable_types", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_custom_observable_types_org_id"), ["org_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("custom_observable_types", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_custom_observable_types_org_id"))
    op.drop_table("custom_observable_types")
