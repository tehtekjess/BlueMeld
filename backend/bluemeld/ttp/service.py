"""TTP report authoring: create from selected events and cards with autofill, edits
within ownership zones, and comments with Management suggestions. Links to systems, observables,
evidence, and events are in `links.py`; autofill is in `autofill.py`; technique hints are in
`hints.py`.

Ownership zones:
  team   technique, tactic, behavior, time range, confidence, systems, observables, evidence,
         events, template values, proposed attribution: while draft or returned, on an open
         board.
  intel  final attribution, intel_assessment, TLP: from claim until forward.
  shared management_text: the team drafts; the Intel lead finalizes during review.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any, Final, Unpack

from fastapi import HTTPException
from sqlalchemy.orm import Session
from typing_extensions import Required, TypedDict

from ..boards.models import Card, Investigation, InvestigationStatus, Precision, Technique
from ..boards.service import parse_time, post_card, touch
from ..core.audit import audit
from ..core.counters import take_number
from ..core.locks import lock_and_reload
from ..core.models import TLP_LEVELS, UNKNOWN_TLP_MESSAGE, Cell, Organization, Workspace
from ..core.principal import Principal
from ..db import utcnow
from ..integrations.outbox import emit
from ..observables import service as obs_service
from ..serialize import iso
from . import actors, autofill, templates
from .constants import (
    TEMPLATE_VALUE_MAX_CHARS,
    TEXT_MAX_CHARS,
    TITLE_MAX_CHARS,
    VALUE_FIELD_KINDS,
    FieldKind,
    ReportField,
    SuggestionAction,
    SuggestionStatus,
    SuggestionType,
)
from .editing import UNDER_REVIEW_MESSAGE, require_open_board, touch_ttp
from .links import add_observable, remove_observable
from .models import ATTRIBUTION, CONFIDENCE, EDITABLE, UNDER_REVIEW, Curation, ThreatActor, TTPReport, TTPStatus

ATTRIBUTION_FIELDS: Final = frozenset(
    {ReportField.THREAT_ACTOR_ID, ReportField.ATTRIBUTION_CONFIDENCE, ReportField.ATTRIBUTION_RATIONALE}
)
TEAM_FIELDS: Final = ATTRIBUTION_FIELDS | {
    ReportField.ATTACK_ID,
    ReportField.TACTIC,
    ReportField.TITLE,
    ReportField.BEHAVIOR,
    ReportField.FIRST_SEEN,
    ReportField.LAST_SEEN,
    ReportField.PRECISION,
    ReportField.CONFIDENCE,
    ReportField.TEMPLATE_VALUES,
    ReportField.MANAGEMENT_TEXT,
}
INTEL_FIELDS: Final = ATTRIBUTION_FIELDS | {ReportField.INTEL_ASSESSMENT, ReportField.TLP}
# The Intel lead also finalizes the text for Management during review.
INTEL_LEAD_FIELDS: Final = INTEL_FIELDS | {ReportField.MANAGEMENT_TEXT}
# Free-text fields and how much of each is kept.
TEXT_LIMITS: Final = {
    ReportField.TITLE: TITLE_MAX_CHARS,
    ReportField.BEHAVIOR: TEXT_MAX_CHARS,
    ReportField.MANAGEMENT_TEXT: TEXT_MAX_CHARS,
    ReportField.ATTRIBUTION_RATIONALE: TEXT_MAX_CHARS,
    ReportField.INTEL_ASSESSMENT: TEXT_MAX_CHARS,
}
TIME_FIELDS: Final = (ReportField.FIRST_SEEN, ReportField.LAST_SEEN)
PRECISIONS: Final = tuple(Precision)
# A board reports only while it is open.
_CLOSED_BOARD: Final = frozenset({InvestigationStatus.MERGED, InvestigationStatus.CLOSED})
# Management holds a version with the report's current actor.
_WITH_MANAGEMENT: Final = frozenset({TTPStatus.WITH_MANAGEMENT, TTPStatus.ACCEPTED})
# The Intel cell's edit of its zone on a report that is not under review: a wrong state (409).
NOT_UNDER_REVIEW_MESSAGE: Final = "The Intel cell edits a report only while it is under review"
CONFIDENCE_MESSAGE: Final = "The confidence must be low, medium or high"


def require_catalog_actor(a: ThreatActor) -> None:
    """The Intel cell attributes only to catalog actors (or the default actor). A team's proposal
    is curated first; the Intel zone's Final actor and Re-attribute refuse it the same way."""
    if a.curation != Curation.CURATED and not a.is_default:
        raise HTTPException(409, f"{a.name} is a team proposal: curate it before moving reports to it")


def _technique(db: Session, attack_id: str | None) -> Technique | None:
    if not attack_id:
        return None
    tech = db.get(Technique, attack_id.strip().upper())
    if not tech:
        raise HTTPException(422, f"{attack_id} is not an ATT&CK technique BlueMeld knows")
    return tech


# ---- create with autofill -----------------------------------------------------------------


def next_ttp_number(db: Session, ws: Workspace) -> int:
    """Take the workspace's next report number (atomically: two reports drafted at once get their own)."""
    return take_number(db, ws, Workspace.next_ttp_number)


def _technique_fields(tech: Technique | None, data: Mapping[str, Any]) -> dict[str, Any]:
    """A new report's technique, and its tactic: the technique's only one, else the one given (422
    for a tactic the technique is not in, as an edit refuses it)."""
    tactic = data.get("tactic") or None
    if tech is None:
        return {"attack_id": None, "tactic": tactic}
    tactics = tech.tactics or []
    if tactic and tactic not in tactics:
        raise HTTPException(422, f"{tech.attack_id} is not in tactic {tactic}")
    return {"attack_id": tech.attack_id, "tactic": tactics[0] if len(tactics) == 1 else tactic}


def _given_fields(data: Mapping[str, Any]) -> dict[str, Any]:
    """What the team wrote on the Report as TTP form: title, behavior, and a confidence, kept to an
    edit's limits (422 for a confidence that is not low, medium or high)."""
    if data.get("confidence") not in (*CONFIDENCE, None):
        raise HTTPException(422, CONFIDENCE_MESSAGE)
    return {
        "title": (data.get("title") or "").strip()[:TITLE_MAX_CHARS],
        "behavior": (data.get("behavior") or "").strip()[:TEXT_MAX_CHARS],
        "confidence": data.get("confidence"),
    }


def _new_report(
    db: Session, p: Principal, inv: Investigation, *, tech: Technique | None, data: Mapping[str, Any]
) -> TTPReport:
    default_actor = actors.ensure_default_actor(db, inv.org_id)
    t = TTPReport(
        org_id=inv.org_id,
        workspace_id=inv.workspace_id,
        investigation_id=inv.id,
        number=next_ttp_number(db, db.get_one(Workspace, inv.workspace_id)),
        threat_actor_id=data.get("threat_actor_id") or default_actor.id,
        created_by=p.id if p.is_user else None,
        **_technique_fields(tech, data),
        **_given_fields(data),
    )
    db.add(t)
    db.flush()
    return t


def _announce_created(db: Session, p: Principal, inv: Investigation, t: TTPReport) -> None:
    ref = {
        "id": t.id,
        "number": t.number,
        "attack_id": t.attack_id,
        "workspace_id": t.workspace_id,
        "investigation_id": t.investigation_id,
    }
    emit(db, t.org_id, "ttp_report.created", {"ttp_report": ref}, workspace_id=t.workspace_id)
    audit(
        db,
        p,
        "ttp_report.created",
        target_type="ttp_report",
        target_id=t.id,
        investigation_id=inv.id,
        attack_id=t.attack_id,
    )


def create(db: Session, p: Principal, inv: Investigation, data: Mapping[str, Any]) -> TTPReport:
    """Report as TTP: from selected events and cards, autofilling the time range, systems,
    evidence, and the template fields that can be told apart.

    Raises:
        HTTPException: 409 when the board is merged or closed; 422 for an unknown technique,
            event, or card; 404 for an actor the caller cannot see.
    """
    if inv.status in _CLOSED_BOARD:
        raise HTTPException(409, "Open the investigation to report from it")
    tech = _technique(db, data.get("attack_id"))
    events = autofill.selected_events(db, inv, data.get("event_ids") or [])
    cards = autofill.selected_cards(db, inv, data.get("card_ids") or [])
    t = _new_report(db, p, inv, tech=tech, data=data)
    if data.get("threat_actor_id"):
        actors.get_actor(db, p, data["threat_actor_id"])
    autofill.cite_events(db, t, events)
    autofill.link_evidence(db, t, events, cards)
    autofill.file_observables(db, t, events, cards)
    if not t.behavior:
        t.behavior = autofill.default_behavior(db, events)
    if not t.title and tech:
        t.title = autofill.default_title(db, t, tech)
    db.flush()
    _announce_created(db, p, inv, t)
    touch_ttp(db, t)
    return t


# ---- edits --------------------------------------------------------------------------------


def _team_edits(p: Principal, t: TTPReport) -> bool:
    return p.in_workspace(t.workspace_id) and t.status in EDITABLE


def _intel_edits(p: Principal, t: TTPReport) -> bool:
    return p.is_intel and t.status in UNDER_REVIEW and t.status != TTPStatus.WITH_MANAGEMENT


def _lead_finalizes(p: Principal, t: TTPReport) -> bool:
    return p.is_intel_lead and t.status in UNDER_REVIEW


def _refuse_moving_from_management(db: Session, t: TTPReport) -> None:
    """Management has a version with the current actor: only Re-attribute moves the report,
    through a new version for Management to decide on."""
    mgmt = db.get_one(Organization, t.org_id).labels()["management"]
    raise HTTPException(
        409,
        f"{mgmt} has this report: use Re-attribute to move it to another actor "
        f"(a new version goes to {mgmt} for a decision)",
    )


def _allowed_fields(p: Principal, t: TTPReport, *, intel_edit: bool, lead_final: bool) -> frozenset[str]:
    """The fields the Intel cell may edit during review, or the refusal for everyone else."""
    if intel_edit or lead_final:
        return INTEL_LEAD_FIELDS if lead_final else INTEL_FIELDS
    if p.in_workspace(t.workspace_id):
        raise HTTPException(409, UNDER_REVIEW_MESSAGE)
    if p.is_intel and t.status not in UNDER_REVIEW:
        raise HTTPException(409, NOT_UNDER_REVIEW_MESSAGE)
    raise HTTPException(403, "You are not allowed to do this")


def _authorize_edit(db: Session, p: Principal, t: TTPReport, keys: set[str]) -> bool:
    """Check the caller may edit these fields at this stage. True when the edit is in the Intel
    cell's zone (which attributes only to catalog actors), False when it is the team's."""
    team_edit, intel_edit, lead_final = _team_edits(p, t), _intel_edits(p, t), _lead_finalizes(p, t)
    if team_edit:
        require_open_board(db, t)
    if p.is_intel and not team_edit and t.status in _WITH_MANAGEMENT and keys & ATTRIBUTION_FIELDS:
        _refuse_moving_from_management(db, t)
    allowed = TEAM_FIELDS if team_edit else _allowed_fields(p, t, intel_edit=intel_edit, lead_final=lead_final)
    bad = keys - allowed
    if bad:
        raise HTTPException(403, f"You can't edit these fields at this stage: {', '.join(sorted(bad))}")
    return (intel_edit or lead_final) and not team_edit


def update(db: Session, p: Principal, t: TTPReport, data: Mapping[str, Any]) -> TTPReport:
    """Edit a report within the caller's ownership zone (see the module docstring).

    Raises:
        HTTPException: 403 for a field outside the caller's zone, 409 when the stage allows no
            edit by the caller (or Management has the report and the edit would move its actor,
            or it is the team's edit and the board is closed or merged), 422 for a bad value,
            and 404 for an actor the caller cannot see.
    """
    if not data:
        return t
    # Two edits at the same instant happen one after the other, each on the report as the other
    # left it: the template values are one JSON column, read here and written back whole.
    lock_and_reload(db, t)
    by_intel = _authorize_edit(db, p, t, set(data))
    _set_attack_id(db, t, data)
    _set_tactic(db, t, data)
    _set_texts(t, data)
    _set_time_and_confidence(t, data)
    _set_attribution(db, p, t, data, by_intel=by_intel)
    _set_tlp(t, data)
    if isinstance(data.get(ReportField.TEMPLATE_VALUES), dict):
        t.template_values = _template_values(db, t, data[ReportField.TEMPLATE_VALUES])
    touch_ttp(db, t)
    return t


def _kept_tactic(tech: Technique, tactic: str | None) -> str | None:
    """A new technique's tactic: its only one, or the current one if the technique has it."""
    tactics = tech.tactics or []
    if len(tactics) == 1:
        return tactics[0]
    return tactic if tactic in tactics else None


def _set_attack_id(db: Session, t: TTPReport, data: Mapping[str, Any]) -> None:
    if ReportField.ATTACK_ID not in data:
        return
    tech = _technique(db, data[ReportField.ATTACK_ID])
    t.attack_id = tech.attack_id if tech else None
    if tech:
        t.tactic = _kept_tactic(tech, t.tactic)


def _set_tactic(db: Session, t: TTPReport, data: Mapping[str, Any]) -> None:
    if ReportField.TACTIC not in data:
        return
    tac = data[ReportField.TACTIC] or None
    if tac and t.attack_id and tac not in templates.technique_tactics(db, t.attack_id):
        raise HTTPException(422, f"{t.attack_id} is not in tactic {tac}")
    t.tactic = tac


def _set_texts(t: TTPReport, data: Mapping[str, Any]) -> None:
    for k, limit in TEXT_LIMITS.items():
        if data.get(k) is not None:
            setattr(t, k, str(data[k])[:limit])


def _set_time_and_confidence(t: TTPReport, data: Mapping[str, Any]) -> None:
    for k in TIME_FIELDS:
        if k in data:
            setattr(t, k, parse_time(data[k]))
    if data.get(ReportField.PRECISION):
        if data[ReportField.PRECISION] not in PRECISIONS:
            raise HTTPException(422, f"The precision must be one of {', '.join(PRECISIONS)}")
        t.precision = data[ReportField.PRECISION]
    if ReportField.CONFIDENCE in data:
        if data[ReportField.CONFIDENCE] not in (*CONFIDENCE, None):
            raise HTTPException(422, CONFIDENCE_MESSAGE)
        t.confidence = data[ReportField.CONFIDENCE]


def _set_attribution(db: Session, p: Principal, t: TTPReport, data: Mapping[str, Any], *, by_intel: bool) -> None:
    if ReportField.THREAT_ACTOR_ID in data:
        actor_id = data[ReportField.THREAT_ACTOR_ID]
        a = actors.get_actor(db, p, actor_id) if actor_id else actors.ensure_default_actor(db, t.org_id)
        if by_intel:
            require_catalog_actor(a)  # teams may attribute to their own proposals; Intel may not
        t.threat_actor_id = a.id
        t.attribution_by_role = Cell.INTEL if by_intel else Cell.TEAM
    if ReportField.ATTRIBUTION_CONFIDENCE in data:
        if data[ReportField.ATTRIBUTION_CONFIDENCE] not in ATTRIBUTION:
            raise HTTPException(422, f"The attribution confidence must be one of {', '.join(ATTRIBUTION)}")
        t.attribution_confidence = data[ReportField.ATTRIBUTION_CONFIDENCE]


def _set_tlp(t: TTPReport, data: Mapping[str, Any]) -> None:
    if ReportField.TLP not in data:
        return
    tlp = data[ReportField.TLP]
    if tlp and tlp not in TLP_LEVELS:
        raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
    t.tlp = tlp or None


def _template_values(db: Session, t: TTPReport, edits: Mapping[str, Any]) -> dict[str, Any]:
    """The report's template values with the edits applied: an empty value clears a field, a
    choice must be one of its options, and a number is stored as one."""
    fields = {f["key"]: f for f in templates.resolve(db, t.org_id, t.attack_id)}
    vals = dict(t.template_values or {})
    for k, v in edits.items():
        f = fields.get(k)
        if f is None or f.get("kind") not in VALUE_FIELD_KINDS:
            raise HTTPException(422, f"{k} is not a text, choice, or number field of this template")
        if _is_blank(v):
            vals.pop(k, None)
        else:
            vals[k] = _template_value(f, v)
    return vals


def _is_blank(v: object) -> bool:
    """An empty template value (null or an empty string) clears the field."""
    return v is None or (isinstance(v, str) and not v)


def _template_value(f: Mapping[str, Any], v: object) -> object:
    if f["kind"] == FieldKind.ENUM and v not in f.get("options", []):
        raise HTTPException(422, f"{f['label']} is one of {', '.join(f['options'])}")
    if f["kind"] != FieldKind.NUMBER:
        return str(v)[:TEMPLATE_VALUE_MAX_CHARS]
    if not isinstance(v, (str, int, float)):
        raise HTTPException(422, f"{f['label']} must be a number")
    try:
        n = float(v)
    except ValueError as e:
        raise HTTPException(422, f"{f['label']} must be a number") from e
    if not math.isfinite(n):  # "nan" and "inf" read as floats, but are no amount (and JSON can't hold them)
        raise HTTPException(422, f"{f['label']} must be a number")
    return int(n) if n.is_integer() else n


# ---- comments and Management suggestions --------------------------------------------------


SUGGESTION_TYPES: Final = tuple(SuggestionType)


class CommentOptions(TypedDict, total=False):
    """How a comment on a report is posted.

    Attributes:
        kind: The card kind, which is also the author's role on the card: `intel` or `management`.
        suggestion: A Management suggestion to tie or untie an observable, for the team to apply
            or decline.
        inv: The board to post on; the report's origin board when not given.
    """

    kind: Required[str]
    suggestion: Mapping[str, Any] | None
    inv: Investigation | None


def comment(db: Session, p: Principal, t: TTPReport, body: str, **options: Unpack[CommentOptions]) -> Card:
    """A comment anchored to the report, on its origin board (Intel and Management comments).
    Raises 422 for an empty comment without a suggestion, a suggestion that is not one, or a
    board (`inv`) other than the report's."""
    inv = options.get("inv") or db.get_one(Investigation, t.investigation_id)
    suggestion = options.get("suggestion")
    if not body.strip() and not suggestion:
        raise HTTPException(422, "Write the comment")
    meta: dict[str, Any] = {}
    if suggestion:
        meta["suggestion"] = _suggestion(db, t, suggestion)
    kind = options["kind"]
    return post_card(db, p, inv, body.strip(), kind=kind, role=kind, meta=meta, ttp_report_id=t.id)


def _suggestion(db: Session, t: TTPReport, suggestion: Mapping[str, Any]) -> dict[str, Any]:
    s = dict(suggestion)
    if s.get("type") not in SUGGESTION_TYPES:
        raise HTTPException(422, "A suggestion must tie or untie an observable")
    o = obs_service.get_in_workspace(db, t.workspace_id, s.get("observable_id") or "")
    return {
        "type": s["type"],
        "observable_id": o.id,
        "value": o.value,
        "observable_type": o.type,
        "field_key": (s.get("field_key") or ""),
        "status": SuggestionStatus.OPEN,
        "ttp_report_id": t.id,
    }


def _apply_suggestion(db: Session, p: Principal, t: TTPReport, sug: Mapping[str, Any]) -> None:
    if not p.in_workspace(t.workspace_id):
        raise HTTPException(403, "The team applies suggestions to its reports")
    if t.status not in EDITABLE:
        labels = db.get_one(Organization, t.org_id).labels()
        raise HTTPException(
            409,
            "The report is under review; the suggestion waits until it is returned "
            f"(the {labels['intel_cell']} or {labels['management']} can return it now)",
        )
    if sug["type"] == SuggestionType.TIE_OBSERVABLE:
        add_observable(db, p, t, {"observable_id": sug["observable_id"], "field_key": sug.get("field_key") or ""})
    else:
        remove_observable(db, p, t, sug["observable_id"])


def _decline_suggestion(p: Principal, t: TTPReport, note: str) -> None:
    if not (p.in_workspace(t.workspace_id) or p.is_intel):
        raise HTTPException(403, "The team or the Intel cell declines suggestions")
    if not note.strip():
        raise HTTPException(422, "Say why, so Management sees the reasoning")


def resolve_suggestion(db: Session, p: Principal, card: Card, action: str, *, note: str = "") -> Card:
    """The team applies (ties or unties the observable) or declines, with a reason, the open
    suggestion on a Management comment card; the Intel cell may decline it too.

    Raises:
        HTTPException: 409 when the card has no open suggestion or the report is under review
            (to apply); 403 for a caller who may not resolve it; 422 for another action or a
            decline without a note.
    """
    sug = (card.meta or {}).get("suggestion")
    if not sug or sug.get("status") != SuggestionStatus.OPEN:
        raise HTTPException(409, "No open suggestion on this card")
    t = db.get_one(TTPReport, sug["ttp_report_id"])
    if action == SuggestionAction.APPLY:
        _apply_suggestion(db, p, t, sug)
    elif action == SuggestionAction.DECLINE:
        _decline_suggestion(p, t, note)
    else:
        raise HTTPException(422, "The action must be apply or decline")
    card.meta = {
        **card.meta,
        "suggestion": {
            **sug,
            "status": SuggestionStatus.APPLIED if action == SuggestionAction.APPLY else SuggestionStatus.DECLINED,
            "resolved_by": p.id,
            "resolved_by_name": p.name,
            "note": note,
            "at": iso(utcnow()),
        },
    }
    audit(db, p, f"suggestion.{action}", target_type="ttp_report", target_id=t.id, card_id=card.id)
    touch(db, db.get_one(Investigation, card.investigation_id), "card", card_id=card.id)
    return card
