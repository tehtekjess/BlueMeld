"""containment: which actions cut a system off, and which systems each one did

Every executed action left a containment event, and the map read any of them as its system being contained: a
locked-out account and a blocked address too (SPEC 2.9, 4.5). `action_types.contains_target` now says whether an
action cuts its target off the network, and `events.contained_system_ids` which systems an executed one did.

Data:

- BlueMeld's own isolation actions contain; an organization's own do when their name says isolate, contain or
  quarantine. An admin can change it in the action catalog.
- The event of an action that contains keeps its target; any other action's contained nothing. An event a person
  recorded has no list, and is read from its ends.
- Containment kept on the other teams' copies of a machine (`systems.cop_synced`) goes where no event contains the
  machine any more.

Both columns are added in place. The downgrade drops them: the older release reads every containment event as its
system being contained again, but doesn't get back the copies' marks this removed.

Revision ID: 0033_containment
Revises: 0032_setup_windows
Create Date: 2026-12-15 19:00:00
"""

from __future__ import annotations

import re
from typing import Any, Final

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0033_containment"
down_revision = "0032_setup_windows"
branch_labels = None
depends_on = None

FALSE: Final = "0"
CUTS_OFF: Final = re.compile(r"isolat|contain(?!er)|quarantin", re.I)
CONTAINED_KEYS: Final = ("_contained_at", "_contained_by")

ID = sa.String(40)
TYPES = sa.table(
    "action_types", sa.column("id", ID), sa.column("key", sa.String), sa.column("label", sa.String),
    sa.column("contains_target", sa.Boolean),
)  # fmt: skip
REQUESTS = sa.table("action_requests", sa.column("action_type_id", ID), sa.column("containment_event_id", ID))
EVENTS = sa.table(
    "events", sa.column("id", ID), sa.column("kind", sa.String), sa.column("source_system_id", ID),
    sa.column("target_system_id", ID), sa.column("contained_system_ids", bluemeld.db.JSONType),
)  # fmt: skip
SYSTEMS = sa.table(
    "systems", sa.column("id", ID), sa.column("merged_into_id", ID), sa.column("cop_system_id", ID),
    sa.column("cop_synced", bluemeld.db.JSONType),
)  # fmt: skip


def upgrade() -> None:
    op.add_column(
        "action_types", sa.Column("contains_target", sa.Boolean(), nullable=False, server_default=sa.text(FALSE))
    )
    op.add_column("events", sa.Column("contained_system_ids", bluemeld.db.JSONType, nullable=True))
    db = op.get_bind()
    containing = _mark_actions(db)
    _mark_events(db, containing)
    _clear_copies(db)


def _mark_actions(db: sa.Connection) -> set[str]:
    """Say which actions cut their target off; returns their ids."""
    rows = db.execute(sa.select(TYPES.c.id, TYPES.c.key, TYPES.c.label)).all()
    containing = {r.id for r in rows if CUTS_OFF.search(f"{r.key} {r.label}")}
    for type_id in sorted(containing):
        db.execute(TYPES.update().where(TYPES.c.id == type_id).values(contains_target=True))
    return containing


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


def _clear_copies(db: sa.Connection) -> None:
    """Drop the containment kept on a team's system when no event contains that machine any more."""
    systems: dict[str, Any] = {r.id: r for r in db.execute(sa.select(SYSTEMS)).all()}
    marked = [s for s in systems.values() if any(k in (s.cop_synced or {}) for k in CONTAINED_KEYS)]
    if not marked:
        return
    contained = {_machine(systems, system_id) for system_id in _cut_off(db)}
    for s in marked:
        if s.cop_system_id not in contained:
            kept = {k: v for k, v in s.cop_synced.items() if k not in CONTAINED_KEYS}
            db.execute(SYSTEMS.update().where(SYSTEMS.c.id == s.id).values(cop_synced=kept))


def _cut_off(db: sa.Connection) -> set[str]:
    """The systems the containment events cut off, as the upgraded release reads them."""
    found: set[str] = set()
    for e in db.execute(sa.select(EVENTS).where(EVENTS.c.kind == "containment")).all():
        ends = {end for end in (e.source_system_id, e.target_system_id) if end}
        found |= (
            set(e.contained_system_ids) if e.contained_system_ids is not None else ends if len(ends) == 1 else set()
        )
    return found


def _machine(systems: dict[str, Any], system_id: str) -> str | None:
    """The COP system a team's system is linked to, after merges."""
    seen: set[str] = set()
    s = systems.get(system_id)
    while s is not None and s.merged_into_id and s.id not in seen:
        seen.add(s.id)
        s = systems.get(s.merged_into_id)
    return s.cop_system_id if s is not None else None


def downgrade() -> None:
    op.drop_column("events", "contained_system_ids")
    op.drop_column("action_types", "contains_target")
