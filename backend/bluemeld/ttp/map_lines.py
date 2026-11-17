"""The TTP layer of a workspace map: one line per TTP report from its source system to its target,
coloured by actor, dashed until Management has the report, with its affected systems to pulse."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Technique
from ..core.models import Workspace
from ..core.principal import Principal
from ..serialize import iso
from .assemble import team_code
from .models import SystemRole, ThreatActor, TTPReport, TTPReportSystem, TTPStatus

# Reports drawn solid: Management has them (or has accepted them); everything else is a draft.
_SOLID_STATUSES: Final = frozenset({TTPStatus.ACCEPTED, TTPStatus.WITH_MANAGEMENT})

RolesBySystem = Mapping[str, list[str]]  # role -> canonical system ids


def map_lines(db: Session, p: Principal, ws_id: str, cmap: Mapping[str, str]) -> list[dict[str, Any]]:
    """TTP lines for the workspace map: source -> target per report, coloured by actor; drafts
    dashed; affected systems listed for a pulse. `cmap` maps each system to its canonical one."""
    if not _sees_ttp_layer(p, ws_id):
        return []
    rows = db.scalars(
        select(TTPReport)
        .where(TTPReport.workspace_id == ws_id, TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.number)
    ).all()
    if not rows:
        return []
    roles = _roles_by_report(db, rows, cmap)
    actors = _actors_for(db, rows)
    techs = _techniques_for(db, rows)
    prefix = team_code(db.get(Workspace, ws_id))
    out: list[dict[str, Any]] = []
    for t in rows:
        r = roles.get(t.id, {})
        base = {
            **_line_base(t, techs.get(t.attack_id or "")),
            "key": f"{prefix}-T{t.number}",
            "actor": _actor_out(actors.get(t.threat_actor_id or "")),
            "affected": r.get(SystemRole.AFFECTED, []),
        }
        out += _lines(base, r)
    return out


def _sees_ttp_layer(p: Principal, ws_id: str) -> bool:
    return p.is_intel or p.in_workspace(ws_id) or p.is_client


def _roles_by_report(
    db: Session, rows: Sequence[TTPReport], cmap: Mapping[str, str]
) -> dict[str, dict[str, list[str]]]:
    by_ttp: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    ids = [t.id for t in rows]
    for r in db.scalars(
        select(TTPReportSystem)
        .where(TTPReportSystem.ttp_report_id.in_(ids))
        .order_by(TTPReportSystem.ttp_report_id, TTPReportSystem.role, TTPReportSystem.system_id)
    ).all():
        by_ttp[r.ttp_report_id][r.role].append(cmap.get(r.system_id, r.system_id))
    return by_ttp


def _actors_for(db: Session, rows: Sequence[TTPReport]) -> dict[str, ThreatActor]:
    ids = {t.threat_actor_id for t in rows if t.threat_actor_id}
    return {a.id: a for a in db.scalars(select(ThreatActor).where(ThreatActor.id.in_(ids))).all()}


def _techniques_for(db: Session, rows: Sequence[TTPReport]) -> dict[str, Technique]:
    ids = {t.attack_id for t in rows if t.attack_id}
    return {x.attack_id: x for x in db.scalars(select(Technique).where(Technique.attack_id.in_(ids))).all()}


def _line_base(t: TTPReport, tech: Technique | None) -> dict[str, Any]:
    return {
        "layer": "ttp",
        "ttp_id": t.id,
        "investigation_id": t.investigation_id,
        "attack_id": t.attack_id,
        "technique_name": tech.name if tech else None,
        "tactic": t.tactic or (next(iter(tech.tactics or []), None) if tech else None),
        "status": t.status,
        "draft": t.status not in _SOLID_STATUSES,
        "first_seen": iso(t.first_seen),
    }


def _actor_out(a: ThreatActor | None) -> dict[str, Any] | None:
    return {"id": a.id, "name": a.name, "is_default": a.is_default} if a else None


def _lines(base: Mapping[str, Any], roles: RolesBySystem) -> list[dict[str, Any]]:
    """One line per source and target pair. A report with no source (or target) still draws a
    line from (or to) an unknown end, but never from nowhere to nowhere."""
    srcs: list[str | None] = list(roles.get(SystemRole.SOURCE, [])) or [None]
    tgts: list[str | None] = list(roles.get(SystemRole.TARGET, [])) or [None]
    return [{**base, "from": s, "to": g} for s in srcs for g in tgts if s is not None or g is not None]
