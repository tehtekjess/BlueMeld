"""org archived: an incident archived read-only, and the organization each background job works for

`organizations.archived_at` and `archived_by` say when an admin archived the incident read-only, and
who (SPEC 2.20): from then on nothing in the organization may change until it is unarchived, so the
close-out package and the customer's handover are built from data that stays as it is. Both are empty
while the incident is live; `archived_by` is also empty when it was archived from the command line.

`jobs.org_id` names the organization a background job works for, so the worker can leave an archived
one's jobs queued until it is unarchived. Each job still to run (queued or running) is given its
organization from its payload: a coach run's board, a map agent's organization, a campaign draft's
campaign. A job whose board or campaign is gone, and every finished job, keeps none; a job with none
runs as jobs always did.

Every column is nullable with no default, so each is added in place, never by copying its table (see
0011_guided_ux). The downgrade drops the index, then each column with ALTER TABLE DROP COLUMN; an
archived incident is live again after it.

Revision ID: 0018_org_archived
Revises: 0017_card_revisions
Create Date: 2026-10-24 12:00:00
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0018_org_archived"
down_revision = "0017_card_revisions"
branch_labels = None
depends_on = None

STILL_TO_RUN: Final = ("queued", "running")
JOBS: Final = sa.table(
    "jobs",
    sa.column("id", sa.Integer),
    sa.column("kind", sa.String),
    sa.column("status", sa.String),
    sa.column("payload", sa.JSON),
    sa.column("org_id", sa.String),
)
# The job kinds whose payload names a row that names the organization: (payload key, table).
OWNERS: Final = {
    "coach": ("investigation_id", sa.table("investigations", sa.column("id"), sa.column("org_id"))),
    "campaign_draft": ("campaign_id", sa.table("campaigns", sa.column("id"), sa.column("org_id"))),
}
# The job kind whose payload names the organization itself.
NAMES_ITS_ORG: Final = "map_agent"


def _org_of(bind: sa.Connection, kind: str, payload: Mapping[str, object]) -> object:
    """The organization a job's payload leads to, or None."""
    if kind == NAMES_ITS_ORG:
        return payload.get("org_id")
    owner = OWNERS.get(kind)
    if owner is None:
        return None
    key, table = owner
    return bind.scalar(sa.select(table.c.org_id).where(table.c.id == payload.get(key)))


def upgrade() -> None:
    op.add_column("organizations", sa.Column("archived_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True))
    op.add_column("organizations", sa.Column("archived_by", sa.String(length=40), nullable=True))
    op.add_column("jobs", sa.Column("org_id", sa.String(length=40), nullable=True))
    op.create_index(op.f("ix_jobs_org_id"), "jobs", ["org_id"])
    bind = op.get_bind()
    pending = bind.execute(sa.select(JOBS.c.id, JOBS.c.kind, JOBS.c.payload).where(JOBS.c.status.in_(STILL_TO_RUN)))
    for job_id, kind, payload in pending.all():
        org_id = _org_of(bind, kind, payload if isinstance(payload, dict) else {})
        if isinstance(org_id, str):
            bind.execute(sa.update(JOBS).where(JOBS.c.id == job_id).values(org_id=org_id))


def downgrade() -> None:
    op.drop_index(op.f("ix_jobs_org_id"), table_name="jobs")
    op.drop_column("jobs", "org_id")
    op.drop_column("organizations", "archived_by")
    op.drop_column("organizations", "archived_at")
