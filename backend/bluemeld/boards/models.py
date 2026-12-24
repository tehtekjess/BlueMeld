"""boards: investigations, cards, evidence, techniques, events, links, remediations.

Observables (formerly entities) live in `observables/models.py`; systems in `environment/models.py`."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import BigInteger, Boolean, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class InvestigationStatus(StrEnum):
    """An investigation's lifecycle: a draft (from intake) waits for the team to open it, and is seen as
    any board is; merged ones point at their survivor."""

    DRAFT = "draft"
    OPEN = "open"
    CLOSED = "closed"
    MERGED = "merged"


class Origin(StrEnum):
    """Why an investigation was opened: something seen, or an idea to test."""

    OBSERVATION = "observation"
    HYPOTHESIS = "hypothesis"


class CardKind(StrEnum):
    """What a stream card is. The last five are written by other cells or by BlueMeld, not by the team."""

    NOTE = "note"
    EXCERPT = "excerpt"
    QUERY = "query"
    IMAGE = "image"
    FILE = "file"
    EVENT = "event"
    HYPOTHESIS = "hypothesis"
    CHECK = "check"
    INTEL = "intel"
    MANAGEMENT = "management"
    GOLD = "gold"
    COACH = "coach"
    SYSTEM = "system"


class CheckOutcome(StrEnum):
    """What came of a check: the search found nothing, or it couldn't be run."""

    NOTHING_FOUND = "nothing_found"
    COULD_NOT_CHECK = "could_not_check"


class CheckReason(StrEnum):
    """Why a check couldn't be run."""

    NO_DATA = "no_data"
    NO_TELEMETRY = "no_telemetry"
    NO_ACCESS = "no_access"
    OTHER = "other"


class AuthorRole(StrEnum):
    """In what capacity a card's author wrote it; the stream labels and styles cards by it."""

    INVESTIGATOR = "investigator"
    INTEL = "intel"
    GOLD = "gold"
    MANAGEMENT = "management"
    INTEGRATION = "integration"
    COACH = "coach"
    SYSTEM = "system"


class EventKind(StrEnum):
    """What happened in a timeline event; the replay and the keyframes group events by it."""

    DELIVERY = "delivery"
    CONNECTION = "connection"
    EXECUTION = "execution"
    AUTH = "auth"
    PERSISTENCE = "persistence"
    CREDENTIAL = "credential"
    MOVEMENT = "movement"
    DISCOVERY = "discovery"
    EXFIL = "exfil"
    CONTAINMENT = "containment"
    OTHER = "other"


class CreatedVia(StrEnum):
    """How a timeline event was made: by hand, from a card, from a tag, or by another part of BlueMeld."""

    MANUAL = "manual"
    CARD = "card"
    TAG = "tag"
    CONTAINMENT = "containment"
    INTAKE = "intake"
    SEED = "seed"


class EvidenceKind(StrEnum):
    """How evidence is stored: a promoted card's text, an image, or any other file."""

    TEXT = "text"
    IMAGE = "image"
    FILE = "file"


class EvidenceType(StrEnum):
    """What a piece of evidence is; guessed from the upload and editable."""

    LOG = "log"
    SCREENSHOT = "screenshot"
    PCAP = "pcap"
    EDR = "edr"
    EMAIL = "email"
    SIEM_QUERY = "siem_query"
    FILE = "file"
    NOTE = "note"


class Precision(StrEnum):
    """How precisely an event's time is known."""

    SECOND = "second"
    MINUTE = "minute"
    HOUR = "hour"
    DAY = "day"
    UNKNOWN = "unknown"


class LinkRelation(StrEnum):
    """How two investigations are linked."""

    RELATED = "related"
    SAME_CAMPAIGN = "same_campaign"
    DUPLICATE_OF = "duplicate_of"


class Confidence(StrEnum):
    """A three-step confidence, used by techniques and TTP reports."""

    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


STATUSES: Final = tuple(InvestigationStatus)
EDITABLE_STATUSES: Final = (InvestigationStatus.DRAFT, InvestigationStatus.OPEN)
# A merged or closed board's content (cards, events, observables, evidence) is read-only.
READ_ONLY_STATUSES: Final = frozenset({InvestigationStatus.MERGED, InvestigationStatus.CLOSED})
# Boards that still count for deconfliction and adjacency: everything but merged ones.
LIVE_STATUSES: Final = (InvestigationStatus.DRAFT, InvestigationStatus.OPEN, InvestigationStatus.CLOSED)
# Boards a lead can close.
CLOSABLE_STATUSES: Final = frozenset({InvestigationStatus.OPEN, InvestigationStatus.DRAFT})
ORIGINS: Final = tuple(Origin)
CARD_KINDS: Final = tuple(CardKind)
# What the team posts by hand; any other kind it asks for is posted as a note.
TEAM_CARD_KINDS: Final = frozenset({CardKind.NOTE, CardKind.EXCERPT, CardKind.QUERY})
# The kinds the team writes (the others are other cells' or BlueMeld's): a lead deletes any card of
# these kinds a team member wrote (SPEC 2.2).
TEAM_WRITTEN_KINDS: Final = frozenset(
    {
        CardKind.NOTE,
        CardKind.EXCERPT,
        CardKind.QUERY,
        CardKind.IMAGE,
        CardKind.FILE,
        CardKind.EVENT,
        CardKind.HYPOTHESIS,
        CardKind.CHECK,
    }
)
EVENT_KINDS: Final = tuple(EventKind)
EVIDENCE_TYPES: Final = tuple(EvidenceType)
PRECISIONS: Final = tuple(Precision)
LINK_RELATIONS: Final = tuple(LinkRelation)
CONFIDENCE: Final = tuple(Confidence)


class Investigation(Base):
    """Where ambiguity lives: notes, queries, evidence, observables, hypotheses, events. It is
    never submitted; the TTP reports it generates are."""

    __tablename__ = "investigations"
    __table_args__ = (
        UniqueConstraint("workspace_id", "number"),
        # One board per bulletin and workspace (migration 0006); boards without a bulletin are NULL.
        Index("ix_investigations_workspace_bulletin", "workspace_id", "bulletin_id", unique=True),
    )
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("inv"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)  # draft | open | closed | merged
    title: Mapped[str] = mapped_column(String(300))
    summary: Mapped[str] = mapped_column(Text, default="")
    management_summary: Mapped[str] = mapped_column(Text, default="")
    assessment: Mapped[str] = mapped_column(Text, default="")
    assessment_confidence: Mapped[str | None] = mapped_column(String(10), nullable=True)
    origin: Mapped[str] = mapped_column(String(20), default="observation")  # observation | hypothesis
    origin_detail: Mapped[str | None] = mapped_column(String(40), nullable=True)  # alert, bulletin, intake, gold_tip...
    bulletin_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    opened_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    opened_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    last_activity_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    merged_into_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    legal_hold: Mapped[bool] = mapped_column(Boolean, default=False)
    legal_hold_by: Mapped[str | None] = mapped_column(String(40), nullable=True)  # who placed the hold
    legal_hold_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    external_ref: Mapped[str | None] = mapped_column(String(200), nullable=True)


class InvestigationMember(Base):
    """A person working on an investigation; the board lists them as its members."""

    __tablename__ = "investigation_members"
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    added_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Hypothesis(Base):
    """An idea the team is testing on a board; the newest one is shown in the board's header."""

    __tablename__ = "hypotheses"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("hyp"))
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    tactic: Mapped[str | None] = mapped_column(String(80), nullable=True)
    attack_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    author_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Card(Base):
    """One item in a board's stream: a note, an excerpt, a file, or a card written by BlueMeld.

    A card is locked by whoever is editing it, for `card_locks.CARD_LOCK_SECONDS` at a time. Deleted
    cards keep their row with `deleted_at` set. Each editing session's earlier text is a
    `CardRevision` (`history`); `revision_count` says how many the card has.
    """

    __tablename__ = "cards"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("crd"))
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="note")
    author_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    author_role: Mapped[str] = mapped_column(String(20), default="investigator")
    body: Mapped[str] = mapped_column(Text, default="")
    evidence_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    event_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    reply_to_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    ttp_report_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)  # anchored comment
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    tags: Mapped[list[str]] = mapped_column(JSONType, default=list)
    meta: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    locked_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # The edit lock was taken afresh and the text has not changed since: its next change keeps the
    # text before it as a revision.
    revision_due: Mapped[bool] = mapped_column(Boolean, default=False)
    revision_count: Mapped[int] = mapped_column(Integer, default=0)
    # The lock is the one its author took when posting the card, which the composer goes on writing
    # under: its saves are not edits, until a lock call (the card editor) begins an editing session.
    posting_lock: Mapped[bool] = mapped_column(Boolean, default=False)


class CardRevision(Base):
    """A card's text before an editing session changed it, with who edited it and when: one per
    session, never one per autosave (`history`).

    The card is a plain column, with no foreign key, so nothing that removes a card takes its history
    (a deleted card keeps it). The history belongs to the card's board: it moves with the card in a
    merge, and goes with the board.
    """

    __tablename__ = "card_revisions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("crev"))
    card_id: Mapped[str] = mapped_column(String(40), index=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    body: Mapped[str] = mapped_column(Text, default="")
    edited_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    edited_by_name: Mapped[str] = mapped_column(String(200), default="")  # as shown when they edited it
    edited_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Evidence(Base):
    """A stored, hashed object behind a card. It is tombstoned, never deleted: a tombstone drops the
    bytes and the text but keeps the hash and the audit trail."""

    __tablename__ = "evidence"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("ev"))
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    card_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    kind: Mapped[str] = mapped_column(String(10))  # text | image | file
    evidence_type: Mapped[str] = mapped_column(String(12), default="file")  # EVIDENCE_TYPES; guessed, editable
    storage_key: Mapped[str | None] = mapped_column(String(300), nullable=True)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    size: Mapped[int] = mapped_column(BigInteger)
    mime: Mapped[str] = mapped_column(String(120), default="application/octet-stream")
    filename: Mapped[str | None] = mapped_column(String(300), nullable=True)
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    caption: Mapped[str] = mapped_column(Text, default="")
    uploaded_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    tombstoned_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    tombstoned_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    tombstone_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    management_visible: Mapped[bool] = mapped_column(Boolean, default=False)


class Tactic(Base):
    """An ATT&CK tactic (a column of the matrix), loaded from the bundled catalog."""

    __tablename__ = "tactics"
    id: Mapped[str] = mapped_column(String(20), primary_key=True)  # TA0001
    shortname: Mapped[str] = mapped_column(String(60), unique=True)  # initial-access
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    order: Mapped[int] = mapped_column(Integer, default=0)


class Technique(Base):
    """An ATT&CK technique or sub-technique from the bundled catalog, with a plain-language gloss."""

    __tablename__ = "techniques"
    attack_id: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    tactics: Mapped[list[str]] = mapped_column(JSONType, default=list)  # shortnames
    is_subtechnique: Mapped[bool] = mapped_column(Boolean, default=False)
    parent_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    description: Mapped[str] = mapped_column(Text, default="")
    detection: Mapped[str] = mapped_column(Text, default="")
    gloss: Mapped[str] = mapped_column(String(300), default="")  # one-line plain-language gloss
    url: Mapped[str] = mapped_column(String(300), default="")
    attack_version: Mapped[str] = mapped_column(String(20), default="bundled")


class InvestigationLink(Base):
    """A directed link between two investigations; `duplicate_of` records a merge and is permanent."""

    __tablename__ = "investigation_links"
    __table_args__ = (UniqueConstraint("from_id", "to_id", "relation"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    from_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    to_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    relation: Mapped[str] = mapped_column(String(20))
    note: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_by_kind: Mapped[str] = mapped_column(String(10), default="user")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Event(Base):
    """A timestamped fact inside one investigation, supported by observables and evidence.
    Events carry no technique: characterizing behavior is what a TTP report does."""

    __tablename__ = "events"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("evt"))
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    occurred_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    precision: Mapped[str] = mapped_column(String(10), default="second")
    kind: Mapped[str] = mapped_column(String(20), default="other")
    source_system_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    target_system_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    principal_observable_id: Mapped[str | None] = mapped_column(String(40), nullable=True)  # user or process
    observable_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    evidence_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    description_analyst: Mapped[str] = mapped_column(Text, default="")
    description_management: Mapped[str | None] = mapped_column(Text, nullable=True)
    confidence: Mapped[str] = mapped_column(String(10), default="medium")
    created_via: Mapped[str] = mapped_column(
        String(20), default="manual"
    )  # manual | card | tag | containment | intake | seed
    card_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    action_request_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # The systems an executed action cut off when it was carried out (none: an empty list); null for an
    # event a person recorded, which is read from its ends (`environment.containment.cut_off`).
    contained_system_ids: Mapped[list[str] | None] = mapped_column(JSONType, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Remediation(Base):
    """Something to fix after an investigation, aimed at an observable, a system, or free text."""

    __tablename__ = "remediations"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("rem"))
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    target_observable_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_system_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_text: Mapped[str] = mapped_column(String(500), default="")
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
