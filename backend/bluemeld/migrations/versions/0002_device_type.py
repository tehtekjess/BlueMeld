"""device type on systems and COP systems (the icon the map draws)

Revision ID: 0002_device_type
Revises: 0001_baseline
Create Date: 2026-09-29 18:40:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0002_device_type"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # "" means the map infers the device from the role, name, and kind
    with op.batch_alter_table("systems") as batch_op:
        batch_op.add_column(sa.Column("device_type", sa.String(length=32), nullable=False, server_default=""))
    with op.batch_alter_table("cop_systems") as batch_op:
        batch_op.add_column(sa.Column("device_type", sa.String(length=32), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("cop_systems") as batch_op:
        batch_op.drop_column("device_type")
    with op.batch_alter_table("systems") as batch_op:
        batch_op.drop_column("device_type")
