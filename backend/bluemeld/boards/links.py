"""Links between boards: related, same campaign, or duplicate (a merge, which is permanent)."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.principal import Principal
from .guards import touch
from .models import LINK_RELATIONS, Investigation, InvestigationLink, LinkRelation

# Only consolidating two boards makes one a duplicate of the other.
DUPLICATE_BY_MERGE_MSG: Final = "A board becomes a duplicate only by consolidating it into the other board"


def _check_link(p: Principal, inv: Investigation, other: Investigation, relation: str) -> None:
    if relation not in LINK_RELATIONS:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"The relation must be one of {', '.join(LINK_RELATIONS)}")
    if other.id == inv.id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "A board cannot be linked to itself")
    if other.org_id != inv.org_id:
        raise HTTPException(HTTPStatus.NOT_FOUND, "The investigation was not found")
    if relation == LinkRelation.DUPLICATE_OF and not _may_mark_duplicate(p, inv):
        raise HTTPException(HTTPStatus.FORBIDDEN, "Only a lead or Intel can mark a duplicate")


def _may_mark_duplicate(p: Principal, inv: Investigation) -> bool:
    return p.is_intel or p.is_lead(inv.workspace_id)


def add_link(
    db: Session, p: Principal, inv: Investigation, other: Investigation, *, relation: str, note: str = ""
) -> InvestigationLink:
    """Link the board to another one (related, or same campaign); an existing link with the same
    relation is returned as is. A `duplicate_of` link is left only by a merge (`record_merge_link`).

    Raises:
        HTTPException: 422 for an unknown relation, `duplicate_of`, or a link to itself; 404 for a
            board in another organization.
    """
    if relation == LinkRelation.DUPLICATE_OF:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, DUPLICATE_BY_MERGE_MSG)
    return _link(db, p, inv, other, relation=relation, note=note)


def record_merge_link(
    db: Session, p: Principal, dup: Investigation, survivor: Investigation, *, note: str = ""
) -> InvestigationLink:
    """The permanent `duplicate_of` link a merge leaves from the duplicate to its survivor.

    Raises:
        HTTPException: 404 for a board in another organization; 403 when someone other than a lead
            or Intel merges.
    """
    return _link(db, p, dup, survivor, relation=LinkRelation.DUPLICATE_OF, note=note)


def _link(
    db: Session, p: Principal, inv: Investigation, other: Investigation, *, relation: str, note: str
) -> InvestigationLink:
    _check_link(p, inv, other, relation)
    existing = db.scalar(
        select(InvestigationLink).where(
            InvestigationLink.from_id == inv.id,
            InvestigationLink.to_id == other.id,
            InvestigationLink.relation == relation,
        )
    )
    if existing:
        return existing
    link = InvestigationLink(
        from_id=inv.id, to_id=other.id, relation=relation, note=note, created_by=p.id, created_by_kind=p.kind
    )
    db.add(link)
    db.flush()
    audit(db, p, "link.created", target_type="investigation", target_id=inv.id, to=other.id, relation=relation)
    touch(db, inv, "links")
    touch(db, other, "links")
    return link


def delete_link(db: Session, p: Principal, inv: Investigation, link: InvestigationLink) -> None:
    """Remove a link from the board it starts on.

    Raises:
        HTTPException: 409 for a duplicate link: a merge cannot be undone.
    """
    if link.relation == LinkRelation.DUPLICATE_OF:
        raise HTTPException(HTTPStatus.CONFLICT, "Merges cannot be undone by deleting the link")
    db.delete(link)
    touch(db, inv, "links")
    audit(db, p, "link.deleted", target_type="investigation", target_id=inv.id, relation=link.relation)
