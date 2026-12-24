"""A TTP report as the API and versions show it: its key and reference, the full view for the team
and the Intel cell, the snapshot a version freezes, and the replay items built from a snapshot.
The template form, gaps, and links behind the full view are in `form.py`."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import EventKind, Investigation, Precision, Technique
from ..core.models import Organization, Workspace
from ..core.principal import Principal
from ..observables.models import IocState, Observable
from ..reports.assemble import cited_event_dict, evidence_dict, load_event_context, obs_ref
from ..reports.gate import UNWAIVABLE, ComputedGap, gap_dict
from ..reports.models import GapSource, PipelineStage, ReviewGap, Version
from ..reports.stages import stage_label, team_status
from ..serialize import iso, names_for
from . import templates
from .constants import Audience, FieldKind
from .form import Links, candidates, completeness, compute_gaps, form, links, relevant_investigations
from .models import EDITABLE, UNDER_REVIEW, SystemRole, ThreatActor, TTPReport

DEFAULT_KEY_PREFIX: Final = "WS"
KEY_PREFIX_MAX_CHARS: Final = 10
ROLE_LABEL: Final[Mapping[str, str]] = {
    SystemRole.SOURCE: "Source",
    SystemRole.TARGET: "Target",
    SystemRole.AFFECTED: "Affected",
}
SUPPORTING_OBSERVABLE: Final = "Supporting observable"
# The audiences that can file an observable, and so are offered candidate chips.
_CANDIDATE_AUDIENCES: Final = frozenset({Audience.TEAM, Audience.INTEL})
# What a version freezes of the full view (the form and the waived gaps are reduced separately).
SNAPSHOT_KEYS: Final = (
    "id",
    "key",
    "number",
    "attack_id",
    "technique",
    "tactic",
    "title",
    "behavior",
    "management_text",
    "first_seen",
    "last_seen",
    "precision",
    "confidence",
    "threat_actor",
    "attribution_confidence",
    "attribution_rationale",
    "intel_assessment",
    "template_values",
    "systems",
    "observables",
    "evidence",
    "events",
    "investigations",
)
# How a replay step without events is drawn, by the report's tactic.
TACTIC_KIND: Final = {
    "reconnaissance": EventKind.CONNECTION,
    "resource-development": EventKind.OTHER,
    "initial-access": EventKind.DELIVERY,
    "execution": EventKind.EXECUTION,
    "persistence": EventKind.PERSISTENCE,
    "privilege-escalation": EventKind.EXECUTION,
    "defense-evasion": EventKind.EXECUTION,
    "credential-access": EventKind.CREDENTIAL,
    "discovery": EventKind.DISCOVERY,
    "lateral-movement": EventKind.MOVEMENT,
    "collection": EventKind.EXECUTION,
    "command-and-control": EventKind.CONNECTION,
    "exfiltration": EventKind.EXFIL,
    "impact": EventKind.EXECUTION,
}
# Phishing and its sub-techniques are always drawn as a delivery, whatever the tactic.
PHISHING_TECHNIQUE: Final = "T1566"


# ---- keys and references ------------------------------------------------------------------


def ws_prefix(slug: str) -> str:
    """A report-key prefix from a workspace slug, for a team without a code: its capitals and digits."""
    return re.sub(r"[^A-Z0-9]", "", (slug or DEFAULT_KEY_PREFIX).upper())[:KEY_PREFIX_MAX_CHARS] or DEFAULT_KEY_PREFIX


def team_code(ws: Workspace | None) -> str:
    """The prefix on a team's report keys: its code (CYAN-T3)."""
    return (ws.code if ws is not None and ws.code else None) or ws_prefix(ws.slug if ws else "")


def key_for(db: Session, t: TTPReport, ws: Workspace | None = None) -> str:
    """The report's key, its team code and number (CYAN-T3); pass `ws` when it is already loaded."""
    ws = ws or db.get(Workspace, t.workspace_id)
    return f"{team_code(ws)}-T{t.number}"


def ttp_ref(db: Session, t: TTPReport) -> dict[str, Any]:
    """The short form of a report that lists and links show."""
    tech = db.get(Technique, t.attack_id) if t.attack_id else None
    return _ttp_ref(t, tech, db.get(Workspace, t.workspace_id))


def ttp_refs(db: Session, reports: Sequence[TTPReport]) -> list[dict[str, Any]]:
    """`ttp_ref` of each report, in order: the techniques and workspaces they name are read in a
    query each, not in queries a report."""
    if not reports:
        return []
    attack_ids = {t.attack_id for t in reports if t.attack_id}
    techs = {x.attack_id: x for x in db.scalars(select(Technique).where(Technique.attack_id.in_(attack_ids)))}
    wss = {w.id: w for w in db.scalars(select(Workspace).where(Workspace.id.in_({t.workspace_id for t in reports})))}
    return [_ttp_ref(t, techs.get(t.attack_id or ""), wss.get(t.workspace_id)) for t in reports]


def _ttp_ref(t: TTPReport, tech: Technique | None, ws: Workspace | None) -> dict[str, Any]:
    return {
        "key": f"{team_code(ws)}-T{t.number}",
        "id": t.id,
        "number": t.number,
        "attack_id": t.attack_id,
        "technique_name": tech.name if tech else None,
        "title": t.title,
        "status": t.status,
        "workspace_id": t.workspace_id,
        "investigation_id": t.investigation_id,
        "threat_actor_id": t.threat_actor_id,
        "first_seen": iso(t.first_seen),
        "current_version_id": t.current_version_id,
    }


def technique_ref(db: Session, attack_id: str | None) -> dict[str, Any] | None:
    """A technique's id, name, gloss, and tactics; an unknown id is shown as itself."""
    if not attack_id:
        return None
    return _technique_dict(attack_id, db.get(Technique, attack_id))


def technique_refs(db: Session, attack_ids: Iterable[str | None]) -> dict[str, dict[str, Any]]:
    """`technique_ref` of each of these ids, by id, in one query (a list's rows, rather than a
    query a row)."""
    ids = {i for i in attack_ids if i}
    found = {t.attack_id: t for t in db.scalars(select(Technique).where(Technique.attack_id.in_(ids)))} if ids else {}
    return {i: _technique_dict(i, found.get(i)) for i in ids}


def _technique_dict(attack_id: str, tech: Technique | None) -> dict[str, Any]:
    if tech is None:
        return {"id": attack_id, "name": attack_id, "gloss": "", "tactics": []}
    return {"id": attack_id, "name": tech.name, "gloss": tech.gloss, "tactics": tech.tactics}


def actor_ref(db: Session, actor_id: str | None) -> dict[str, Any] | None:
    """The actor a report is attributed to, following merges to the surviving actor."""
    if not actor_id:
        return None
    a = db.get(ThreatActor, actor_id)
    seen: set[str] = set()
    while a is not None and a.merged_into_id and a.id not in seen:
        seen.add(a.id)
        a = db.get(ThreatActor, a.merged_into_id)
    if a is None:
        return None
    return {"id": a.id, "name": a.name, "kind": a.kind, "curation": a.curation, "is_default": a.is_default}


# ---- the full view ------------------------------------------------------------------------


def ttp_dict(db: Session, t: TTPReport, *, audience: str = Audience.TEAM, internal: bool = False) -> dict[str, Any]:
    """A TTP report in full: its fields, links, template form, gaps, and completeness.

    Args:
        db: The request's session.
        t: The report.
        audience: Who it is for (`Audience`): the team's board and Intel review also get the
            candidate chips; only Intel sees the gaps from the version check.
        internal: Add the pipeline internals (stage, hold, version draft).
    """
    lk = links(db, t)
    fields = form(db, t, lk)
    gaps = compute_gaps(db, t, fields)
    org = db.get_one(Organization, t.org_id)
    stage = db.get(PipelineStage, t.current_stage_id) if t.current_stage_id else None
    names = names_for(db, [*(e.uploaded_by for e in lk["evidence"]), t.created_by])
    d: dict[str, Any] = {
        **ttp_ref(db, t),
        **_report_fields(db, t),
        **_status_fields(db, org, t, stage),
        **_authorship(t, names),
        **_linked_items(db, lk, fields, names),
        "fields": fields,
        **_gap_views(db, t, gaps, audience),
        "completeness": completeness(fields, gaps),
        "investigations": [
            {"id": i.id, "number": i.number, "title": i.title, "status": i.status}
            for i in relevant_investigations(db, t, lk)
        ],
    }
    if audience in _CANDIDATE_AUDIENCES:
        d["candidates"] = candidates(db, t, fields, lk)
    if internal:
        d.update(_internals(org, t, stage))
    return d


def _audience(p: Principal, t: TTPReport) -> str:
    if p.in_workspace(t.workspace_id):
        return Audience.TEAM
    return Audience.INTEL if p.is_intel else Audience.CLIENT


def report_for(db: Session, p: Principal, t: TTPReport) -> dict[str, Any]:
    """The report in full as the caller sees it: as its team, the Intel cell, or an API client.
    Only the Intel cell gets the pipeline internals (stage, hold, version draft)."""
    return ttp_dict(db, t, audience=_audience(p, t), internal=p.is_intel)


def _report_fields(db: Session, t: TTPReport) -> dict[str, Any]:
    return {
        "technique": technique_ref(db, t.attack_id),
        "tactic": t.tactic,
        "tactics": templates.technique_tactics(db, t.attack_id),
        "behavior": t.behavior,
        "management_text": t.management_text,
        "first_seen": iso(t.first_seen),
        "last_seen": iso(t.last_seen),
        "precision": t.precision,
        "confidence": t.confidence,
        "threat_actor": actor_ref(db, t.threat_actor_id),
        "attribution_confidence": t.attribution_confidence,
        "attribution_rationale": t.attribution_rationale,
        "attribution_by_role": t.attribution_by_role,
        "intel_assessment": t.intel_assessment,
        "template_values": t.template_values or {},
        "tlp": t.tlp,
    }


def _status_fields(db: Session, org: Organization, t: TTPReport, stage: PipelineStage | None) -> dict[str, Any]:
    ver = db.get(Version, t.current_version_id) if t.current_version_id else None
    return {
        "status_label": team_status(org, t, stage, ver.number if ver else None),
        "raw_status": t.status,
        "editable": t.status in EDITABLE,
        "under_review": t.status in UNDER_REVIEW,
        "returned_feedback": t.returned_feedback,
        "withdrawn_reason": t.withdrawn_reason,
        "current_version": _version_ref(ver) if ver else None,
    }


def _version_ref(ver: Version) -> dict[str, Any]:
    return {
        "id": ver.id,
        "number": ver.number,
        "state": ver.state,
        "tlp": ver.tlp,
        "created_at": iso(ver.created_at),
        "accepted_at": iso(ver.accepted_at),
    }


def _authorship(t: TTPReport, names: Mapping[str, str]) -> dict[str, Any]:
    return {
        "created_by": t.created_by,
        "created_by_name": names.get(t.created_by or ""),
        "created_at": iso(t.created_at),
        "updated_at": iso(t.updated_at),
        "submitted_at": iso(t.submitted_at),
        "accepted_at": iso(t.accepted_at),
    }


def _linked_items(
    db: Session, lk: Links, fields: Sequence[Mapping[str, Any]], names: Mapping[str, str]
) -> dict[str, Any]:
    field_label = {f["key"]: f["label"] for f in fields}
    ctx = load_event_context(db, lk["events"])
    return {
        "systems": [{**s, "role_label": field_label.get(s["role"], ROLE_LABEL[s["role"]])} for s in lk["systems"]],
        "observables": [_observable_out(k, o, field_label) for k, o in lk["observables"]],
        "evidence": [evidence_dict(e, names) for e in lk["evidence"]],
        "events": [cited_event_dict(e, *ctx) for e in lk["events"]],
    }


def _observable_out(key: str, o: Observable, field_label: Mapping[str, str]) -> dict[str, Any]:
    return {
        **(obs_ref(o) or {}),
        "field_key": key,
        "field_label": field_label.get(key, SUPPORTING_OBSERVABLE) if key else SUPPORTING_OBSERVABLE,
    }


def _gap_views(db: Session, t: TTPReport, gaps: Sequence[ComputedGap], audience: str) -> dict[str, Any]:
    stored = db.scalars(
        select(ReviewGap)
        .where(ReviewGap.ttp_report_id == t.id, ReviewGap.open.is_(True))
        .order_by(ReviewGap.created_at, ReviewGap.id)
    ).all()
    waived = {(g.code, g.target_id): g for g in stored if g.waived}
    waiver_names = names_for(db, [g.waived_by for g in stored if g.waived])
    return {
        "gaps": [_gap_out(g, waived) for g in gaps],
        # who waived each item: the team at submit (template, rubric) or the Intel lead in the version check
        "stored_gaps": [_stored_gap_out(g, waiver_names) for g in stored if _shows_stored_gap(g, audience)],
    }


def _shows_stored_gap(g: ReviewGap, audience: str) -> bool:
    """The version check's gaps are the Intel cell's alone."""
    return g.source != GapSource.VERSION or audience == Audience.INTEL


def _stored_gap_out(g: ReviewGap, waiver_names: Mapping[str, str]) -> dict[str, Any]:
    return {**gap_dict(g), "waived_by_name": waiver_names.get(g.waived_by or "") if g.waived else None}


def _gap_out(g: ComputedGap, waived: Mapping[tuple[str, str | None], ReviewGap]) -> dict[str, Any]:
    w = waived.get((g["code"], g.get("target_id")))
    return {
        **g,
        "waivable": g["code"] not in UNWAIVABLE,
        "waived": w is not None,
        "waiver_reason": w.waiver_reason if w is not None else None,
        "id": w.id if w is not None else None,
    }


def _internals(org: Organization, t: TTPReport, stage: PipelineStage | None) -> dict[str, Any]:
    return {
        "stage": (
            {"id": stage.id, "key": stage.key, "label": stage_label(org, stage), "kind": stage.kind} if stage else None
        ),
        "held": t.held,
        "version_draft": t.version_draft or {},
    }


# ---- the snapshot a version freezes -------------------------------------------------------


def snapshot(db: Session, t: TTPReport) -> dict[str, Any]:
    """What a version freezes. Management reads this; exports render it."""
    d = ttp_dict(db, t, audience=Audience.SNAPSHOT)
    snap = {k: d[k] for k in SNAPSHOT_KEYS}
    snap["fields"] = [_snapshot_field(f) for f in d["fields"]]
    snap["waived_gaps"] = [
        {"code": g["code"], "text": g["text"], "reason": g["waiver_reason"]} for g in d["gaps"] if g["waived"]
    ]
    snap.update(_origin(db, t))
    snap["counts"] = _snapshot_counts(snap)
    return snap


def _snapshot_field(f: Mapping[str, Any]) -> dict[str, Any]:
    kind = f.get("kind")
    return {
        "key": f["key"],
        "label": f["label"],
        "kind": kind,
        "requirement": f.get("requirement"),
        "satisfied": f["satisfied"],
        "values": f.get("values", []) if kind != FieldKind.SUPPORT else [],
        "count": f["count"],
    }


def _origin(db: Session, t: TTPReport) -> dict[str, Any]:
    ws = db.get(Workspace, t.workspace_id)
    origin = db.get(Investigation, t.investigation_id)
    return {
        "workspace": {"id": ws.id, "name": ws.name} if ws else None,
        "investigation": {"id": origin.id, "number": origin.number, "title": origin.title} if origin else None,
    }


def _snapshot_counts(snap: Mapping[str, Any]) -> dict[str, int]:
    return {
        "systems": len(snap["systems"]),
        "observables": len(snap["observables"]),
        "iocs": len([o for o in snap["observables"] if o["ioc"] == IocState.YES]),
        "evidence": len([e for e in snap["evidence"] if not e["tombstoned"]]),
        "events": len(snap["events"]),
    }


# ---- replay items -------------------------------------------------------------------------


def kind_for(tactic: str | None, attack_id: str | None = None) -> str:
    """The event kind a report's replay step is drawn as, from its tactic (phishing is a delivery)."""
    if attack_id and attack_id.startswith(PHISHING_TECHNIQUE):
        return EventKind.DELIVERY
    return TACTIC_KIND.get(tactic or "", EventKind.OTHER)


def items_from_snapshot(
    snap: Mapping[str, Any],
    version: Mapping[str, str | int] | None = None,
    *,
    draft: bool = False,
    per_event: bool = True,
) -> list[dict[str, Any]]:
    """Replay items for one TTP report: its cited events in time order (each card carries the
    technique), or the report itself as one step when it cites no events or `per_event` is off."""
    base = _item_base(snap, version, draft=draft)
    roles: dict[str, list[str]] = {
        role: [s["system_id"] for s in snap.get("systems", []) if s["role"] == role] for role in SystemRole
    }
    if per_event and snap.get("events"):
        return [
            {
                **e,
                **base,
                "actor": (e.get("principal") or {}).get("value") or base["actor"],
                "affected_system_ids": roles[SystemRole.AFFECTED],
            }
            for e in snap["events"]
        ]
    return [_report_item(snap, version, base, roles)]


def _item_base(snap: Mapping[str, Any], version: Mapping[str, str | int] | None, *, draft: bool) -> dict[str, Any]:
    tech = snap.get("technique")
    actor = (snap.get("threat_actor") or {}).get("name")
    ttp = {
        "id": snap["id"],
        "key": snap["key"],
        "attack_id": snap.get("attack_id"),
        "version": (version or {}).get("number"),
    }
    return {
        "technique": tech,
        "tactic": snap.get("tactic") or ((tech or {}).get("tactics") or [None])[0],
        "threat_actor": actor,
        "ttp": ttp,
        "draft": draft,
        "actor": actor,
    }


def _report_item(
    snap: Mapping[str, Any],
    version: Mapping[str, str | int] | None,
    base: Mapping[str, Any],
    roles: Mapping[str, list[str]],
) -> dict[str, Any]:
    return {
        **base,
        "id": f"{snap['id']}:{(version or {}).get('id', 'live')}",
        "kind": kind_for(base["tactic"], snap.get("attack_id")),
        "occurred_at": snap.get("first_seen"),
        "precision": snap.get("precision") or Precision.SECOND,
        **_report_ends(roles),
        **_descriptions(snap),
        "evidence_ids": [e["id"] for e in snap.get("evidence", [])],
        "title_prefix": _title_prefix(snap),
        "created_at": snap.get("first_seen"),
        "investigation_id": (snap.get("investigation") or {}).get("id"),
    }


def _report_ends(roles: Mapping[str, list[str]]) -> dict[str, Any]:
    """A report drawn as one step runs from its first source to its first target; the other
    systems it names pulse as affected."""
    sources, targets = roles[SystemRole.SOURCE], roles[SystemRole.TARGET]
    return {
        "source_system_id": sources[0] if sources else None,
        "target_system_id": targets[0] if targets else None,
        "affected_system_ids": sources[1:] + targets[1:] + roles[SystemRole.AFFECTED],
    }


def _descriptions(snap: Mapping[str, Any]) -> dict[str, str]:
    """The step's text: the behavior, and for Management its own text when there is one."""
    return {
        "description_analyst": snap.get("behavior") or "",
        "description_management": snap.get("management_text") or snap.get("behavior") or "",
    }


def _title_prefix(snap: Mapping[str, Any]) -> str:
    """The report's key and technique name (or id), heading the step's card."""
    technique = (snap.get("technique") or {}).get("name") or snap.get("attack_id") or ""
    return f"{snap['key']} {technique}".strip()
