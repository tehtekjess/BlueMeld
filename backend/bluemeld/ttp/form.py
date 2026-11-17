"""A TTP report's template form: what the report links to, each template field with its fill state,
the gaps that keep the report from submission, its completeness, and the candidate chips offered
for empty observable fields. `assemble.py` serializes all of this; the review gate stores the gaps."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Mapping, Sequence
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..boards.models import Event, Evidence, Investigation
from ..environment import systems as sys_service
from ..environment.models import System
from ..observables.models import InvestigationObservable, Observable
from ..reports.assemble import sort_events
from ..reports.gate import ComputedGap
from ..reports.models import GapSource
from . import templates
from .constants import VALUE_FIELD_KINDS, FieldKind, Requirement
from .models import TTPReport, TTPReportEvent, TTPReportEvidence, TTPReportObservable, TTPReportSystem

# The core items every report needs, whatever its template: code -> (what to do, the field it
# points at). The tactic is asked for only when the technique belongs to several.
CORE_ITEMS: Final = {
    "core_technique": ("Pick the ATT&CK technique or sub-technique.", "attack_id"),
    "core_tactic": ("Pick the tactic: this technique belongs to more than one.", "tactic"),
    "core_actor": ("Pick a threat actor (Unknown actor is fine).", "threat_actor_id"),
    "core_first_seen": ("Set when the behavior was first seen.", "first_seen"),
    "core_behavior": ("Describe the behavior in a sentence or two.", "behavior"),
    "core_confidence": ("Set your confidence in this report.", "confidence"),
}
CORE_GAP_PREFIX: Final = "core_"
# Required core items in the completeness score: technique, actor, first seen, behavior, confidence.
CORE_REQUIRED_COUNT: Final = 5
BEHAVIOR_MIN_CHARS: Final = 10
CANDIDATES_PER_FIELD: Final = 12
# Template attributes that guide autofill and are not shown on the form.
_FORM_HIDDEN_KEYS: Final = frozenset({"context"})


class SystemLink(TypedDict):
    """A system the report names, in one of its roles."""

    system_id: str
    label: str
    band: str
    kind: str
    role: str


class Links(TypedDict):
    """What a report is linked to, loaded once and shared by the form, gaps, and serializers."""

    systems: list[SystemLink]
    observables: list[tuple[str, Observable]]  # (template field key, observable); "" is general support
    evidence: list[Evidence]
    events: list[Event]


class Completeness(TypedDict):
    """How much of the template is filled: required items (core and template) and recommended ones."""

    required_met: int
    required_total: int
    recommended_met: int
    recommended_total: int
    percent: int


# ---- links --------------------------------------------------------------------------------


def links(db: Session, t: TTPReport) -> Links:
    """Load everything the report links to (see `links_for`)."""
    return links_for(db, [t])[t.id]


def links_for(db: Session, reports: Sequence[TTPReport]) -> dict[str, Links]:
    """Load everything the reports link to, by report id, in a fixed number of queries however many
    reports there are: their systems (canonical, once per role), observables with the template
    field each fills, evidence in upload order, and events in time order."""
    ids = [t.id for t in reports]
    out: dict[str, Links] = {i: {"systems": [], "observables": [], "evidence": [], "events": []} for i in ids}
    if not ids:
        return out
    for r, o in db.execute(
        select(TTPReportObservable, Observable)
        .join(Observable, Observable.id == TTPReportObservable.observable_id)
        .where(TTPReportObservable.ttp_report_id.in_(ids))
        .order_by(TTPReportObservable.field_key, Observable.type, Observable.value, Observable.id)
    ).tuples():
        out[r.ttp_report_id]["observables"].append((r.field_key, o))
    for tid, systems in _linked_systems(db, reports).items():
        out[tid]["systems"] = systems
    for tid, evidence in _linked_evidence(db, ids).items():
        out[tid]["evidence"] = evidence
    for tid, events in _linked_events(db, ids).items():
        out[tid]["events"] = events
    return out


def _linked_systems(db: Session, reports: Sequence[TTPReport]) -> dict[str, list[SystemLink]]:
    cmap: dict[str, str] = {}
    for ws_id in {t.workspace_id for t in reports}:
        cmap.update(sys_service.canonical_map(db, ws_id))
    rows = db.scalars(
        select(TTPReportSystem)
        .where(TTPReportSystem.ttp_report_id.in_([t.id for t in reports]))
        .order_by(TTPReportSystem.ttp_report_id, TTPReportSystem.role, TTPReportSystem.system_id)
    ).all()
    ids = {cmap.get(r.system_id, r.system_id) for r in rows}
    systems = {s.id: s for s in db.scalars(select(System).where(System.id.in_(ids))).all()} if ids else {}
    seen: set[tuple[str, str, str]] = set()
    out: dict[str, list[SystemLink]] = {}
    for r in rows:
        c = cmap.get(r.system_id, r.system_id)
        if (r.ttp_report_id, c, r.role) in seen or c not in systems:
            continue
        seen.add((r.ttp_report_id, c, r.role))
        s = systems[c]
        out.setdefault(r.ttp_report_id, []).append(
            {"system_id": s.id, "label": s.label, "band": s.band, "kind": s.kind, "role": r.role}
        )
    return out


def _linked_evidence(db: Session, ttp_ids: Sequence[str]) -> dict[str, list[Evidence]]:
    links_ = (
        db.execute(
            select(TTPReportEvidence.ttp_report_id, TTPReportEvidence.evidence_id).where(
                TTPReportEvidence.ttp_report_id.in_(ttp_ids)
            )
        )
        .tuples()
        .all()
    )
    if not links_:
        return {}
    evidence = db.scalars(
        select(Evidence).where(Evidence.id.in_({e for _, e in links_})).order_by(Evidence.created_at, Evidence.id)
    ).all()
    wanted: dict[str, set[str]] = defaultdict(set)
    for tid, eid in links_:
        wanted[eid].add(tid)
    out: dict[str, list[Evidence]] = defaultdict(list)
    for e in evidence:
        for tid in wanted[e.id]:
            out[tid].append(e)
    return out


def _linked_events(db: Session, ttp_ids: Sequence[str]) -> dict[str, list[Event]]:
    links_ = (
        db.execute(
            select(TTPReportEvent.ttp_report_id, TTPReportEvent.event_id).where(
                TTPReportEvent.ttp_report_id.in_(ttp_ids)
            )
        )
        .tuples()
        .all()
    )
    if not links_:
        return {}
    events = {e.id: e for e in db.scalars(select(Event).where(Event.id.in_({e for _, e in links_}))).all()}
    by_report: dict[str, list[Event]] = defaultdict(list)
    for tid, eid in links_:
        if eid in events:
            by_report[tid].append(events[eid])
    return {tid: list(sort_events(evs)) for tid, evs in by_report.items()}


def relevant_investigations(db: Session, t: TTPReport, lk: Links | None = None) -> list[Investigation]:
    """The origin plus every board that owns a linked event or evidence item."""
    lk = lk or links(db, t)
    ids = (
        [t.investigation_id] + [e.investigation_id for e in lk["events"]] + [e.investigation_id for e in lk["evidence"]]
    )
    ids = list(dict.fromkeys(ids))
    rows = {i.id: i for i in db.scalars(select(Investigation).where(Investigation.id.in_(ids))).all()}
    return [rows[i] for i in ids if i in rows]


# ---- the form -----------------------------------------------------------------------------


def _live_evidence(lk: Links) -> list[Evidence]:
    return [e for e in lk["evidence"] if not e.tombstoned_at]


def _observable_values(f: templates.TemplateField, lk: Links) -> Sequence[object]:
    return [o for k, o in lk["observables"] if k == f["key"]]


def _system_values(f: templates.TemplateField, lk: Links) -> Sequence[object]:
    return [s for s in lk["systems"] if s["role"] == f.get("role")]


def _evidence_values(f: templates.TemplateField, lk: Links) -> Sequence[object]:
    types = set(f.get("types") or [])
    return [e for e in _live_evidence(lk) if not types or e.evidence_type in types]


def _event_values(_f: templates.TemplateField, lk: Links) -> Sequence[object]:
    return lk["events"]


def _support_values(_f: templates.TemplateField, lk: Links) -> Sequence[object]:
    return lk["events"] + _live_evidence(lk)


# What fills each kind of linked field; the value kinds (text, choice, number) are typed in.
_LINKED_VALUES: Final[Mapping[str, Callable[[templates.TemplateField, Links], Sequence[object]]]] = {
    FieldKind.OBSERVABLE: _observable_values,
    FieldKind.SYSTEM: _system_values,
    FieldKind.EVIDENCE: _evidence_values,
    FieldKind.EVENT: _event_values,
    FieldKind.SUPPORT: _support_values,
}


def _field_values(f: templates.TemplateField, lk: Links, values: Mapping[str, Any]) -> Sequence[object]:
    """What fills a template field: observables, systems, evidence, events, or a scalar value."""
    linked = _LINKED_VALUES.get(f.get("kind") or "")
    if linked is not None:
        return linked(f, lk)
    v = values.get(f["key"])
    return [] if v in (None, "", []) else [v]


def _observable_chip(o: Observable) -> dict[str, Any]:
    return {"observable_id": o.id, "type": o.type, "subtype": o.subtype, "value": o.value, "ioc": o.ioc}


def _form_entry(f: templates.TemplateField, vals: Sequence[object]) -> dict[str, Any]:
    entry = {k: v for k, v in f.items() if k not in _FORM_HIDDEN_KEYS}
    entry["satisfied"] = len(vals) >= int(f.get("min") or 1)
    entry["count"] = len(vals)
    kind = f.get("kind")
    if kind == FieldKind.OBSERVABLE:
        # always observables, for an observable field
        entry["values"] = [_observable_chip(o) for o in vals if isinstance(o, Observable)]
    elif kind == FieldKind.SYSTEM or kind in VALUE_FIELD_KINDS:
        entry["values"] = vals
    return entry


def form(
    db: Session, t: TTPReport, lk: Links | None = None, template: Sequence[templates.TemplateField] | None = None
) -> list[dict[str, Any]]:
    """The resolved template's fields with their fill state (`satisfied`, `count`, `values`). A list
    passes the links and the resolved template it loaded for many reports at once."""
    lk = lk or links(db, t)
    values = t.template_values or {}
    fields = template if template is not None else templates.resolve(db, t.org_id, t.attack_id)
    return [_form_entry(f, _field_values(f, lk, values)) for f in fields]


# ---- gaps and completeness ----------------------------------------------------------------


def _open_technique_item(db: Session, t: TTPReport) -> str | None:
    if not t.attack_id:
        return "core_technique"
    if len(templates.technique_tactics(db, t.attack_id)) > 1 and not t.tactic:
        return "core_tactic"
    return None


def _open_core_items(db: Session, t: TTPReport) -> list[str]:
    technique = _open_technique_item(db, t)
    items = [technique] if technique else []
    if not t.threat_actor_id:
        items.append("core_actor")
    if not t.first_seen:
        items.append("core_first_seen")
    if len((t.behavior or "").strip()) < BEHAVIOR_MIN_CHARS:
        items.append("core_behavior")
    if not t.confidence:
        items.append("core_confidence")
    return items


def _core_gap(code: str) -> ComputedGap:
    text, target = CORE_ITEMS[code]
    return {
        "code": code,
        "text": text,
        "blocking": True,
        "source": GapSource.TEMPLATE,
        "target_type": "field",
        "target_id": target,
    }


def _is_required(f: Mapping[str, Any]) -> bool:
    return bool(f.get("requirement") == Requirement.REQUIRED)


def _field_gap(t: TTPReport, f: Mapping[str, Any]) -> ComputedGap:
    req = _is_required(f)
    need = " is required" if req else " is recommended"
    technique = f" for {t.attack_id}" if t.attack_id else ""
    return {
        "code": f"field:{f['key']}",
        "text": f"{f['label']}{need}{technique}.",
        "blocking": req,
        "source": GapSource.TEMPLATE if req else GapSource.RUBRIC,
        "target_type": "field",
        "target_id": f["key"],
    }


def _group_gap(group: str, members: Sequence[Mapping[str, Any]]) -> ComputedGap:
    req = any(_is_required(m) for m in members)
    names = " or ".join(m["label"] for m in members)
    return {
        "code": f"group:{group}",
        "text": f"Fill one of: {names}.",
        "blocking": req,
        "source": GapSource.TEMPLATE if req else GapSource.RUBRIC,
        "target_type": "field",
        "target_id": members[0]["key"],
    }


def compute_gaps(db: Session, t: TTPReport, fields: Sequence[Mapping[str, Any]]) -> list[ComputedGap]:
    """What keeps the report from submission: the open core items, then each empty template field,
    then each field group with no member filled. Required items block; recommended ones do not."""
    gaps = [_core_gap(code) for code in _open_core_items(db, t)]
    groups: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for f in fields:
        if f.get("required_group"):
            groups[f["required_group"]].append(f)
        elif not f["satisfied"]:
            gaps.append(_field_gap(t, f))
    gaps += [_group_gap(g, members) for g, members in groups.items() if not any(m["satisfied"] for m in members)]
    return gaps


def _core_items_met(gaps: Sequence[ComputedGap]) -> int:
    missing = len([g for g in gaps if g["code"].startswith(CORE_GAP_PREFIX)])
    return CORE_REQUIRED_COUNT - min(CORE_REQUIRED_COUNT, missing)


def _required_items(fields: Sequence[Mapping[str, Any]]) -> tuple[int, int]:
    """(met, total) over the required template items: each required field outside a group, and
    each group with a required member once. A group is met when any member is filled, required
    or not, as `compute_gaps` reads it, so a report with no blocking gap is complete."""
    groups: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    met = total = 0
    for f in fields:
        group = f.get("required_group")
        if group:
            groups[group].append(f)
        elif _is_required(f):
            total += 1
            met += bool(f["satisfied"])
    required = [members for members in groups.values() if any(_is_required(m) for m in members)]
    return met + sum(any(m["satisfied"] for m in members) for members in required), total + len(required)


def completeness(fields: Sequence[Mapping[str, Any]], gaps: Sequence[ComputedGap]) -> Completeness:
    """Score the form: required items met (core items, solo fields, and groups with a member
    filled) against their total, recommended fields filled, and the required percentage."""
    rec = [f for f in fields if not _is_required(f)]
    met, total = _required_items(fields)
    req_met = _core_items_met(gaps) + met
    req_total = CORE_REQUIRED_COUNT + total
    return {
        "required_met": req_met,
        "required_total": req_total,
        "recommended_met": len([f for f in rec if f["satisfied"]]),
        "recommended_total": len(rec),
        "percent": round(100 * req_met / max(1, req_total)),
    }


def candidates(
    db: Session, t: TTPReport, fields: Sequence[Mapping[str, Any]], lk: Links
) -> dict[str, list[dict[str, Any]]]:
    """For each empty observable field, the investigation's confirmed observables that fit and
    are not already filed under another field (the sender is not offered as a recipient)."""
    filed = {o.id for key, o in lk["observables"] if key}
    confirmed = db.scalars(
        select(Observable)
        .join(InvestigationObservable, InvestigationObservable.observable_id == Observable.id)
        .where(InvestigationObservable.investigation_id == t.investigation_id)
        .order_by(Observable.type, Observable.value, Observable.id)
    ).all()
    out: dict[str, list[dict[str, Any]]] = {}
    for f in fields:
        if f.get("kind") != FieldKind.OBSERVABLE or (f["satisfied"] and not f.get("multiple")):
            continue
        fits = _fitting(f, confirmed, filed)
        if fits:
            out[f["key"]] = fits[:CANDIDATES_PER_FIELD]
    return out


def _fitting(f: Mapping[str, Any], confirmed: Sequence[Observable], filed: set[str]) -> list[dict[str, Any]]:
    types = set(f.get("types") or [])
    subtypes = set(f.get("subtypes") or [])
    return [
        _observable_chip(o)
        for o in confirmed
        if o.type in types and (not subtypes or o.subtype in subtypes) and o.id not in filed
    ]
