"""Relations between two observables in one workspace: a domain that resolves to an address, a
process that started another, an archive that contains a file, or two values related some other
way. People record them from a board or the mind map; an asset list records the name it lists
for an address. A relation joining values on two boards connects those boards on the mind map."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.locks import lock_and_reload
from ..core.principal import Principal
from ..core.scoping import team_evidence
from .models import RELATION_VERBS, Observable, ObservableRelation

# A relation's note is cut to this many characters.
RELATION_NOTE_MAX_CHARS: Final = 2000


@dataclass(frozen=True)
class NewRelation:
    """A relation to record: `source` --verb--> `target`, with the evidence for it."""

    source: Observable
    target: Observable
    verb: str
    evidence_ids: Sequence[str] = ()
    note: str = ""
    # recording it again replaces the note; an import sets its own note only on a relation it makes
    replace_note: bool = True


def _checked(db: Session, rel: NewRelation) -> tuple[list[str], str]:
    """The relation's evidence (once each) and its note cut to size, after checking what it relates.

    Raises:
        HTTPException: 422 for an unknown verb, two observables that are the same or in
            different workspaces, or evidence that isn't live on the workspace's boards.
    """
    a, b = rel.source, rel.target
    if rel.verb not in RELATION_VERBS:
        raise HTTPException(422, f"The relation must be one of {', '.join(RELATION_VERBS)}")
    if a.workspace_id != b.workspace_id or a.id == b.id:
        raise HTTPException(422, "Relate two different observables in one workspace")
    evidence = list(dict.fromkeys(rel.evidence_ids))
    if set(evidence) - team_evidence(db, a.workspace_id, evidence):
        raise HTTPException(422, "Evidence must come from this team's boards")
    return evidence, (rel.note or "").strip()[:RELATION_NOTE_MAX_CHARS]


def _add_to(db: Session, r: ObservableRelation, evidence: list[str], note: str) -> None:
    """Add evidence to a relation already recorded, and replace its note with `note` unless empty."""
    if evidence:
        lock_and_reload(db, r)  # its evidence list is read and written back: one change at a time
        r.evidence_ids = sorted(set(r.evidence_ids or []) | set(evidence))
    if note:
        r.note = note


def add_relation(db: Session, p: Principal, rel: NewRelation) -> ObservableRelation:
    """Record a relation, or add evidence (and a new note) to the one already recorded. The
    note is cut to RELATION_NOTE_MAX_CHARS.

    Raises:
        HTTPException: 422 for an unknown verb, two observables that are the same or in
            different workspaces, or evidence that isn't live on the workspace's boards.
    """
    evidence, note = _checked(db, rel)
    a, b = rel.source, rel.target
    r = db.scalar(
        select(ObservableRelation).where(
            ObservableRelation.from_id == a.id, ObservableRelation.to_id == b.id, ObservableRelation.verb == rel.verb
        )
    )
    if r is not None:
        _add_to(db, r, evidence, note if rel.replace_note else "")
        return r
    r = ObservableRelation(
        workspace_id=a.workspace_id,
        from_id=a.id,
        to_id=b.id,
        verb=rel.verb,
        evidence_ids=evidence,
        note=note,
        created_by=p.id if p.is_user else None,
    )
    db.add(r)
    db.flush()
    return r
