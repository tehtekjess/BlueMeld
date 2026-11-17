"""action authority: whose authority an approval rests on, the Intel lead's urgent sign-off, and no self-approval

`action_requests.authority` records whose authority an approval rests on: the approver's own or an
incident commander's instruction (`delegated`), or the customer's (`customer`), with who gave it, how,
a reference and when (SPEC 2.9). `action_types.needs_customer_approval` marks the catalog actions an
approval must name the customer's authority for (SPEC 3.9). Two organization switches (SPEC 3):
`intel_lead_approves_urgent` lets the Intel lead approve an urgent request it has not yet endorsed, on
the incident commander's word (on by default); `allow_self_approval` lets the person who raised a
request decide on it (off by default). Existing requests keep no authority; existing actions need no
customer approval.

Every column is added in place, never by copying a table: the booleans' defaults are the literals "1"
and "0", and the JSON column is nullable with no default (see 0011_guided_ux). The downgrade drops
each column with ALTER TABLE DROP COLUMN.

Revision ID: 0014_action_authority
Revises: 0013_band_positions
Create Date: 2026-10-19 09:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0014_action_authority"
down_revision = "0013_band_positions"
branch_labels = None
depends_on = None

TRUE: Final = "1"
FALSE: Final = "0"


def upgrade() -> None:
    op.add_column(
        "action_requests",
        sa.Column(
            "authority", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=True
        ),
    )
    op.add_column(
        "action_types", sa.Column("needs_customer_approval", sa.Boolean(), nullable=False, server_default=FALSE)
    )
    op.add_column(
        "organizations", sa.Column("intel_lead_approves_urgent", sa.Boolean(), nullable=False, server_default=TRUE)
    )
    op.add_column("organizations", sa.Column("allow_self_approval", sa.Boolean(), nullable=False, server_default=FALSE))


def downgrade() -> None:
    op.drop_column("organizations", "allow_self_approval")
    op.drop_column("organizations", "intel_lead_approves_urgent")
    op.drop_column("action_types", "needs_customer_approval")
    op.drop_column("action_requests", "authority")
