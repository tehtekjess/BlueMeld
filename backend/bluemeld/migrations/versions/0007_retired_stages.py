"""retired pipeline stages: a stage an admin removes is kept, out of the pipeline, for its reviews

Removing a stage used to delete its row, and the database cascade deleted every review it held:
the decisions and the questions a return asked, which the team answers later. A removed stage is
now marked `retired` instead; the pipeline leaves it out, and adding its key again brings it back.
Every existing stage is in the pipeline (not retired). A downgrade deletes the retired stages
(and, through the cascade, their reviews), as removing them did before.

Revision ID: 0007_retired_stages
Revises: 0006_one_board_per_bulletin
Create Date: 2026-10-04 09:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0007_retired_stages"
down_revision = "0006_one_board_per_bulletin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("pipeline_stages") as batch_op:
        batch_op.add_column(sa.Column("retired", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM pipeline_stages WHERE retired"))
    with op.batch_alter_table("pipeline_stages") as batch_op:
        batch_op.drop_column("retired")
