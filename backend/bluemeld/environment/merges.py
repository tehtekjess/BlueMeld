"""Merging systems that are one machine, undoing a merge, splitting identifiers off into a new
system, and suggesting merges (never applied automatically).

A merge is an alias pointer (`System.merged_into_id`); nothing that references the merged
system is rewritten, so unmerging clears the pointer (see `systems.canonical_map`).
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (these are route responses).
from typing_extensions import TypedDict

from ..boards.models import Card, CardKind, Evidence, Investigation
from ..boards.suggestions import colocated_pairs
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.principal import Principal
from ..db import utcnow
from ..observables import taxonomy as tx
from ..observables.internal_names import workspace_internal_domains
from ..observables.models import Observable, ObservableRelation, RelationVerb
from .models import Band, IdentifierType, System, SystemIdentifier, SystemSource
from .systems import canonical, canonical_id, canonical_map, classify_system, create_system

# Merge suggestions read the newest cards of these kinds, and at most this much of each card's text.
SCANNED_CARD_KINDS: Final = (CardKind.EXCERPT, CardKind.NOTE, CardKind.FILE, CardKind.QUERY)
MAX_SCANNED_CARDS: Final = 2000
MAX_SCANNED_CHARS: Final = 200_000
MAX_SUGGESTIONS: Final = 50
CROSS_WORKSPACE_MERGE: Final = "Systems must be in the same workspace"

# A system's identifiers by (type, value) -> the canonical id of the system they name.
IdentifierOwners = Mapping[tuple[str, str], str]
# Two system ids that may be one machine, and why.
Pair = tuple[str | None, str | None, str]


class MergeSystemRef(TypedDict):
    """A system as a merge suggestion names it."""

    id: str
    label: str
    band: str


class MergeSuggestion(TypedDict):
    """Two systems that look like one machine, and why."""

    systems: list[MergeSystemRef]
    reasons: list[str]


class _PendingSuggestion(TypedDict):
    systems: list[str]
    reasons: list[str]


# ---- merge / unmerge / split --------------------------------------------------------------


def _absorb(db: Session, p: Principal, survivor: System, other: System) -> None:
    """Point `other` at the survivor; the survivor takes its role and blue band when it has none."""
    if other.workspace_id != survivor.workspace_id:
        raise HTTPException(422, CROSS_WORKSPACE_MERGE)
    other.merged_into_id = survivor.id
    other.merged_by = p.id if p.is_user else None
    other.merged_at = utcnow()
    # guests of the merged system now run on the survivor, through the pointer
    if not survivor.role and other.role:
        survivor.role = other.role
    if survivor.band != Band.BLUE and other.band == Band.BLUE and not survivor.band_locked:
        survivor.band = Band.BLUE
    audit(db, p, "system.merged", target_type="system", target_id=other.id, into=survivor.id)


def merge(db: Session, p: Principal, survivor: System, others: Sequence[System]) -> System:
    """Merge `others` into `survivor` (after following earlier merges); returns the survivor.

    Two merges of the same systems at the same instant happen one after the other (the systems
    are held, in one order, while each runs), so the second follows the first's pointers instead
    of pointing the systems at each other.

    Raises:
        HTTPException: 422 when a system is in another workspace.
    """
    for s in sorted({survivor, *others}, key=lambda s: s.id):
        lock_and_reload(db, s)
    survivor = canonical(db, survivor)
    for o in others:
        other = canonical(db, o)
        if other.id != survivor.id:
            _absorb(db, p, survivor, other)
    if survivor.runs_on_id and canonical_id(db, survivor.runs_on_id) == survivor.id:
        survivor.runs_on_id = None
    db.flush()  # the band is worked out from the aliases' identifiers and bands, read from the database
    classify_system(db, survivor)
    return survivor


def unmerge(db: Session, p: Principal, s: System) -> System:
    """Undo the merge of `s` into another system; both are re-banded without each other.

    Raises:
        HTTPException: 409 when `s` is not merged.
    """
    if not s.merged_into_id:
        raise HTTPException(409, "This system is not merged")
    into = s.merged_into_id
    s.merged_into_id = None
    s.merged_by = None
    s.merged_at = None
    db.flush()
    classify_system(db, s)
    survivor = canonical(db, db.get(System, into))
    if survivor is not None:
        classify_system(db, survivor)
    audit(db, p, "system.unmerged", target_type="system", target_id=s.id, was=into)
    return s


def split(db: Session, p: Principal, s: System, observable_ids: list[str], *, label: str | None = None) -> System:
    """Move the chosen identifiers of `s` (or its aliases) to a new system, named `label` or after
    the first of them; returns the new system.

    Raises:
        HTTPException: 422 when none are chosen or one is not an identifier of this system.
    """
    s = canonical(db, s)
    ws_map = canonical_map(db, s.workspace_id)
    moving = []
    for oid in observable_ids:
        si = db.get(SystemIdentifier, oid)
        if not si or ws_map.get(si.system_id) != s.id:
            raise HTTPException(422, "Pick identifiers of this system")
        moving.append(si)
    if not moving:
        raise HTTPException(422, "Pick at least one identifier to move")
    first = db.get(Observable, moving[0].observable_id)
    assert first is not None  # nosec B101  # an identifier is deleted with its observable (foreign key)
    new = create_system(
        db, s.workspace_id, label or first.value, source=SystemSource.MANUAL, p=p, kind=s.kind, subnet_id=s.subnet_id
    )
    for si in moving:
        si.system_id = new.id
    db.flush()
    classify_system(db, new)
    classify_system(db, s)
    audit(db, p, "system.split", target_type="system", target_id=s.id, new=new.id, identifiers=len(moving))
    return new


# ---- merge suggestions --------------------------------------------------------------------


def _identifier_owners(db: Session, ws_id: str) -> dict[tuple[str, str], str]:
    cmap = canonical_map(db, ws_id)
    owners: dict[tuple[str, str], str] = {}
    for si, o in db.execute(
        select(SystemIdentifier, Observable)
        .join(Observable, Observable.id == SystemIdentifier.observable_id)
        .where(SystemIdentifier.workspace_id == ws_id)
        .order_by(Observable.type, Observable.value)
    ).all():
        owners[(o.type, o.value)] = cmap.get(si.system_id, si.system_id)
    return owners


def _resolves_to_pairs(db: Session, ws_id: str, owners: IdentifierOwners) -> Iterator[Pair]:
    """A resolves_to relation between identifiers of two systems."""
    for r in db.scalars(
        select(ObservableRelation)
        .where(ObservableRelation.workspace_id == ws_id, ObservableRelation.verb == RelationVerb.RESOLVES_TO)
        .order_by(ObservableRelation.id)
    ).all():
        a, to = db.get(Observable, r.from_id), db.get(Observable, r.to_id)
        if a and to:
            yield owners.get((a.type, a.value)), owners.get((to.type, to.value)), f"{a.value} resolves to {to.value}"


def _short_name_pairs(owners: IdentifierOwners) -> Iterator[Pair]:
    """A short machine name and an internal FQDN of it on two systems."""
    for (t, v), sid in owners.items():
        if t == IdentifierType.HOST and tx.LABEL_SEP in v:
            short = tx.normalize(IdentifierType.HOST, v.split(tx.LABEL_SEP)[0])
            yield sid, owners.get((IdentifierType.HOST, short)), f"{short} is the short name of {v}"


def _card_texts(db: Session, ws_id: str) -> Iterator[str]:
    """The newest cards' text, each with its evidence's raw text when the card does not quote it."""
    cards = (
        db.execute(
            select(Card.body, Card.evidence_id)
            .join(Investigation, Investigation.id == Card.investigation_id)
            .where(
                Investigation.workspace_id == ws_id,
                Card.deleted_at.is_(None),
                Card.kind.in_(SCANNED_CARD_KINDS),
            )
            .order_by(Card.created_at.desc(), Card.id.desc())
            .limit(MAX_SCANNED_CARDS)
        )
        .tuples()
        .all()
    )
    ev_ids = [e for _, e in cards if e]
    raw = (
        dict(db.execute(select(Evidence.id, Evidence.raw_text).where(Evidence.id.in_(ev_ids))).tuples().all())
        if ev_ids
        else {}
    )
    for body, ev_id in cards:
        text = body or ""
        ev_text = raw.get(ev_id) if ev_id else None
        if ev_text and ev_text not in text:
            text = f"{text}\n{ev_text}"
        yield text


def _log_line_pairs(db: Session, ws_id: str, owners: IdentifierOwners) -> Iterator[Pair]:
    """The HTTP host and the destination address named on one log line."""
    known_hosts = {v.lower() for (t, v) in owners if t == IdentifierType.HOST}
    internal = workspace_internal_domains(db, ws_id)
    for text in _card_texts(db, ws_id):
        for (dt, dv), (it, iv) in colocated_pairs(text[:MAX_SCANNED_CHARS], known_hosts, internal_domains=internal):
            yield owners.get((dt, dv)), owners.get((it, iv)), f"{dv} and {iv} appear together as host and destination"


def _collect(pairs: Iterator[Pair], out: dict[tuple[str, str], _PendingSuggestion]) -> None:
    """Add each pair of two different systems to `out`, once per reason."""
    for a, b, why in pairs:
        if not a or not b or a == b:
            continue
        first, second = sorted((a, b))
        key = (first, second)
        d = out.setdefault(key, {"systems": list(key), "reasons": []})
        if why not in d["reasons"]:
            d["reasons"].append(why)


def _suggestion_rows(db: Session, pending: Mapping[tuple[str, str], _PendingSuggestion]) -> list[MergeSuggestion]:
    systems = (
        {s.id: s for s in db.scalars(select(System).where(System.id.in_({i for k in pending for i in k}))).all()}
        if pending
        else {}
    )
    rows: list[MergeSuggestion] = []
    for d in pending.values():
        sa, sb = (systems.get(i) for i in d["systems"])
        if not sa or not sb:
            continue
        rows.append(
            {
                "systems": [
                    {"id": sa.id, "label": sa.label, "band": sa.band},
                    {"id": sb.id, "label": sb.label, "band": sb.band},
                ],
                "reasons": d["reasons"],
            }
        )
    return rows


def merge_suggestions(
    db: Session, ws_id: str, limit: int = MAX_SUGGESTIONS, scan_cards: bool = True
) -> list[MergeSuggestion]:
    """Pairs of systems that look like one machine, most reasons first. Never applied automatically.

    Args:
        db: The request's session.
        ws_id: The workspace.
        limit: The most suggestions returned.
        scan_cards: Also read the newest cards for a host and a destination on one log line.
    """
    owners = _identifier_owners(db, ws_id)
    pending: dict[tuple[str, str], _PendingSuggestion] = {}
    _collect(_resolves_to_pairs(db, ws_id, owners), pending)
    _collect(_short_name_pairs(owners), pending)
    if scan_cards:
        _collect(_log_line_pairs(db, ws_id, owners), pending)
    rows = _suggestion_rows(db, pending)
    rows.sort(key=lambda r: (-len(r["reasons"]), [s["label"] for s in r["systems"]], [s["id"] for s in r["systems"]]))
    return rows[:limit]
