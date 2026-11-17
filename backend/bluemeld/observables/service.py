"""Observable operations: create, confirm on an investigation (the tag menu), IOC vetting, and
the per-workspace index the classifier uses for its "already known" boost. Relations between two
values are in `relations.py`.

IOC rules: Intel can always set or clear the flag. A hunter's flag makes a
candidate that Intel confirms (`fusion_confirms`), or counts at once and Intel may clear it
(`review_cell`), per the organization's IOC mode. Only `ioc == "yes"` flows to bulletins, MISP,
and STIX indicators.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final, TypedDict

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from typing_extensions import Unpack

from ..boards.models import Investigation
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import Organization, PrincipalKind
from ..core.principal import Principal
from ..core.unique import insert_missing
from ..db import utcnow
from . import custom
from . import taxonomy as tx
from . import validation
from .models import (
    INTEL_DECISIONS,
    IOC_MODES,
    MARKS,
    TEAM_IOC_ACTIONS,
    InvestigationObservable,
    IocAction,
    IocMode,
    IocRole,
    IocState,
    Mark,
    MentionSource,
    Observable,
    ObservableMention,
)

MAX_VALUE_CHARS: Final = 1000  # Observable.value and ObservableMention.text
MAX_IOC_NOTE_CHARS: Final = 2000
# The answer to an IOC decision on a value another decision changed while this one was checked.
IOC_DECIDED_MEANWHILE: Final = "Someone else decided on this value at the same moment; reload it to see the decision"


@dataclass(frozen=True)
class Confirmed:
    """The result of `confirm`: the investigation's link to the observable, and whether the link is new."""

    link: InvestigationObservable
    observable: Observable
    created: bool


class ConfirmOptions(TypedDict, total=False):
    """The optional keyword arguments of `confirm`, for callers that pass them through."""

    subtype: str | None
    mark: str | None
    evidence_ids: list[str] | None
    ioc: bool
    card_id: str | None
    span: tuple[int, int] | None
    text: str | None
    note: str | None


def ioc_mode(org: Organization) -> str:
    """The organization's IOC mode; a missing or unknown setting reads as `fusion_confirms`."""
    m = org.setting("ioc_mode", IocMode.FUSION_CONFIRMS)
    return m if m in IOC_MODES else IocMode.FUSION_CONFIRMS


def validate_type(type_: str, subtype: str | None = None, *, org_id: str | None = None) -> None:
    """Raise 422 unless `type_` is a stored type the organization may use (a built-in one, or one
    of the custom types of `org_id`) and `subtype`, when given, is one of its subtypes."""
    if type_ not in tx.types(org_id):
        raise HTTPException(422, f"{type_} is not an observable type in this organization")
    if not tx.storable(type_):
        raise HTTPException(422, f"{tx.label_for(type_, None)} is not stored as an observable")
    if subtype and subtype not in tx.subtypes(type_):
        raise HTTPException(422, f"{subtype} is not a kind of {type_}")


def supersedes(manual: tuple[int, int], auto: tuple[int, int]) -> bool:
    """A tagged span replaces an automatic chip it retypes (same span) or cuts across. Nested
    spans are different observables and both stay: the domain inside a sender address, or an
    address inside a URL."""
    (a, b), (s, e) = manual, auto
    if not (s < b and e > a):
        return False
    nested = (a <= s and e <= b) or (s <= a and b <= e)
    return (a, b) == (s, e) or not nested


def _checked_value(db: Session, ws_id: str, type_: str, value: str, *, subtype: str | None) -> str:
    """The normalized value, after checking the type, the subtype, the value's length, and its
    form (an IP must be an address or a CIDR range: `validation.is_ip`)."""
    org_id = custom.require_known(db, ws_id, type_)
    validate_type(type_, subtype, org_id=org_id)
    v = tx.normalize(type_, value)
    if not v:
        raise HTTPException(422, "The observable has no value")
    if len(v) > MAX_VALUE_CHARS:
        raise HTTPException(422, f"The observable value is too long; the limit is {MAX_VALUE_CHARS:,} characters")
    problem = validation.invalid_value(type_, value)
    if problem is not None:
        raise HTTPException(422, problem)
    return v


# The unique keys of a workspace's observables and of a board's links to them.
_VALUE_KEY: Final = ("workspace_id", "type", "value")
_LINK_KEY: Final = ("investigation_id", "observable_id")


def _by_value(db: Session, ws_id: str, type_: str, normalized: str) -> Observable | None:
    return db.scalar(
        select(Observable).where(
            Observable.workspace_id == ws_id, Observable.type == type_, Observable.value == normalized
        )
    )


def get_or_create(
    db: Session,
    ws_id: str,
    type_: str,
    value: str,
    *,
    subtype: str | None = None,
    created_by: str | None = None,
) -> Observable:
    """The workspace's observable for this value, created when new. A given subtype reclassifies
    an existing one (md5 -> ja3).

    Raises:
        HTTPException: 422 for an unknown type or subtype, or an empty, over-long or malformed
            value (an IP that is not an address or a CIDR range).
    """
    v = _checked_value(db, ws_id, type_, value, subtype=subtype)
    o = _by_value(db, ws_id, type_, v)
    if o is None:
        # another request may be adding the same value at this instant: one row either way
        new = {"workspace_id": ws_id, "type": type_, "value": v, "created_by": created_by}
        insert_missing(db, Observable, {**new, "subtype": subtype or tx.detect_subtype(type_, v)}, key=_VALUE_KEY)
        o = _by_value(db, ws_id, type_, v)
        assert o is not None  # nosec B101  # inserted just now, by this request or another
    if subtype and subtype != o.subtype:
        o.subtype = subtype  # a person reclassified it
    return o


def find(db: Session, ws_id: str, type_: str, value: str) -> Observable | None:
    """The workspace's observable for this value, if it has one; never creates. (A workspace holds
    only its organization's custom types, so another organization's key finds nothing.)"""
    if tx.type_def(type_) is None:
        return None
    return _by_value(db, ws_id, type_, tx.normalize(type_, value))


def get_in_workspace(db: Session, ws_id: str, obs_id: str) -> Observable:
    """An observable by id, which must belong to the workspace (422 otherwise)."""
    o = db.get(Observable, obs_id)
    if not o or o.workspace_id != ws_id:
        raise HTTPException(422, "That observable is not in this workspace")
    return o


# ---- the investigation's observables ------------------------------------------------------


def confirm(
    db: Session, p: Principal, inv: Investigation, *, type_: str, value: str, **opts: Unpack[ConfirmOptions]
) -> Confirmed:
    """Confirm an observable on an investigation. With a card span (the tag menu), the span is
    stored as a manual mention so the chip survives re-extraction. With `ioc`, the value is also
    flagged (Intel outside the team says yes), unless Intel has already decided it.

    Args:
        db: The request's session; the caller commits.
        p: Who is confirming it.
        inv: The investigation.
        type_: The observable type.
        value: The value as selected; it is normalized.
        **opts: `ConfirmOptions`. `mark` defaults to `observed`.
    """
    o = get_or_create(
        db, inv.workspace_id, type_, value, subtype=opts.get("subtype"), created_by=p.id if p.is_user else None
    )
    link, created = _link(db, p, inv, o, opts=opts)
    card_id, span = opts.get("card_id"), opts.get("span")
    if card_id and span:
        _tag_span(db, inv, o, card_id, span=span, text=opts.get("text"))
    if opts.get("ioc", False):
        _flag_tagged(db, p, inv, o)
    return Confirmed(link=link, observable=o, created=created)


def _link(
    db: Session, p: Principal, inv: Investigation, o: Observable, *, opts: ConfirmOptions
) -> tuple[InvestigationObservable, bool]:
    """The investigation's link to `o`, created or updated from `opts`; and whether it is new."""
    mark = opts.get("mark", Mark.OBSERVED)
    link = find_link(db, inv.id, o.id)
    created = False
    if link is None:
        # another request may be confirming it on this board at this instant: one link either way
        new = {
            "investigation_id": inv.id,
            "observable_id": o.id,
            "mark": mark if mark in MARKS else Mark.OBSERVED,
            "evidence_ids": list(dict.fromkeys(opts.get("evidence_ids") or [])),
            "added_by": p.id if p.kind != PrincipalKind.SYSTEM else None,
            "note": opts.get("note") or "",
        }
        created = insert_missing(db, InvestigationObservable, new, key=_LINK_KEY)
        link = find_link(db, inv.id, o.id)
        assert link is not None  # nosec B101  # inserted just now, by this request or another
    if not created:
        lock_and_reload(db, link)  # its evidence list is read and written back: one confirm at a time
        _update_link(link, mark=mark, evidence_ids=opts.get("evidence_ids"), note=opts.get("note"))
    return link, created


def _update_link(
    link: InvestigationObservable, *, mark: str | None, evidence_ids: Sequence[str] | None, note: str | None
) -> None:
    """Confirming a linked observable again: a known mark replaces the link's, evidence adds to it,
    and a non-empty note replaces it."""
    if mark in MARKS:
        link.mark = mark
    if evidence_ids:
        link.evidence_ids = sorted(set(link.evidence_ids or []) | set(evidence_ids))
    if note:
        link.note = note


def _tag_span(
    db: Session, inv: Investigation, o: Observable, card_id: str, *, span: tuple[int, int], text: str | None
) -> None:
    """Keep the tagged span as a manual mention, replacing the automatic chips it retypes or cuts."""
    s, e = span
    text = (text or "")[:MAX_VALUE_CHARS]
    exists = db.scalar(
        select(ObservableMention).where(
            ObservableMention.card_id == card_id,
            ObservableMention.start == s,
            ObservableMention.end == e,
            ObservableMention.type == o.type,
        )
    )
    if exists is not None:
        if exists.source == MentionSource.AUTO:
            # the same span tagged by hand: it keeps the chosen subtype through later edits
            exists.source, exists.subtype, exists.text = MentionSource.MANUAL, o.subtype, text
        return
    for m in db.scalars(
        select(ObservableMention).where(
            ObservableMention.card_id == card_id,
            ObservableMention.start < e,
            ObservableMention.end > s,
            ObservableMention.source == MentionSource.AUTO,
        )
    ).all():
        if supersedes((s, e), (m.start, m.end)):
            db.delete(m)
    db.add(
        ObservableMention(
            investigation_id=inv.id,
            card_id=card_id,
            type=o.type,
            subtype=o.subtype,
            value=o.value,
            start=s,
            end=e,
            source=MentionSource.MANUAL,
            text=text,
        )
    )


def _flag_tagged(db: Session, p: Principal, inv: Investigation, o: Observable) -> None:
    """The tag menu's IOC box: Intel outside the team says yes; a team member flags the value."""
    intel_tag = p.is_intel and not p.in_workspace(inv.workspace_id)
    if not intel_tag and intel_decided(o):
        return  # a team's flag never overrides Intel's decision; the value is still tagged
    org = db.get(Organization, inv.org_id)
    assert org is not None  # nosec B101  # an investigation's organization always exists
    set_ioc(db, p, org, o, action=IocAction.YES if intel_tag else IocAction.FLAG)


def find_link(db: Session, inv_id: str, obs_id: str) -> InvestigationObservable | None:
    """The investigation's link to the observable, if it confirmed it."""
    return db.scalar(
        select(InvestigationObservable).where(
            InvestigationObservable.investigation_id == inv_id, InvestigationObservable.observable_id == obs_id
        )
    )


def set_subtype(db: Session, inv: Investigation, o: Observable, subtype: str) -> None:
    """Reclassify an observable, and its chips on this investigation's cards (422 for an unknown subtype)."""
    validate_type(o.type, subtype, org_id=inv.org_id)
    o.subtype = subtype
    for m in db.scalars(
        select(ObservableMention).where(
            ObservableMention.investigation_id == inv.id,
            ObservableMention.type == o.type,
            ObservableMention.value == o.value,
        )
    ).all():
        m.subtype = subtype


def import_values(db: Session, ws_id: str, values: Iterable[tuple[str, str]]) -> int:
    """Add the (type, value) pairs of an IOC file to the workspace; returns how many were new.

    A pair that is not a valid observable (an unknown type, an empty value) is skipped: a feed
    carries types BlueMeld does not store, and the rest of the file still counts.
    """
    created = 0
    for type_, value in values:
        try:
            before = find(db, ws_id, type_, value)
            get_or_create(db, ws_id, type_, value)
        except HTTPException:
            continue
        if before is None:
            created += 1
    return created


def remove(db: Session, inv: Investigation, obs_id: str) -> None:
    """Take an observable off the investigation, with the spans tagged by hand on its cards."""
    db.execute(
        delete(InvestigationObservable).where(
            InvestigationObservable.investigation_id == inv.id, InvestigationObservable.observable_id == obs_id
        )
    )
    o = db.get(Observable, obs_id)
    if o:
        db.execute(
            delete(ObservableMention).where(
                ObservableMention.investigation_id == inv.id,
                ObservableMention.source == MentionSource.MANUAL,
                ObservableMention.type == o.type,
                ObservableMention.value == o.value,
            )
        )


def intel_decided(o: Observable) -> bool:
    """The Intel cell said yes or no on this value; only the Intel cell changes that."""
    return o.ioc_by_role == IocRole.INTEL and o.ioc in {IocState.YES, IocState.NO}


# ---- IOC vetting --------------------------------------------------------------------------


def set_ioc(
    db: Session, p: Principal, org: Organization, o: Observable, *, action: str, note: str | None = None
) -> Observable:
    """Apply an IOC decision: `flag` or `unflag` (a hunter), or `yes`, `no` or `unassessed` (Intel).

    A hunter's `yes` counts as a flag in `review_cell` mode, and their `unassessed` as an unflag.
    `note` None keeps the IOC note. With an Intel decision, a given note replaces it and an
    explicit empty note clears it; a team flag only ever adds a non-empty note.

    Raises:
        HTTPException: 403 when `p` may not make this decision; 422 for an unknown action; 409
            when another decision on the value was made after this request read it.
    """
    _lock_unchanged(db, o)
    team = p.in_workspace(o.workspace_id)
    cell = org.labels()["intel_cell"]
    action = _as_team_action(p, org, action, team=team, cell=cell)
    if action in TEAM_IOC_ACTIONS and intel_decided(o):
        # once the Intel cell has said yes or no, the team neither flags nor unflags the value
        raise HTTPException(403, f"The {cell} set this IOC decision; ask them to change it")
    if not _apply_ioc(org, o, action, team=team):
        return o
    o.ioc_by = p.id if p.kind != PrincipalKind.SYSTEM else None
    o.ioc_at = utcnow()
    if note is not None and (note.strip() or action in INTEL_DECISIONS):
        o.ioc_note = note.strip()[:MAX_IOC_NOTE_CHARS]
    audit(db, p, "observable.ioc", target_type="observable", target_id=o.id, decision=action, state=o.ioc)
    return o


def _lock_unchanged(db: Session, o: Observable) -> None:
    """Hold the value for this decision, so decisions on it happen one at a time, and refuse when
    another decision changed it after this request read it (`core.locks`)."""
    db.flush()  # a value this request has just made gets its defaults
    seen = (o.ioc, o.ioc_by_role)
    lock_and_reload(db, o)
    if (o.ioc, o.ioc_by_role) != seen:
        raise HTTPException(409, IOC_DECIDED_MEANWHILE)


def _as_team_action(p: Principal, org: Organization, action: str, *, team: bool, cell: str) -> str:
    """An Intel decision made by someone outside Intel: the team's flag or unflag where the
    rules allow it, else 403."""
    if action not in INTEL_DECISIONS or p.is_intel:
        return action
    if action == IocAction.YES and team and ioc_mode(org) == IocMode.REVIEW_CELL:
        return IocAction.FLAG
    if action == IocAction.UNASSESSED and team:
        return IocAction.UNFLAG
    raise HTTPException(403, f"Only the {cell} confirms or rejects IOCs")


def _apply_ioc(org: Organization, o: Observable, action: str, *, team: bool) -> bool:
    """Set the observable's IOC state for `action`; False when a flag finds it an IOC already."""
    if action == IocAction.FLAG:
        if not team:
            raise HTTPException(403, "Only the workspace's hunters flag IOCs")
        if o.ioc == IocState.YES:
            return False
        o.ioc = IocState.CANDIDATE if ioc_mode(org) == IocMode.FUSION_CONFIRMS else IocState.YES
        o.ioc_by_role = IocRole.TEAM
    elif action == IocAction.UNFLAG:
        if not team:
            raise HTTPException(403, "Only the workspace's hunters unflag IOCs")
        o.ioc = IocState.UNASSESSED
        o.ioc_by_role = IocRole.TEAM
    elif action in INTEL_DECISIONS:
        o.ioc = action
        o.ioc_by_role = IocRole.INTEL
    else:
        raise HTTPException(422, "The action must be flag, unflag, yes, no or unassessed")
    return True
