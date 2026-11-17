"""user pictures: a person's profile picture, shown in place of their initials

`user_pictures` holds at most one picture per person (SPEC 4.26): the square JPEG made of what they
uploaded, its version (the start of its SHA-256), and when it was set. A picture goes with its person
and its organization. Nobody has one yet, so the table starts empty, and the downgrade drops it.

Revision ID: 0019_user_pictures
Revises: 0018_org_archived
Create Date: 2026-11-12 12:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0019_user_pictures"
down_revision = "0018_org_archived"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_pictures",
        sa.Column("user_id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("image", sa.LargeBinary(), nullable=False),
        sa.Column("version", sa.String(length=16), nullable=False),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_user_pictures_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_user_pictures_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_user_pictures")),
    )
    op.create_index(op.f("ix_user_pictures_org_id"), "user_pictures", ["org_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_user_pictures_org_id"), table_name="user_pictures")
    op.drop_table("user_pictures")
