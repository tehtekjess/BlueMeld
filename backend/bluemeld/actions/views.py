"""Action requests, assistance requests and catalog entries as the API returns them.

A list loads the people, catalog entries, investigations and workspace names it needs once
(`Lookups`), so serializing each row adds no queries.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import NotRequired, TypedDict

from ..boards.models import Evidence, EvidenceKind, Investigation
from ..core.models import Workspace
from ..environment.models import System
from ..environment.systems import identifiers
from ..serialize import EvidenceOut, iso, names_for, ser_evidence
from .models import ActionRequest, ActionType, AssistanceRequest

EVIDENCE_TEXT_PREVIEW_CHARS: Final = 4000
SYSTEM_IDENTIFIERS_SHOWN: Final = 6
ALL_STATUSES: Final = "all"  # a queue's `status` filter that lists every state


class ActionTypeOut(TypedDict):
    """A catalog entry."""

    id: str
    key: str
    label: str
    platform: str
    executor_group: str
    target_kind: str
    enabled: bool
    needs_customer_approval: bool
    contains_target: bool  # carrying it out cuts its target off the network


class InvestigationSummary(TypedDict):
    """The investigation a request was raised from."""

    id: str
    number: int
    title: str
    workspace_id: str


class TargetSystemRef(TypedDict):
    """The system a request targets, with its first few identifiers."""

    id: str
    label: str
    band: str
    role: str
    identifiers: list[str]


class EvidenceWithTextOut(EvidenceOut):
    """Evidence metadata with the first 4,000 characters of a text item."""

    text: str | None


class ActionRequestOut(TypedDict):
    """An action request with its catalog entry, target system, decisions and history."""

    id: str
    investigation: InvestigationSummary | None
    workspace_name: str | None
    action_type: ActionTypeOut | None
    target: str
    target_system: TargetSystemRef | None
    target_observable_id: str | None
    ttp_report_id: str | None
    scope: str
    approved_scope: str | None
    justification: str
    evidence_ids: list[str]
    urgency: str
    status: str
    executor_group: str
    remediation_id: str | None
    raised_by: str | None
    raised_by_name: str | None
    raised_at: str
    endorsed_by_name: str | None
    endorsed_at: str | None
    intel_note: str | None
    decided_by_name: str | None
    decided_at: str | None
    decision_note: str | None
    executed_by_name: str | None
    executed_at: str | None
    outcome: str | None
    containment_event_id: str | None
    history: list[dict[str, Any]]  # [{at, by, by_name, by_kind, action, note}] as stored
    authority: dict[str, Any] | None  # whose authority the approval rests on (`authority.Authority`)
    updated_at: str
    evidence: NotRequired[list[EvidenceWithTextOut]]


class AssistanceRequestOut(TypedDict):
    """A Gold assistance request."""

    id: str
    investigation: InvestigationSummary | None
    workspace_name: str | None
    card_id: str | None
    platform: str
    question: str
    status: str
    requested_by_name: str | None
    resolved_by_name: str | None
    created_at: str
    resolved_at: str | None


@dataclass(frozen=True)
class Lookups:
    """Rows a list loads once: display names by user id, catalog entries and investigations by
    id, workspace names by id, target systems by the id a request names, and evidence by id. A
    missing catalog entry or investigation is read on its own."""

    names: Mapping[str, str]
    types: Mapping[str, ActionType] = field(default_factory=dict)
    invs: Mapping[str, Investigation] = field(default_factory=dict)
    ws: Mapping[str, str] = field(default_factory=dict)
    systems: Mapping[str, TargetSystemRef] = field(default_factory=dict)
    evidence: Mapping[str, Evidence] = field(default_factory=dict)


def ser_action_type(a: ActionType) -> ActionTypeOut:
    """A catalog entry for the API."""
    return {
        "id": a.id,
        "key": a.key,
        "label": a.label,
        "platform": a.platform,
        "executor_group": a.executor_group,
        "target_kind": a.target_kind,
        "enabled": a.enabled,
        "needs_customer_approval": a.needs_customer_approval,
        "contains_target": a.contains_target,
    }


def _summary(inv: Investigation | None) -> InvestigationSummary | None:
    if inv is None:
        return None
    return {"id": inv.id, "number": inv.number, "title": inv.title, "workspace_id": inv.workspace_id}


def _name(names: Mapping[str, str], user_id: str | None) -> str | None:
    return names.get(user_id or "")


def _people(ar: ActionRequest) -> tuple[str | None, ...]:
    """Everyone a request names: who raised, endorsed, decided and executed it."""
    return ar.raised_by, ar.endorsed_by, ar.decided_by, ar.executed_by


def ser_ar(
    db: Session, ar: ActionRequest, *, include_evidence: bool = False, lookups: Lookups | None = None
) -> ActionRequestOut:
    """An action request for the API; `include_evidence` adds its evidence, with text previews."""
    lk = lookups or _lookups(db, [ar], include_evidence=include_evidence)
    at = lk.types.get(ar.action_type_id) or db.get(ActionType, ar.action_type_id)
    d: ActionRequestOut = {
        "id": ar.id,
        "investigation": _summary(lk.invs.get(ar.investigation_id) or db.get(Investigation, ar.investigation_id)),
        "workspace_name": lk.ws.get(ar.workspace_id),
        "action_type": ser_action_type(at) if at else None,
        "target": ar.target,
        "target_system": lk.systems.get(ar.target_system_id or ""),
        "target_observable_id": ar.target_observable_id,
        "ttp_report_id": ar.ttp_report_id,
        "scope": ar.scope,
        "approved_scope": ar.approved_scope,
        "justification": ar.justification,
        "evidence_ids": ar.evidence_ids or [],
        "urgency": ar.urgency,
        "status": ar.status,
        "executor_group": ar.executor_group,
        "remediation_id": ar.remediation_id,
        "raised_by": ar.raised_by,
        "raised_by_name": _name(lk.names, ar.raised_by),
        "raised_at": iso(ar.raised_at),
        "endorsed_by_name": _name(lk.names, ar.endorsed_by),
        "endorsed_at": iso(ar.endorsed_at),
        "intel_note": ar.intel_note,
        "decided_by_name": _name(lk.names, ar.decided_by),
        "decided_at": iso(ar.decided_at),
        "decision_note": ar.decision_note,
        "executed_by_name": _name(lk.names, ar.executed_by),
        "executed_at": iso(ar.executed_at),
        "outcome": ar.outcome,
        "containment_event_id": ar.containment_event_id,
        "history": ar.history or [],
        "authority": ar.authority,
        "updated_at": iso(ar.updated_at),
    }
    if include_evidence:
        d["evidence"] = _cited_evidence(ar, lk.evidence)
    return d


def _cited_ids(rows: Iterable[ActionRequest]) -> list[str]:
    """The evidence the requests cite, each once, in the order they cite it."""
    return list(dict.fromkeys(i for a in rows for i in a.evidence_ids or []))


def _cited_evidence(ar: ActionRequest, evidence: Mapping[str, Evidence]) -> list[EvidenceWithTextOut]:
    """The request's evidence, in the order it cites it (an item no longer there left out)."""
    return [_evidence_out(evidence[i]) for i in _cited_ids([ar]) if i in evidence]


def evidence_by_id(db: Session, ids: Iterable[str]) -> dict[str, Evidence]:
    """The evidence items with these ids, by id; no query when there are none."""
    wanted = set(ids)
    if not wanted:
        return {}
    return {e.id: e for e in db.scalars(select(Evidence).where(Evidence.id.in_(wanted))).all()}


def _evidence_out(e: Evidence) -> EvidenceWithTextOut:
    return {**ser_evidence(e), "text": _text_preview(e)}


def _text_preview(e: Evidence) -> str | None:
    if e.kind != EvidenceKind.TEXT or e.tombstoned_at:
        return None
    return (e.raw_text or "")[:EVIDENCE_TEXT_PREVIEW_CHARS]


def _systems_with_survivors(db: Session, ids: Iterable[str]) -> dict[str, System]:
    """The systems with these ids and every system they were merged into, by id (a query per hop
    of the longest merge chain, not per system)."""
    loaded: dict[str, System] = {}
    frontier = set(ids)
    while frontier:
        rows = db.scalars(select(System).where(System.id.in_(frontier))).all()
        loaded.update({s.id: s for s in rows})
        frontier = {s.merged_into_id for s in rows if s.merged_into_id} - loaded.keys()
    return loaded


def _survivor(systems: Mapping[str, System], sys_id: str) -> System | None:
    """The system `sys_id` is after merges (following the chain through `systems`)."""
    s = systems.get(sys_id)
    seen: set[str] = set()
    while s is not None and s.merged_into_id and s.id not in seen and s.merged_into_id in systems:
        seen.add(s.id)
        s = systems[s.merged_into_id]
    return s


def system_refs(db: Session, sys_ids: Iterable[str | None]) -> dict[str, TargetSystemRef]:
    """The target system of each id (its survivor after merges), with its first few identifiers."""
    wanted = {i for i in sys_ids if i}
    if not wanted:
        return {}
    systems = _systems_with_survivors(db, wanted)
    survivors = {i: s for i in wanted if (s := _survivor(systems, i)) is not None}
    idents = identifiers(db, list({s.id for s in survivors.values()}))
    return {
        i: {
            "id": s.id,
            "label": s.label,
            "band": s.band,
            "role": s.role,
            "identifiers": [o.value for o in idents.get(s.id, [])][:SYSTEM_IDENTIFIERS_SHOWN],
        }
        for i, s in survivors.items()
    }


def investigations_by_id(db: Session, ids: Iterable[str]) -> dict[str, Investigation]:
    """The investigations with these ids, by id; no query when there are none."""
    wanted = set(ids)
    if not wanted:
        return {}
    return {i.id: i for i in db.scalars(select(Investigation).where(Investigation.id.in_(wanted))).all()}


def workspace_names(db: Session, org_id: str) -> dict[str, str]:
    """The organization's workspace names, by id."""
    return {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == org_id)).all()}


def ser_requests(
    db: Session, rows: Sequence[ActionRequest], org_id: str, *, include_evidence: bool = False
) -> list[ActionRequestOut]:
    """A list of action requests, loading what they share once."""
    lookups = _lookups(db, rows, include_evidence=include_evidence, org_id=org_id)
    return [ser_ar(db, a, include_evidence=include_evidence, lookups=lookups) for a in rows]


def _lookups(
    db: Session, rows: Sequence[ActionRequest], *, include_evidence: bool, org_id: str | None = None
) -> Lookups:
    """What the requests name, each kind in one query; `org_id` adds the organization's catalog
    and workspace names (a single request reads its own catalog entry instead)."""
    return Lookups(
        names=names_for(db, [u for a in rows for u in _people(a)]),
        types={t.id: t for t in db.scalars(select(ActionType).where(ActionType.org_id == org_id))} if org_id else {},
        invs=investigations_by_id(db, (a.investigation_id for a in rows)),
        ws=workspace_names(db, org_id) if org_id else {},
        systems=system_refs(db, (a.target_system_id for a in rows)),
        evidence=evidence_by_id(db, _cited_ids(rows) if include_evidence else []),
    )


def ser_asr(a: AssistanceRequest, lookups: Lookups) -> AssistanceRequestOut:
    """An assistance request for the API; `lookups` supplies names, its investigation and workspace."""
    return {
        "id": a.id,
        "investigation": _summary(lookups.invs.get(a.investigation_id)),
        "workspace_name": lookups.ws.get(a.workspace_id),
        "card_id": a.card_id,
        "platform": a.platform,
        "question": a.question,
        "status": a.status,
        "requested_by_name": _name(lookups.names, a.requested_by),
        "resolved_by_name": _name(lookups.names, a.resolved_by),
        "created_at": iso(a.created_at),
        "resolved_at": iso(a.resolved_at),
    }
