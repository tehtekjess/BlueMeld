"""Intake: a draft board opened from any JSON payload an external system sends.

A small field mapping says where the title, summary, timestamp and observables are in the
payload (dotted paths). The payload itself is kept as the board's first card and its evidence.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from contextlib import suppress
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..boards import service as board_service
from ..boards.investigations import TEXT_MAX_CHARS
from ..boards.models import (
    AuthorRole,
    CardKind,
    CreatedVia,
    EventKind,
    Evidence,
    Investigation,
    InvestigationStatus,
    Origin,
)
from ..core.models import Workspace
from ..core.principal import Principal
from ..observables.models import Mark

MAX_RAW_CHARS: Final = 100_000
MAX_TITLE_CHARS: Final = 300
MAX_OBSERVABLES: Final = 200
DEFAULT_TITLE: Final = "Intake"
# Where each field is found when the mapping doesn't say; `entities` renames `observables`.
DEFAULT_PATHS: Final = {"title": "title", "summary": "summary", "timestamp": "timestamp"}


def dig(obj: object, path: str | None) -> object:
    """The value at a dotted path (`rule.name`, `hits.0.host`) in parsed JSON, or None."""
    if not path:
        return None
    cur = obj
    for part in path.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        elif isinstance(cur, list) and part.isdigit() and int(part) < len(cur):
            cur = cur[int(part)]
        else:
            return None
    return cur


def field_paths(mapping: Mapping[str, str]) -> dict[str, str]:
    """The payload path of each field: the defaults, overridden by `mapping`."""
    return {**DEFAULT_PATHS, "observables": mapping.get("entities", "observables"), **mapping}


def _confirm_entities(db: Session, p: Principal, inv: Investigation, *, ev: Evidence, entities: list[Any]) -> None:
    """Confirm each `{type|kind, value, subtype?, mark?}` entity; ones the board refuses are skipped."""
    for e in entities[:MAX_OBSERVABLES]:
        type_ = isinstance(e, dict) and (e.get("type") or e.get("kind"))
        if not type_ or not e.get("value"):
            continue
        with suppress(HTTPException):
            board_service.confirm_observable(
                db,
                p,
                inv,
                type_=type_,
                value=str(e["value"]),
                subtype=e.get("subtype"),
                mark=e.get("mark", Mark.OBSERVED),
                evidence_ids=[ev.id],
                deconflict=False,
            )


def _add_event(db: Session, p: Principal, inv: Investigation, ev: Evidence, *, occurred_at: object, title: str) -> None:
    """Put the payload's timestamp on the timeline; a timestamp the board can't read is skipped."""
    with suppress(HTTPException):
        board_service.create_event(
            db,
            p,
            inv,
            {
                "occurred_at": str(occurred_at),
                "kind": EventKind.OTHER,
                "description_analyst": title,
                "evidence_ids": [ev.id],
            },
            created_via=CreatedVia.INTAKE,
            allow_locked=True,
        )


def open_draft_board(
    db: Session,
    p: Principal,
    ws: Workspace,
    *,
    payload: dict[str, Any],
    mapping: Mapping[str, str],
    external_ref: str | None,
) -> Investigation:
    """Open a draft board from `payload`: title and summary from the mapped paths, the payload as
    an excerpt card and its evidence, the mapped observables confirmed, and an event at the
    mapped timestamp. The caller commits."""
    paths = field_paths(mapping)
    title = str(dig(payload, paths["title"]) or DEFAULT_TITLE)
    inv = board_service.create_investigation(
        db,
        p,
        ws,
        title[:MAX_TITLE_CHARS],
        origin=Origin.OBSERVATION,
        summary=str(dig(payload, paths["summary"]) or "")[:TEXT_MAX_CHARS],
        origin_detail="intake",
        status=InvestigationStatus.DRAFT,
        external_ref=external_ref,
    )
    raw = json.dumps(payload, indent=2, default=str)[:MAX_RAW_CHARS]
    card = board_service.post_card(
        db,
        p,
        inv,
        raw,
        kind=CardKind.EXCERPT,
        role=AuthorRole.INTEGRATION if p.is_client else None,
        meta={"type": "intake"},
    )
    ev = board_service.promote_evidence(db, p, inv, card, caption="Intake payload")
    entities = dig(payload, paths["observables"])
    if isinstance(entities, list):
        _confirm_entities(db, p, inv, ev=ev, entities=entities)
    occurred_at = dig(payload, paths["timestamp"])
    if occurred_at:
        _add_event(db, p, inv, ev, occurred_at=occurred_at, title=title)
    return inv
