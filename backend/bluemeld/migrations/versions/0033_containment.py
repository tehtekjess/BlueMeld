"""containment: which actions cut a system off, and which systems each one did

Every executed action left a containment event, and the map read any of them as its system being contained: a
locked-out account and a blocked address too (SPEC 2.9, 4.5). `action_types.contains_target` now says whether an
action cuts its target off the network, and `events.contained_system_ids` which systems an executed one did.

Data:

- BlueMeld's own isolation actions contain; an organization's own do when their name says they isolate, contain or
  quarantine a system or a subnet. An admin can change it in the action catalog, for actions carried out from then on.
- The event of an action that contains keeps its target; any other action's contained nothing. An event a person
  recorded has no list, and is read from its ends. A range isolated before this has no list of its systems either.
- Containment of a machine other teams share was also kept on their copies (`systems.cop_synced`), with a time of its
  own. Every map now reads it from the events, so those marks go.

Both columns are added in place. The downgrade drops them, and with them which systems an isolated range held. The older
release then reads every containment event as its system being contained again, on the team's own map and the COP; the
other teams' copies, whose marks are gone, show it only from the next action on.

Revision ID: 0033_containment
Revises: 0032_setup_windows
Create Date: 2026-12-15 19:00:00
"""

from __future__ import annotations

import re
from typing import Final

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0033_containment"
down_revision = "0032_setup_windows"
branch_labels = None
depends_on = None

FALSE: Final = "0"
# An action's name says it cuts a system off, and not that it undoes that or is about a message or a file.
CUTS_OFF: Final = re.compile(r"isolat|contain(?!er)|quarantin", re.I)
CUTS_NOTHING_OFF: Final = re.compile(
    r"releas|lift|remov|restor|reconnect|undo|(?<![a-z])end[ _]|un-?(isolat|contain|quarantin)"
    r"|mail|message|attachment|file",
    re.I,
)
SYSTEM_KINDS: Final = ("", "subnet", "host", "ip", "domain", "mac")  # the target kinds that name a system, or any
CONTAINED_KEYS: Final = ("_contained_at", "_contained_by")

ID = sa.String(40)
TYPES = sa.table(
    "action_types",
    sa.column("id", ID),
    sa.column("key", sa.String),
    sa.column("label", sa.String),
    sa.column("target_kind", sa.String),
    sa.column("contains_target", sa.Boolean),
)
REQUESTS = sa.table("action_requests", sa.column("action_type_id", ID), sa.column("containment_event_id", ID))
EVENTS = sa.table(
    "events",
    sa.column("id", ID),
    sa.column("target_system_id", ID),
    sa.column("contained_system_ids", bluemeld.db.JSONType),
)
SYSTEMS = sa.table("systems", sa.column("id", ID), sa.column("cop_synced", bluemeld.db.JSONType))


def upgrade() -> None:
    op.add_column("action_types", sa.Column("contains_target", sa.Boolean(), nullable=False, server_default=FALSE))
    op.add_column("events", sa.Column("contained_system_ids", bluemeld.db.JSONType, nullable=True))
    db = op.get_bind()
    containing = _mark_actions(db)
    _mark_events(db, containing)
    _drop_marks(db)


def _mark_actions(db: sa.Connection) -> set[str]:
    """Say which actions cut their target off; returns their ids."""
    containing = {r.id for r in db.execute(sa.select(TYPES)).all() if _contains(f"{r.key} {r.label}", r.target_kind)}
    for type_id in sorted(containing):
        db.execute(TYPES.update().where(TYPES.c.id == type_id).values(contains_target=True))
    return containing


def _contains(name: str, target_kind: str | None) -> bool:
    on_systems = (target_kind or "") in SYSTEM_KINDS
    return on_systems and bool(CUTS_OFF.search(name)) and not CUTS_NOTHING_OFF.search(name)


def _mark_events(db: sa.Connection, containing: set[str]) -> None:
    """Give each executed action's event the systems it cut off: its target, or none."""
    executed = db.execute(
        sa.select(EVENTS.c.id, EVENTS.c.target_system_id, REQUESTS.c.action_type_id).join_from(
            REQUESTS, EVENTS, EVENTS.c.id == REQUESTS.c.containment_event_id
        )
    ).all()
    for event_id, target, type_id in executed:
        cut_off = [target] if target and type_id in containing else []
        db.execute(EVENTS.update().where(EVENTS.c.id == event_id).values(contained_system_ids=cut_off))


def _drop_marks(db: sa.Connection) -> None:
    """Drop the containment kept on the teams' systems."""
    for system_id, synced in db.execute(sa.select(SYSTEMS.c.id, SYSTEMS.c.cop_synced)).all():
        if any(key in (synced or {}) for key in CONTAINED_KEYS):
            kept = {key: value for key, value in synced.items() if key not in CONTAINED_KEYS}
            db.execute(SYSTEMS.update().where(SYSTEMS.c.id == system_id).values(cop_synced=kept))


def downgrade() -> None:
    op.drop_column("events", "contained_system_ids")
    op.drop_column("action_types", "contains_target")
