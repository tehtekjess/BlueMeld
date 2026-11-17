"""TTP reports as rows in a list (a board's reports, a team's reports, an actor's page): the short
reference plus the status label, actor, completeness, and count of blocking gaps.

A list loads what its rows share in a fixed number of queries, however many rows it has: the links
and resolved templates (`form.links_for`, `templates.resolve_many`), and the versions, stages,
actors, techniques and workspaces the rows name (loaded into the session, so each row's `db.get`
finds them without a query)."""

from __future__ import annotations

from collections.abc import Collection, Sequence
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import InstrumentedAttribute, Session

from ..boards.models import Technique
from ..core.models import Organization, Workspace
from ..db import Base
from ..reports.models import PipelineStage, Version
from ..reports.stages import team_status
from ..serialize import iso
from . import templates
from .assemble import ttp_ref
from .form import Links, completeness, compute_gaps, form, links_for
from .models import ThreatActor, TTPReport


def report_rows(db: Session, rows: Sequence[TTPReport]) -> list[dict[str, Any]]:
    """One list row per report, in the order given."""
    if not rows:
        return []
    # Held until the rows are built: the session keeps loaded rows only while something refers to them.
    named = _load_named_rows(db, rows)
    lk = links_for(db, rows)
    forms = templates.resolve_many(db, rows[0].org_id, (t.attack_id for t in rows))
    out = [_row(db, t, lk[t.id], forms[t.attack_id]) for t in rows]
    del named
    return out


def _load(
    db: Session, model: type[Base], column: InstrumentedAttribute[str], ids: Collection[str | None]
) -> list[Base]:
    """The rows of `model` with these ids, loaded into the session (no query when there are none)."""
    wanted = {i for i in ids if i}
    return list(db.scalars(select(model).where(column.in_(wanted))).all()) if wanted else []


# The rows a list's reports name: (model, its id column, the report's attribute that names it).
NAMED_ROWS: Final[tuple[tuple[type[Base], InstrumentedAttribute[str], str], ...]] = (
    (Version, Version.id, "current_version_id"),
    (PipelineStage, PipelineStage.id, "current_stage_id"),
    (ThreatActor, ThreatActor.id, "threat_actor_id"),
    (Technique, Technique.attack_id, "attack_id"),
    (Workspace, Workspace.id, "workspace_id"),
    (Organization, Organization.id, "org_id"),
)


def _load_named_rows(db: Session, rows: Sequence[TTPReport]) -> list[Base]:
    """The versions, stages, actors, techniques, workspaces and organization the rows name, so that
    serializing each row reads them from the session (`db.get`) without a query."""
    return [x for model, column, attr in NAMED_ROWS for x in _load(db, model, column, [getattr(t, attr) for t in rows])]


def _row(db: Session, t: TTPReport, lk: Links, template: Sequence[templates.TemplateField]) -> dict[str, Any]:
    org = db.get_one(Organization, t.org_id)
    fields = form(db, t, lk, template)
    gaps = compute_gaps(db, t, fields)
    ver = db.get(Version, t.current_version_id) if t.current_version_id else None
    stage = db.get(PipelineStage, t.current_stage_id) if t.current_stage_id else None
    a = db.get(ThreatActor, t.threat_actor_id) if t.threat_actor_id else None
    return {
        **ttp_ref(db, t),
        "status_label": team_status(org, t, stage, ver.number if ver else None),
        "threat_actor": {"id": a.id, "name": a.name, "is_default": a.is_default} if a else None,
        "completeness": completeness(fields, gaps),
        "blocking_gaps": len([g for g in gaps if g["blocking"]]),
        "tactic": t.tactic,
        "updated_at": iso(t.updated_at),
    }
