"""The close-out package's records (`closeout.py`): the timeline, the evidence index, and the action
and audit logs, each written straight into its file in the zip.

Rows are read a chunk at a time (their ids first, in the file's order, then `CHUNK_ROWS` rows at once),
so memory holds one chunk, never a whole table. Each row names its team and board through a join in
its own query, so a board made while the package is built is named like any other.

CSV files are UTF-8 with a byte-order mark, so spreadsheet programs read their accents right, and each
row ends in a line feed, so line tools such as grep read them. A cell a spreadsheet would run as a
formula (one starting with =, +, -, @, a tab or a carriage return) starts with an apostrophe: the
values come from the incident, and some are the attacker's own text.
"""

from __future__ import annotations

import csv
import json
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Any, Final, Protocol, TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..actions.authority import AUTHORITY_VIA
from ..actions.models import ActionRequest, ActionType
from ..actions.trail import label
from ..boards.models import Event, Evidence, Investigation
from ..core.audit import audit
from ..core.models import ApiClient, AuditLog, Workspace
from ..core.principal import Principal
from ..reports.assemble import event_dict, load_event_context
from ..serialize import iso, names_for
from ..storage import IntegrityError, missing_object, read_verified

CSV_ENCODING: Final = "utf-8-sig"
CSV_ROW_END: Final = "\n"
# Rows read from the database at once.
CHUNK_ROWS: Final = 1000
# A spreadsheet runs a cell that starts with one of these as a formula.
FORMULA_STARTS: Final = ("=", "+", "-", "@", "\t", "\r")
FORMULA_GUARD: Final = "'"
YES: Final = "yes"
NO: Final = "no"
# What finds a hash mismatch, as its audit entry names it (a download's names none).
MISMATCH_FINDER: Final = "close-out"

TIMELINE_HEADER: Final = (
    "time",
    "precision",
    "team",
    "board",
    "board_title",
    "kind",
    "source_system",
    "target_system",
    "principal",
    "description_analyst",
    "description_management",
    "confidence",
    "made_via",
    "recorded_by",
    "action_request_id",
)
EVIDENCE_HEADER: Final = (
    "evidence_id",
    "team",
    "board",
    "board_title",
    "original_name",
    "caption",
    "type",
    "kind",
    "size_bytes",
    "sha256",
    "added_by",
    "added_at",
    "management_visible",
    "tombstoned_at",
    "tombstoned_by",
    "tombstone_reason",
    "file",
)
ACTION_HEADER: Final = (
    "request_id",
    "team",
    "board",
    "board_title",
    "action",
    "target",
    "urgency",
    "status",
    "executor_group",
    "raised_by",
    "raised_at",
    "endorsed_by",
    "endorsed_at",
    "intel_note",
    "decided_by",
    "decided_at",
    "decision_note",
    "approved_scope",
    "authority_kind",
    "authority_by",
    "authority_via",
    "authority_reference",
    "authority_at",
    "executed_by",
    "executed_at",
    "outcome",
)
# The authority's parts, in the action log's column order (`actions/authority.Authority`).
AUTHORITY_PARTS: Final = ("kind", "by", "via", "ref", "at")
AUDIT_HEADER: Final = (
    "entry_id",
    "time",
    "actor",
    "actor_kind",
    "actor_id",
    "action",
    "target_type",
    "target_id",
    "detail",
)

Cell = str | int | None
BoardCells = tuple[str, str, str]  # team, board ("#3"), board title
IdT = TypeVar("IdT", str, int)
# A row that lives on a board: what `_on_boards` reads with its board.
OnBoardT = TypeVar("OnBoardT", Event, Evidence, ActionRequest)


class FileCheck(StrEnum):
    """What reading a piece of evidence's stored file back found (`evidence-index.csv`)."""

    VERIFIED = "verified"  # read back, and its SHA-256 matches the one taken on arrival
    MISSING = "missing"  # no file is stored under its key (or it has no key)
    UNREADABLE = "unreadable"  # the store refused or failed to return it; a later try may pass
    HASH_MISMATCH = "hash mismatch"  # read back, and its SHA-256 differs
    TOMBSTONED = "tombstoned"  # deliberately removed: only its hash and audit trail are kept


class TextOut(Protocol):
    """Where a file's text goes: what `csv.writer` writes to."""

    def write(self, text: str, /) -> int:
        """Write `text`; returns how many characters were written."""


@dataclass(frozen=True)
class EvidenceChecks:
    """How many evidence items the index lists, and what reading their files back found."""

    items: int
    checks: Mapping[FileCheck, int]


def _cell(value: Cell) -> str:
    """A CSV cell: blank for None, and guarded when a spreadsheet would run it as a formula."""
    text = "" if value is None else str(value)
    return FORMULA_GUARD + text if text.startswith(FORMULA_STARTS) else text


class GuardedCsv:
    """A CSV file whose cells are guarded (see the module docstring), header first."""

    def __init__(self, out: TextOut, header: Sequence[str]) -> None:
        self._writer = csv.writer(out, lineterminator=CSV_ROW_END)
        self._writer.writerow(header)

    def row(self, cells: Sequence[Cell]) -> None:
        """Write one row."""
        self._writer.writerow([_cell(v) for v in cells])


def _chunks(ids: Sequence[IdT]) -> Iterator[Sequence[IdT]]:
    for start in range(0, len(ids), CHUNK_ROWS):
        yield ids[start : start + CHUNK_ROWS]


def _on_boards(db: Session, model: type[OnBoardT], ids: Sequence[str]) -> Iterator[list[tuple[OnBoardT, BoardCells]]]:
    """The rows of `model` with these ids, a chunk at a time and in the ids' order, each with its board's
    cells, read through a join in the chunk's own query; a row deleted since its id was read is left out."""
    for chunk in _chunks(ids):
        stmt = (
            select(model, Workspace.name, Investigation.number, Investigation.title)
            .join(Investigation, Investigation.id == model.investigation_id)
            .join(Workspace, Workspace.id == Investigation.workspace_id)
            .where(model.id.in_(chunk))
        )
        rows = {row.id: (row, (team, f"#{number}", title)) for row, team, number, title in db.execute(stmt)}
        yield [rows[i] for i in chunk if i in rows]


def _yes_no(value: bool) -> str:
    return YES if value else NO


# ---- timeline ---------------------------------------------------------------------------------


def _ref_field(ref: Mapping[str, Any] | None, key: str) -> str | None:
    """One field of a system's or observable's reference; None when the event names none."""
    return str(ref[key]) if ref else None


def _timeline_row(d: Mapping[str, Any], board: BoardCells) -> list[Cell]:
    return [
        d["occurred_at"],
        d["precision"],
        *board,
        d["kind"],
        _ref_field(d["source"], "label"),
        _ref_field(d["target"], "label"),
        _ref_field(d["principal"], "value"),
        d["description_analyst"],
        d["description_management"],
        d["confidence"],
        d["created_via"],
        d["created_by_name"],
        d["action_request_id"],
    ]


def write_timeline(db: Session, org_id: str, out: TextOut) -> int:
    """Every event on every board of every team, in time order with unknown times last, as every
    timeline orders them (`reports.assemble.sort_events`); returns how many events it holds."""
    ids = db.scalars(
        select(Event.id)
        .join(Investigation, Investigation.id == Event.investigation_id)
        .where(Investigation.org_id == org_id)
        .order_by(Event.occurred_at.is_(None), Event.occurred_at, Event.created_at, Event.id)
    ).all()
    file, written = GuardedCsv(out, TIMELINE_HEADER), 0
    for found in _on_boards(db, Event, ids):
        for row in _timeline_rows(db, found):
            file.row(row)
        written += len(found)
    return written


def _timeline_rows(db: Session, found: Sequence[tuple[Event, BoardCells]]) -> list[list[Cell]]:
    """One chunk's rows, with the systems, observables and people its events name read at once."""
    events = [ev for ev, _ in found]
    systems, observables, cmap = load_event_context(db, events)
    names = names_for(db, (e.created_by for e in events))
    return [_timeline_row(event_dict(ev, systems, observables, cmap, names=names), board) for ev, board in found]


# ---- evidence index ---------------------------------------------------------------------------


def check_file(ev: Evidence) -> FileCheck:
    """Read the evidence's stored file back against the hash taken on arrival."""
    if ev.tombstoned_at:
        return FileCheck.TOMBSTONED
    if not ev.storage_key:
        return FileCheck.MISSING
    try:
        read_verified(ev.storage_key, ev.sha256)
    except IntegrityError:
        return FileCheck.HASH_MISMATCH
    except ValueError:  # a key outside the store: no file can be there
        return FileCheck.MISSING
    except OSError as exc:
        return FileCheck.MISSING if missing_object(exc) else FileCheck.UNREADABLE
    return FileCheck.VERIFIED


def _audit_mismatch(db: Session, actor: Principal | None, org_id: str, ev: Evidence) -> None:
    """Audit a hash mismatch and commit it at once, as a download that finds one does (SPEC 4.9),
    so the finding is kept even when the package then fails."""
    detail: dict[str, str] = {"investigation_id": ev.investigation_id, "found_by": MISMATCH_FINDER}
    if actor is None:
        detail["org_id"] = org_id
    audit(db, actor, "evidence.hash_mismatch", target_type="evidence", target_id=ev.id, **detail)
    db.commit()


def _evidence_row(ev: Evidence, board: BoardCells, names: Mapping[str, str], check: FileCheck) -> list[Cell]:
    return [
        ev.id,
        *board,
        ev.filename,
        ev.caption,
        ev.evidence_type,
        ev.kind,
        ev.size,
        ev.sha256,
        names.get(ev.uploaded_by or ""),
        iso(ev.created_at),
        _yes_no(ev.management_visible),
        iso(ev.tombstoned_at),
        names.get(ev.tombstoned_by or ""),
        ev.tombstone_reason,
        check,
    ]


def write_evidence_index(db: Session, actor: Principal | None, org_id: str, out: TextOut) -> EvidenceChecks:
    """Every piece of evidence, oldest first, its stored file read back and checked (`FileCheck`),
    one file in memory at a time. A hash mismatch is audited and committed as it is found. The files
    themselves are not in the package."""
    ids = db.scalars(
        select(Evidence.id)
        .join(Investigation, Investigation.id == Evidence.investigation_id)
        .where(Investigation.org_id == org_id)
        .order_by(Evidence.created_at, Evidence.id)
    ).all()
    file, checks, written = GuardedCsv(out, EVIDENCE_HEADER), dict.fromkeys(FileCheck, 0), 0
    for found in _on_boards(db, Evidence, ids):
        names = names_for(db, [i for ev, _ in found for i in (ev.uploaded_by, ev.tombstoned_by)])
        for ev, board in found:
            check = check_file(ev)
            checks[check] += 1
            if check == FileCheck.HASH_MISMATCH:
                _audit_mismatch(db, actor, org_id, ev)
            file.row(_evidence_row(ev, board, names, check))
        written += len(found)
    return EvidenceChecks(items=written, checks=checks)


# ---- action log -------------------------------------------------------------------------------


def _authority_cells(auth: Mapping[str, Any] | None) -> list[Cell]:
    """The authority's kind, who gave it, how (in words), its reference, and when."""
    if not auth:
        return [None] * len(AUTHORITY_PARTS)
    parts = {k: auth.get(k) for k in AUTHORITY_PARTS}
    parts["via"] = AUTHORITY_VIA.get(parts["via"] or "", parts["via"])
    return [None if v is None else str(v) for v in parts.values()]


def _requests(db: Session, org_id: str) -> Iterator[tuple[ActionRequest, BoardCells, str]]:
    """Every action request, oldest first, a chunk at a time: the request, its board's cells, and its
    action's label."""
    ids = db.scalars(
        select(ActionRequest.id)
        .where(ActionRequest.org_id == org_id)
        .order_by(ActionRequest.raised_at, ActionRequest.id)
    ).all()
    types = {a.id: a for a in db.scalars(select(ActionType).where(ActionType.org_id == org_id)).all()}
    for found in _on_boards(db, ActionRequest, ids):
        for ar, board in found:
            yield ar, board, label(types.get(ar.action_type_id))


def _action_row(ar: ActionRequest, board: BoardCells, action: str, names: Mapping[str, str]) -> list[Cell]:
    return [
        ar.id,
        *board,
        action,
        ar.target,
        ar.urgency,
        ar.status,
        ar.executor_group,
        names.get(ar.raised_by or ""),
        iso(ar.raised_at),
        names.get(ar.endorsed_by or ""),
        iso(ar.endorsed_at),
        ar.intel_note,
        names.get(ar.decided_by or ""),
        iso(ar.decided_at),
        ar.decision_note,
        ar.approved_scope,
        *_authority_cells(ar.authority),
        names.get(ar.executed_by or ""),
        iso(ar.executed_at),
        ar.outcome,
    ]


def write_action_log(db: Session, org_id: str, out: TextOut) -> int:
    """Every action request, one row each, with its decisions, authority and outcome; returns how
    many requests it holds."""
    file, written = GuardedCsv(out, ACTION_HEADER), 0
    names: dict[str, str] = {}
    for ar, board, action in _requests(db, org_id):
        people = {i for i in (ar.raised_by, ar.endorsed_by, ar.decided_by, ar.executed_by) if i and i not in names}
        names.update(names_for(db, people))
        file.row(_action_row(ar, board, action, names))
        written += 1
    return written


def write_action_histories(db: Session, org_id: str, out: TextOut) -> None:
    """Each action request's board, action, target, status, authority and whole history, as one JSON
    array written item by item."""
    out.write("[")
    for n, (ar, board, action) in enumerate(_requests(db, org_id)):
        team, number, title = board
        item = {
            "request_id": ar.id,
            "team": team,
            "board": number,
            "board_title": title,
            "action": action,
            "target": ar.target,
            "status": ar.status,
            "authority": ar.authority,
            "history": ar.history or [],
        }
        out.write(("," if n else "") + "\n" + json.dumps(item, ensure_ascii=False))
    out.write("\n]\n")


# ---- audit log --------------------------------------------------------------------------------


def _audit_row(e: AuditLog, names: Mapping[str, str]) -> list[Cell]:
    return [
        e.id,
        iso(e.created_at),
        names.get(e.actor_id or "") or e.actor_kind,
        e.actor_kind,
        e.actor_id,
        e.action,
        e.target_type,
        e.target_id,
        json.dumps(e.detail or {}, sort_keys=True, ensure_ascii=False),
    ]


def write_audit_log(db: Session, org_id: str, out: TextOut) -> int:
    """The organization's whole audit log, oldest first, actors named (people first, then the
    organization's service accounts); returns how many entries it holds."""
    ids = db.scalars(select(AuditLog.id).where(AuditLog.org_id == org_id).order_by(AuditLog.id)).all()
    clients = {c.id: c.name for c in db.scalars(select(ApiClient).where(ApiClient.org_id == org_id)).all()}
    file, written = GuardedCsv(out, AUDIT_HEADER), 0
    for chunk in _chunks(ids):
        entries = db.scalars(select(AuditLog).where(AuditLog.id.in_(chunk)).order_by(AuditLog.id)).all()
        names = {**clients, **names_for(db, (e.actor_id for e in entries))}
        for e in entries:
            file.row(_audit_row(e, names))
        written += len(entries)
    return written
