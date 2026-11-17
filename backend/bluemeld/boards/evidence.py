"""Evidence: promoting a card's text, uploading a file, editing its caption, type and handling
mark, and tombstoning it.

Evidence is hashed on arrival and never deleted: a tombstone drops the bytes (unless object lock
keeps them, unserved) and the text, and keeps the hash and the audit trail. Bytes are stored before
their row is committed; if the transaction ends without a commit, they are deleted again.
"""

from __future__ import annotations

import mimetypes
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import delete, event, select
from sqlalchemy.orm import Session, SessionTransaction

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict, Unpack

from ..core.audit import audit
from ..core.models import AuditLog, Organization
from ..core.principal import Principal
from ..core.scoping import require
from ..db import new_id, utcnow
from ..observables.models import ObservableMention
from ..storage import StorageLocked, get_storage, sha256_hex
from .cards import extract_card
from .guards import author_role, ensure_member, require_postable, touch
from .history import delete_history
from .models import EVIDENCE_TYPES, Card, CardKind, Evidence, EvidenceKind, EvidenceType, Investigation

TEXT_MIME: Final = "text/plain"
TEXT_MIME_UTF8: Final = "text/plain; charset=utf-8"
DEFAULT_MIME: Final = "application/octet-stream"
EMAIL_MIME: Final = "message/rfc822"
PCAP_MIME: Final = "application/vnd.tcpdump.pcap"
IMAGE_MIME_PREFIX: Final = "image/"
TEXT_MIME_PREFIX: Final = "text/"
DEFAULT_FILENAME: Final = "upload"
# Uploaded files whose bytes are kept as text too, so they can make chips and events.
TEXT_EXTENSIONS: Final = (".log", ".txt", ".csv", ".json", ".eml")
RAW_TEXT_MAX_CHARS: Final = 500_000
FILENAME_MAX_CHARS: Final = 300
CAPTION_MAX_CHARS: Final = 2000
# The audit action of a tombstone.
TOMBSTONED: Final = "evidence.tombstoned"
# Cards that are never evidence, and why: BlueMeld writes the coach's and the system cards, and a check
# records a search that found nothing (or couldn't be run).
_WRITTEN_BY_BLUEMELD: Final = "Coach and system cards are never evidence"
NOT_EVIDENCE: Final[Mapping[str, str]] = {
    CardKind.COACH: _WRITTEN_BY_BLUEMELD,
    CardKind.SYSTEM: _WRITTEN_BY_BLUEMELD,
    CardKind.CHECK: "A check records a search that found nothing, so it is never evidence",
}
# Where a session keeps the storage keys its open transaction stored (`Session.info`).
_UNCOMMITTED_KEYS: Final = "uncommitted_evidence_keys"


@dataclass(frozen=True)
class Upload:
    """A file as uploaded, with the caption and card text that come with it."""

    filename: str
    data: bytes
    mime: str | None  # as the browser sent it; guessed from the file name when missing
    caption: str = ""
    body: str = ""


class EvidenceChanges(TypedDict, total=False):
    """What `update_evidence` changes; a missing or None field is left as it is."""

    caption: str | None
    management_visible: bool | None
    evidence_type: str | None


def _store(db: Session, inv: Investigation, data: bytes, mime: str) -> tuple[str, str]:
    """Store the bytes under the board's prefix; returns the storage key and the SHA-256. The bytes
    are deleted again if the session's transaction ends without a commit (`_discard_uncommitted`)."""
    if not db.in_transaction():
        db.begin()  # a transaction that ends, committed or not, settles the key
    digest = sha256_hex(data)
    key = f"{inv.org_id}/{inv.workspace_id}/{inv.id}/{new_id('obj')}"
    get_storage().put(key, data, mime)
    db.info.setdefault(_UNCOMMITTED_KEYS, []).append(key)
    return key, digest


@event.listens_for(Session, "after_commit")
def _keep_committed(session: Session) -> None:
    """The transaction committed, with the rows that refer to its stored bytes: keep them. A
    savepoint's release commits nothing yet, so its transaction is left to decide."""
    if not session.in_nested_transaction():
        session.info.pop(_UNCOMMITTED_KEYS, None)


@event.listens_for(Session, "after_transaction_end")
def _discard_uncommitted(session: Session, transaction: SessionTransaction) -> None:
    """Delete the bytes stored in a transaction that ended without a commit (a refused request, a
    failed commit, a job rolled back): no row refers to them. Object lock may keep them, unserved."""
    if transaction.parent is not None:  # a savepoint or a flush: the outer transaction decides
        return
    for key in session.info.pop(_UNCOMMITTED_KEYS, ()):
        _delete_key(key)


# ---- creating evidence --------------------------------------------------------------------


def promote_evidence(db: Session, p: Principal, inv: Investigation, card: Card, *, caption: str = "") -> Evidence:
    """Make a card's text evidence (a note becomes an excerpt), or return the evidence it already is.

    Raises:
        HTTPException: 409 for coach, system and check cards or a closed board; 422 for an empty card.
    """
    if card.evidence_id:
        existing = db.get(Evidence, card.evidence_id)
        assert existing is not None  # nosec B101  # evidence is tombstoned, never deleted
        return existing
    refusal = NOT_EVIDENCE.get(card.kind)
    if refusal:
        raise HTTPException(HTTPStatus.CONFLICT, refusal)
    require_postable(inv)
    data = (card.body or "").encode("utf-8")
    if not data.strip():
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "The card is empty, so there is nothing to keep as evidence"
        )
    key, digest = _store(db, inv, data, TEXT_MIME)
    ev = Evidence(
        investigation_id=inv.id,
        card_id=card.id,
        kind=EvidenceKind.TEXT,
        storage_key=key,
        sha256=digest,
        size=len(data),
        mime=TEXT_MIME_UTF8,
        raw_text=card.body,
        caption=caption,
        uploaded_by=p.id,
        evidence_type=guess_evidence_type(None, TEXT_MIME, card.body, card.kind),
    )
    db.add(ev)
    db.flush()
    card.evidence_id = ev.id
    if card.kind == CardKind.NOTE:
        card.kind = CardKind.EXCERPT
    audit(
        db,
        p,
        "evidence.created",
        target_type="evidence",
        target_id=ev.id,
        sha256=digest,
        size=len(data),
        investigation_id=inv.id,
    )
    touch(db, inv, "evidence", evidence_id=ev.id)
    return ev


def upload_evidence(db: Session, p: Principal, inv: Investigation, upload: Upload) -> tuple[Evidence, Card]:
    """Store an uploaded file as evidence behind a new image or file card. Text files keep their
    text, so the card gets chips and can make events.

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    require_postable(inv)
    mime = upload.mime or mimetypes.guess_type(upload.filename)[0] or DEFAULT_MIME
    is_image = mime.startswith(IMAGE_MIME_PREFIX)
    raw_text = _readable_text(upload, mime)
    key, digest = _store(db, inv, upload.data, mime)
    card = Card(
        investigation_id=inv.id,
        kind=CardKind.IMAGE if is_image else CardKind.FILE,
        author_id=p.id,
        author_role=author_role(p, inv),
        body=upload.body or upload.caption or "",
        meta={"filename": upload.filename},
    )
    db.add(card)
    db.flush()
    ev = Evidence(
        investigation_id=inv.id,
        card_id=card.id,
        kind=EvidenceKind.IMAGE if is_image else EvidenceKind.FILE,
        storage_key=key,
        sha256=digest,
        size=len(upload.data),
        mime=mime,
        filename=upload.filename[:FILENAME_MAX_CHARS],
        raw_text=raw_text,
        caption=upload.caption,
        uploaded_by=p.id,
        evidence_type=guess_evidence_type(upload.filename, mime, raw_text),
    )
    db.add(ev)
    db.flush()
    card.evidence_id = ev.id
    extract_card(db, card, inv.workspace_id)
    ensure_member(db, inv, p)
    audit(
        db,
        p,
        "evidence.created",
        target_type="evidence",
        target_id=ev.id,
        sha256=digest,
        size=len(upload.data),
        filename=upload.filename,
        investigation_id=inv.id,
    )
    touch(db, inv, "card", card_id=card.id)
    return ev, card


def _readable_text(upload: Upload, mime: str) -> str | None:
    """The upload's text, for text files and mail that decode as UTF-8."""
    is_text = (
        mime.startswith(TEXT_MIME_PREFIX) or mime == EMAIL_MIME or upload.filename.lower().endswith(TEXT_EXTENSIONS)
    )
    if not is_text:
        return None
    try:
        return upload.data.decode("utf-8")[:RAW_TEXT_MAX_CHARS]
    except UnicodeDecodeError:
        return None


# ---- editing evidence ---------------------------------------------------------------------


def update_evidence(
    db: Session, p: Principal, inv: Investigation, ev: Evidence, **changes: Unpack[EvidenceChanges]
) -> None:
    """Edit a piece of evidence: its caption (the team or the Intel lead), its type (the team or
    Intel), or whether management may see it (the Intel lead).

    Raises:
        HTTPException: 403 when the caller may not make a change; 409 when the board is closed
            (caption and type) or the evidence is tombstoned (management mark); 422 for an
            unknown evidence type.
    """
    caption = changes.get("caption")
    if caption is not None:
        require(p.in_workspace(inv.workspace_id) or p.is_intel_lead, "Only the team or the Intel lead edits captions")
        require_postable(inv)  # a closed board's content is read-only
        ev.caption = caption[:CAPTION_MAX_CHARS]
    evidence_type = changes.get("evidence_type")
    if evidence_type is not None:
        _set_type(p, inv, ev, evidence_type)
    visible = changes.get("management_visible")
    if visible is not None:
        _set_management_visible(db, p, ev, visible)
    touch(db, inv, "evidence", evidence_id=ev.id)


def _set_type(p: Principal, inv: Investigation, ev: Evidence, evidence_type: str) -> None:
    require(p.in_workspace(inv.workspace_id) or p.is_intel, "Only the team or Intel sets the evidence type")
    require_postable(inv)
    if evidence_type not in EVIDENCE_TYPES:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, f"The evidence type must be one of {', '.join(EVIDENCE_TYPES)}"
        )
    ev.evidence_type = evidence_type


def _set_management_visible(db: Session, p: Principal, ev: Evidence, visible: bool) -> None:
    require(p.is_intel_lead, "Only the Intel lead marks evidence management-visible")
    if ev.tombstoned_at:
        raise HTTPException(HTTPStatus.CONFLICT, "Tombstoned evidence cannot be shown")
    ev.management_visible = visible
    audit(db, p, "evidence.management_visible", target_type="evidence", target_id=ev.id, value=visible)


def tombstone_evidence(db: Session, p: Principal, inv: Investigation, ev: Evidence, *, reason: str) -> None:
    """Tombstone evidence: drop its bytes and text and blank its card (with the card's edit
    history), keeping the hash and the audit trail. Tombstoning twice does nothing.

    Raises:
        HTTPException: 409 under legal hold (the organization's or the board's); 422 without a
            reason.
    """
    org = db.get(Organization, inv.org_id)
    if (org and org.legal_hold) or inv.legal_hold:
        raise HTTPException(HTTPStatus.CONFLICT, "Legal hold is in effect; evidence cannot be tombstoned")
    if ev.tombstoned_at:
        return
    if not reason.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "A reason is required")
    ev.tombstoned_at = utcnow()
    ev.tombstoned_by = p.id
    ev.tombstone_reason = reason
    ev.raw_text = None
    ev.management_visible = False
    _blank_card(db, ev)
    audit(
        db,
        p,
        TOMBSTONED,
        target_type="evidence",
        target_id=ev.id,
        reason=reason,
        sha256=ev.sha256,
        object_locked=None,  # known once the bytes are deleted, after the commit
        investigation_id=inv.id,
    )
    touch(db, inv, "evidence", evidence_id=ev.id)


def delete_tombstoned_object(db: Session, ev: Evidence) -> None:
    """Delete tombstoned evidence's stored bytes once the tombstone is committed, and record on
    its audit entry whether object lock kept them (committed).

    Deleted before the commit, the bytes were gone when the commit then failed, though the evidence
    stayed live (DEV.md quirk 16). Now a delete that fails leaves bytes nothing serves (a tombstoned
    item's download is 410), and tombstoning the item again deletes them.
    """
    if not ev.tombstoned_at:
        return
    locked = _delete_object(ev)
    entry = db.scalar(
        select(AuditLog)
        .where(AuditLog.action == TOMBSTONED, AuditLog.target_id == ev.id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(1)
    )
    if entry is not None and entry.detail.get("object_locked") is not locked:
        entry.detail = {**entry.detail, "object_locked": locked}
        db.commit()


def _delete_object(ev: Evidence) -> bool:
    """Delete the evidence's stored bytes; returns whether object lock kept them."""
    return _delete_key(ev.storage_key) if ev.storage_key else False


def _delete_key(key: str) -> bool:
    """Delete the bytes stored at `key`; returns whether object lock kept them."""
    try:
        get_storage().delete(key)
    except StorageLocked:
        return True  # object lock keeps the bytes until retention ends; the app never serves them
    return False


def _blank_card(db: Session, ev: Evidence) -> None:
    """Clear the evidence's card: its text, its chips, and the earlier texts of its edit history
    (a note edited before it was made evidence), which may hold what the tombstone removes."""
    card = db.get(Card, ev.card_id) if ev.card_id else None
    if card:
        card.body = ""
        card.meta = {**(card.meta or {}), "tombstoned": True}
        db.execute(delete(ObservableMention).where(ObservableMention.card_id == card.id))
        delete_history(db, card)


# ---- evidence type ------------------------------------------------------------------------

# Only the start of the text is read to guess the type.
GUESS_TEXT_CHARS: Final = 4000
MIN_EMAIL_HEADERS: Final = 2
PCAP_EXTENSIONS: Final = (".pcap", ".pcapng", ".cap")
EMAIL_EXTENSIONS: Final = (".eml", ".msg")
LOG_EXTENSIONS: Final = (".log", ".txt", ".csv", ".json", ".evtx")
_RE_EMAIL_HEADERS = re.compile(r"(?mi)^(from|to|subject|message-id|received|return-path):")
_RE_QUERY = re.compile(
    r"(index=|sourcetype=|\| stats|\| where|SecurityEvent\s*\||DeviceProcessEvents|event\.code:|process where)"
)
_RE_EDR = re.compile(
    r"(?i)\b(sysmon|crowdstrike|falcon|defender|sentinelone|carbon black|edr|EventID=1\b|ParentImage=)"
)
_RE_LOGLINE = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")


@dataclass(frozen=True)
class _Clues:
    """What the type is guessed from: the lowercased file name and MIME type, and the text's start."""

    name: str
    mime: str
    text: str


# In order; the first rule that matches names the type.
_TYPE_RULES: Final[tuple[tuple[EvidenceType, Callable[[_Clues], bool]], ...]] = (
    (EvidenceType.SCREENSHOT, lambda c: c.mime.startswith(IMAGE_MIME_PREFIX)),
    (EvidenceType.PCAP, lambda c: c.name.endswith(PCAP_EXTENSIONS) or c.mime == PCAP_MIME),
    (
        EvidenceType.EMAIL,
        lambda c: c.name.endswith(EMAIL_EXTENSIONS)
        or c.mime == EMAIL_MIME
        or len(_RE_EMAIL_HEADERS.findall(c.text)) >= MIN_EMAIL_HEADERS,
    ),
    (EvidenceType.SIEM_QUERY, lambda c: bool(_RE_QUERY.search(c.text))),
    (EvidenceType.EDR, lambda c: bool(_RE_EDR.search(c.text))),
    (EvidenceType.LOG, lambda c: c.name.endswith(LOG_EXTENSIONS) or bool(_RE_LOGLINE.search(c.text))),
    (EvidenceType.NOTE, lambda c: not c.name and bool(c.text)),
)


def guess_evidence_type(filename: str | None, mime: str | None, text: str | None, card_kind: str | None = None) -> str:
    """Guess what a piece of evidence is from its file name, MIME type and text; a query card's
    text is always a SIEM query. Anything unrecognized is a file."""
    if card_kind == CardKind.QUERY:
        return EvidenceType.SIEM_QUERY
    clues = _Clues(name=(filename or "").lower(), mime=(mime or "").lower(), text=(text or "")[:GUESS_TEXT_CHARS])
    return next((kind for kind, matches in _TYPE_RULES if matches(clues)), EvidenceType.FILE)
