"""The stream: posting, editing and deleting cards (their edit locks are in `card_locks`), the
observable chips extracted from each card's text, and confirming chips as the board's observables. A
card's earlier texts are kept in `history`.

Confirming an observable can make the board overlap another one; `notify_overlaps` posts the
system card that says so (worked out in `overlaps`).
"""

from __future__ import annotations

import threading
import time
from collections.abc import Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict, Unpack

from ..core.audit import audit
from ..core.models import PrincipalKind
from ..core.principal import Principal
from ..db import utcnow
from ..observables import service as obs_service
from ..observables.internal_names import workspace_internal_domains
from ..observables.models import InvestigationObservable, MentionSource, Observable, ObservableMention
from ..ttp.models import TTPReport
from . import overlaps
from .card_locks import keep_lock
from .extractor import extract_observables
from .guards import BOARD_CLOSED_MSG, author_role, ensure_member, require_postable, touch
from .history import record_revision
from .models import (
    TEAM_WRITTEN_KINDS,
    AuthorRole,
    Card,
    CardKind,
    Evidence,
    Hypothesis,
    Investigation,
    InvestigationStatus,
)
from .searches import SEARCH_KEYS, Search, search_meta

KNOWN_HOSTS_TTL_SECONDS: Final = 30
# Only this much of a card's text is searched for chips.
EXTRACT_MAX_CHARS: Final = 200_000
MAX_TAGS: Final = 20
TAG_MAX_CHARS: Final = 40
HOST_TYPE: Final = "host"
# Cards BlueMeld writes: they carry no chips.
NO_CHIP_KINDS: Final = frozenset({CardKind.COACH, CardKind.SYSTEM})
ONLY_THE_AUTHOR_EDITS: Final = "Only the author can edit this card"
ONLY_THE_AUTHOR_OR_A_LEAD_DELETES: Final = "Only the author or a lead can delete a card"
A_LEAD_DELETES_TEAM_CARDS: Final = "A lead can delete only cards the team wrote; only its author can delete this card"
NO_CHECK_TEXT: Final = "Say what you checked"
ONLY_A_QUERY_HAS_A_SEARCH: Final = "Only a query card records the time span and the link of its search"


class CardOptions(TypedDict, total=False):
    """How `post_card` posts a card; everything but the body is optional."""

    kind: str
    reply_to_id: str | None  # a card on the same board
    ttp_report_id: str | None  # a TTP report on the same board, which the card comments on
    tags: Sequence[str] | None
    meta: dict[str, Any] | None
    role: str | None  # the author role to show; worked out from the principal when missing


class CardChanges(TypedDict, total=False):
    """What `update_card` changes; a missing or None field is left as it is."""

    body: str | None
    pinned: bool | None
    tags: Sequence[str] | None
    search: Search | None  # a query card's time span searched and link, replacing the ones it had


# ---- chips --------------------------------------------------------------------------------

_known_cache: dict[str, tuple[float, set[str]]] = {}
_known_lock = threading.Lock()


def known_hosts(db: Session, ws_id: str) -> set[str]:
    """Machine names the extractor should recognize even without a digit (inventory, map),
    cached per workspace for `KNOWN_HOSTS_TTL_SECONDS`."""
    with _known_lock:
        hit = _known_cache.get(ws_id)
        if hit and time.monotonic() - hit[0] < KNOWN_HOSTS_TTL_SECONDS:
            return hit[1]
    values = db.scalars(
        select(Observable.value).where(Observable.workspace_id == ws_id, Observable.type == HOST_TYPE)
    ).all()
    hosts = {h.lower() for h in values if h}
    with _known_lock:
        _known_cache[ws_id] = (time.monotonic(), hosts)
    return hosts


def invalidate_known_hosts(ws_id: str) -> None:
    """Forget the workspace's cached machine names, after its inventory changed."""
    with _known_lock:
        _known_cache.pop(ws_id, None)


@dataclass(frozen=True)
class KnownNames:
    """What the extractor and event suggestions know of a workspace's machines: the names it has
    seen (`known_hosts`) and its organization's internal DNS suffixes (SPEC 3.11)."""

    hosts: set[str]
    internal_domains: tuple[str, ...]


def known_names(db: Session, ws_id: str) -> KnownNames:
    """The workspace's machine names and internal DNS suffixes, to read a text's values with."""
    return KnownNames(known_hosts(db, ws_id), workspace_internal_domains(db, ws_id))


def card_text(db: Session, card: Card) -> str:
    """The text chips are found in: the card's body, followed by its evidence's text when the
    body does not already contain it."""
    text = card.body or ""
    if card.evidence_id:
        ev = db.get(Evidence, card.evidence_id)
        if ev and ev.raw_text and ev.raw_text not in text:
            text = f"{text}\n{ev.raw_text}"
    return text


def extract_card(db: Session, card: Card, ws_id: str) -> None:
    """Rebuild a card's automatic chips. Manual (tag menu) spans are kept, re-found by their
    text after an edit, and dropped only when that text is gone."""
    db.execute(
        delete(ObservableMention).where(
            ObservableMention.card_id == card.id, ObservableMention.source == MentionSource.AUTO
        )
    )
    if card.kind in NO_CHIP_KINDS:
        db.execute(delete(ObservableMention).where(ObservableMention.card_id == card.id))
        return
    text = card_text(db, card)
    kept = _keep_manual_mentions(db, card, text)
    names = known_names(db, ws_id)
    for f in extract_observables(text[:EXTRACT_MAX_CHARS], names.hosts, internal_domains=names.internal_domains):
        if any(obs_service.supersedes(k, (f.start, f.end)) for k in kept):
            continue
        db.add(
            ObservableMention(
                investigation_id=card.investigation_id,
                card_id=card.id,
                type=f.type,
                subtype=f.subtype,
                value=f.value,
                start=f.start,
                end=f.end,
                source=MentionSource.AUTO,
            )
        )


def _keep_manual_mentions(db: Session, card: Card, text: str) -> list[tuple[int, int]]:
    """Move each manual mention to where its text now is, drop those whose text is gone, and
    return the spans that remain."""
    manual = db.scalars(
        select(ObservableMention).where(
            ObservableMention.card_id == card.id, ObservableMention.source == MentionSource.MANUAL
        )
    ).all()
    kept: list[tuple[int, int]] = []
    for m in manual:
        if m.text and text[m.start : m.end] != m.text:
            at = text.find(m.text)
            if at < 0:
                db.delete(m)
                continue
            m.start, m.end = at, at + len(m.text)
        kept.append((m.start, m.end))
    return kept


# ---- cards --------------------------------------------------------------------------------


def post_card(db: Session, p: Principal, inv: Investigation, body: str, **options: Unpack[CardOptions]) -> Card:
    """Post a card on the board, extract its chips, and announce it.

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    require_postable(inv)
    return _add_card(db, p, inv, body=body, options=options)


def post_record(db: Session, p: Principal, inv: Investigation, body: str, **options: Unpack[CardOptions]) -> Card:
    """Post a card that records something that happened to the board, even on a closed board: a
    closed board's content is read-only, but its stream still records what happens to it, such as
    a duplicate consolidated into it, or a step on an action request raised before it closed
    (SPEC 2.1).

    Raises:
        HTTPException: 409 when the board is merged (its stream lives on in the survivor).
    """
    if inv.status == InvestigationStatus.MERGED:
        raise HTTPException(HTTPStatus.CONFLICT, BOARD_CLOSED_MSG)
    return _add_card(db, p, inv, body=body, options=options)


def post_system_record(db: Session, p: Principal, inv: Investigation, *, body: str, meta: dict[str, Any]) -> Card:
    """Record something that happened to the board as a system card, even on a closed board (see
    `post_record`).

    Raises:
        HTTPException: 409 when the board is merged.
    """
    return post_record(db, p, inv, body, kind=CardKind.SYSTEM, role=AuthorRole.SYSTEM, meta=meta)


def _add_card(db: Session, p: Principal, inv: Investigation, *, body: str, options: CardOptions) -> Card:
    """Add the card, extract its chips, make `p` a member, and announce it."""
    reply_to_id, ttp_report_id = options.get("reply_to_id"), options.get("ttp_report_id")
    require_on_board(db, inv, reply_to_id=reply_to_id, ttp_report_id=ttp_report_id)
    card = Card(
        investigation_id=inv.id,
        kind=options.get("kind", CardKind.NOTE),
        author_id=p.id if p.kind != PrincipalKind.SYSTEM else None,
        author_role=options.get("role") or author_role(p, inv),
        body=body or "",
        reply_to_id=reply_to_id,
        ttp_report_id=ttp_report_id,
        tags=clean_tags(options.get("tags") or []),
        meta=options.get("meta") or {},
    )
    db.add(card)
    db.flush()
    extract_card(db, card, inv.workspace_id)
    ensure_member(db, inv, p)
    touch(db, inv, "card", card_id=card.id)
    return card


def require_on_board(
    db: Session, inv: Investigation, *, reply_to_id: str | None = None, ttp_report_id: str | None = None
) -> None:
    """Check that the card a new card replies to, and the TTP report it comments on, are this
    board's (a reply or a comment elsewhere would show on neither board).

    Raises:
        HTTPException: 422 for a card on another board, a report in another workspace, or a
            report on another board.
    """
    if reply_to_id:
        parent = db.get(Card, reply_to_id)
        if parent is None or parent.investigation_id != inv.id:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That card is not on this board")
    if ttp_report_id:
        t = db.get(TTPReport, ttp_report_id)
        if t is None or t.workspace_id != inv.workspace_id:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That TTP report is not in this workspace")
        if t.investigation_id != inv.id:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That TTP report is not on this board")


def clean_tags(tags: Sequence[object]) -> list[str]:
    """A card's tags as kept: at most `MAX_TAGS`, each cut to `TAG_MAX_CHARS`."""
    return [str(t)[:TAG_MAX_CHARS] for t in tags][:MAX_TAGS]


def update_card(db: Session, p: Principal, inv: Investigation, card: Card, **changes: Unpack[CardChanges]) -> Card:
    """Edit a card's body, pin or tags, or a query card's search details. A new body takes the edit
    lock, keeps the text before it when it is its editing session's first change (`history`), and
    re-extracts chips.

    Raises:
        HTTPException: 409 when the board is closed, the card is evidence, or someone else is
            editing it; 403 when someone other than its author changes its text or its search (pins
            and tags are the team's); 422 for an empty check, or search details for a card that is
            not a query.
        InputError: A bad time span or link (422).
    """
    require_postable(inv)
    body = changes.get("body")
    if body is not None:
        _rewrite(db, p, inv, card, body=body)
    search = changes.get("search")
    if search is not None:
        _set_search(p, card, search)
    pinned = changes.get("pinned")
    if pinned is not None:
        card.pinned = pinned
    tags = changes.get("tags")
    if tags is not None:
        card.tags = clean_tags(tags)
    card.updated_at = utcnow()
    touch(db, inv, "card", card_id=card.id)
    return card


def _rewrite(db: Session, p: Principal, inv: Investigation, card: Card, *, body: str) -> None:
    if card.author_id != p.id:  # a card BlueMeld posted as itself has no author: nobody edits it
        raise HTTPException(HTTPStatus.FORBIDDEN, ONLY_THE_AUTHOR_EDITS)
    if card.evidence_id:
        raise HTTPException(
            HTTPStatus.CONFLICT, "This card is evidence; its content is immutable (edit the caption instead)"
        )
    hypothesis = _hypothesis_of(db, card)
    if hypothesis is not None and not body.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the hypothesis")
    if card.kind == CardKind.CHECK and not body.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, NO_CHECK_TEXT)
    keep_lock(db, p, card)
    record_revision(db, p, card, body=body)
    card.body = body
    if hypothesis is not None:
        hypothesis.text = body.strip()  # the header bar, the chart and the coach read the hypothesis
    extract_card(db, card, inv.workspace_id)


def _set_search(p: Principal, card: Card, search: Search) -> None:
    """Replace a query card's search details (its author's); its platform stays.

    Raises:
        HTTPException: 403 for anyone but its author; 422 for a card that is not a query.
        InputError: A bad time span or link (422).
    """
    if card.author_id != p.id:
        raise HTTPException(HTTPStatus.FORBIDDEN, ONLY_THE_AUTHOR_EDITS)
    if card.kind != CardKind.QUERY:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, ONLY_A_QUERY_HAS_A_SEARCH)
    kept = {k: v for k, v in (card.meta or {}).items() if k not in SEARCH_KEYS}
    card.meta = {**kept, **search_meta(search)}


def _hypothesis_of(db: Session, card: Card) -> Hypothesis | None:
    """The hypothesis a hypothesis card states, if it is one."""
    if card.kind != CardKind.HYPOTHESIS:
        return None
    hypothesis_id = (card.meta or {}).get("hypothesis_id")
    return db.get(Hypothesis, hypothesis_id) if isinstance(hypothesis_id, str) else None


def delete_card(db: Session, p: Principal, inv: Investigation, card: Card) -> None:
    """Delete a card (it keeps its row) and its chips; a hypothesis card takes its hypothesis with
    it, so the board falls back to the one before.

    Raises:
        HTTPException: 409 when the board is closed or the card is evidence; 403 unless the caller
            wrote the card, or leads the team and a team member wrote it (not another cell, an
            integration, the coach or BlueMeld).
    """
    require_postable(inv)
    if card.evidence_id:
        raise HTTPException(HTTPStatus.CONFLICT, "Evidence cards cannot be deleted; tombstone the evidence instead")
    _require_deleter(p, inv, card)
    card.deleted_at = utcnow()
    db.execute(delete(ObservableMention).where(ObservableMention.card_id == card.id))
    hypothesis = _hypothesis_of(db, card)
    if hypothesis is not None:
        db.delete(hypothesis)
    audit(db, p, "card.deleted", target_type="card", target_id=card.id, investigation_id=inv.id)
    touch(db, inv, "card", card_id=card.id)


def _require_deleter(p: Principal, inv: Investigation, card: Card) -> None:
    """Its author deletes a card; a lead also deletes any card a team member wrote (a note, an
    excerpt, a query, a screenshot or file, an event or a hypothesis), but not one another cell,
    an integration, the coach or BlueMeld wrote.

    Raises:
        HTTPException: 403 for anyone else.
    """
    if card.author_id == p.id:
        return
    if not p.is_lead(inv.workspace_id):
        raise HTTPException(HTTPStatus.FORBIDDEN, ONLY_THE_AUTHOR_OR_A_LEAD_DELETES)
    if card.kind not in TEAM_WRITTEN_KINDS or card.author_role != AuthorRole.INVESTIGATOR:
        raise HTTPException(HTTPStatus.FORBIDDEN, A_LEAD_DELETES_TEAM_CARDS)


# ---- observables --------------------------------------------------------------------------


def confirm_observable(
    db: Session,
    p: Principal,
    inv: Investigation,
    *,
    type_: str,
    value: str,
    deconflict: bool = True,
    **kw: Unpack[obs_service.ConfirmOptions],
) -> InvestigationObservable:
    """Confirm an observable on the board. A newly linked observable is announced on the board
    when it overlaps another investigation, unless `deconflict=False`.

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    require_postable(inv)
    confirmed = obs_service.confirm(db, p, inv, type_=type_, value=value, **kw)
    if confirmed.created and deconflict:
        notify_overlaps(db, p, inv, observable=confirmed.observable)
    touch(db, inv, "observables")
    return confirmed.link


def notify_overlaps(
    db: Session,
    p: Principal,
    inv: Investigation,
    *,
    observable: Observable | None = None,
    system_ids: list[str] | None = None,
) -> None:
    """Post a system card on the board for each investigation it newly overlaps
    (`overlaps.overlap_notices`). The callers have checked that the board takes the change; on a
    closed board that is only a containment event, and its overlaps are recorded too."""
    for notice in overlaps.overlap_notices(db, inv, observable=observable, system_ids=system_ids):
        post_system_record(db, p, inv, body=notice["body"], meta=notice["meta"])


def remove_observable(db: Session, inv: Investigation, obs_id: str) -> None:
    """Take an observable off the board.

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    require_postable(inv)
    obs_service.remove(db, inv, obs_id)
    touch(db, inv, "observables")
