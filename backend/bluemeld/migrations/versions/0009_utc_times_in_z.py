"""UTC times in Z: stored JSON written before every time ended in "Z"

The API writes every time as UTC ending in "Z" (`serialize.iso`). Earlier releases wrote the same
instants ending in "+00:00" into JSON they stored: outbox payloads (which the event feed and
webhooks send as they are), audit details, version and brief snapshots and their keyframes, COP
release snapshots, action-request histories, card metadata and the rest. After an upgrade the feed
and those snapshots mixed the two forms.

This rewrites, in the JSON columns listed below, every string that is a time ending in "+00:00"
to the same time ending in "Z". Nothing else changes: a time with another offset, or none, may be
what a person typed, so it is left as it is. A downgrade leaves the times in "Z", which earlier
releases read as well.

Revision ID: 0009_utc_times_in_z
Revises: 0008_seeded_defaults
Create Date: 2026-10-04 18:00:00
"""

from __future__ import annotations

import re
from typing import Any, Final

import sqlalchemy as sa
from alembic import op

revision = "0009_utc_times_in_z"
down_revision = "0008_seeded_defaults"
branch_labels = None
depends_on = None

# The JSON columns that can hold times written by `serialize.iso`, by table.
TIME_COLUMNS: Final = {
    "outbox": ("payload",),
    "jobs": ("payload",),
    "audit_log": ("detail",),
    "cop_releases": ("snapshot_json",),
    "actor_brief_versions": ("summary_json", "keyframes_json"),
    "versions": ("snapshot_json", "keyframes_json", "return_questions"),
    "action_requests": ("history",),
    "cards": ("meta",),
    "ttp_reports": ("version_draft", "returned_feedback"),
    "reviews": ("questions",),
    "questions": ("source",),
    "env_uploads": ("proposal_json",),
    "bulletins": ("released_indicators_json",),
}
UTC_OFFSET_TIME: Final = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?\+00:00")
BATCH: Final = 500


def _in_z(value: Any) -> Any:
    """`value` with every "+00:00" time in it (at any depth) ending in "Z" instead."""
    if isinstance(value, str):
        return value[: -len("+00:00")] + "Z" if UTC_OFFSET_TIME.fullmatch(value) else value
    if isinstance(value, list):
        return [_in_z(v) for v in value]
    if isinstance(value, dict):
        return {k: _in_z(v) for k, v in value.items()}
    return value


def _rewrite(conn: sa.Connection, table: sa.Table, column: sa.Column[Any]) -> None:
    """Rewrite the column's times in batches, reading only rows whose text holds "+00:00"."""
    key = list(table.primary_key.columns)
    last: tuple[Any, ...] | None = None
    while True:
        query = sa.select(*key, column).where(sa.cast(column, sa.Text).like('%+00:00"%')).order_by(*key).limit(BATCH)
        if last is not None:
            query = query.where(sa.tuple_(*key) > sa.tuple_(*last))
        rows = conn.execute(query).all()
        for row in rows:
            *ids, value = row
            fixed = _in_z(value)
            if fixed != value:
                where = sa.and_(*(k == i for k, i in zip(key, ids, strict=True)))
                conn.execute(sa.update(table).where(where).values({column.name: fixed}))
        if len(rows) < BATCH:
            return
        last = tuple(rows[-1][: len(key)])


def upgrade() -> None:
    conn = op.get_bind()
    meta = sa.MetaData()
    for name, columns in TIME_COLUMNS.items():
        table = sa.Table(name, meta, autoload_with=conn)
        for column_name in columns:
            _rewrite(conn, table, table.c[column_name])


def downgrade() -> None:
    """Times stay in "Z", which earlier releases read too."""
