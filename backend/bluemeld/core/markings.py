"""TLP markings on what the Intel cell releases: a bulletin or a COP release reaches a reader only
within their clearance (SPEC 1.5). The Intel cell reads every one; Management, Gold and the teams
read those at or below their clearance; service accounts are cleared for RED, so they read all of
those their scopes and workspaces open. Webhooks and the event feed are not filtered.
"""

from __future__ import annotations

from sqlalchemy import ColumnElement, true
from sqlalchemy.orm import InstrumentedAttribute, Session

from ..bulletins.models import Bulletin, BulletinStatus, BulletinWorkspace
from .principal import Principal
from .scoping import not_found, tlp_allowed


def reads_marking(p: Principal, tlp: str | None) -> bool:
    """Whether the caller may read a bulletin or COP release marked `tlp`."""
    return p.is_intel or p.cleared_for(tlp)


def marking_clause(p: Principal, column: InstrumentedAttribute[str]) -> ColumnElement[bool]:
    """WHERE clause keeping the rows whose TLP `column` the caller may read (see `reads_marking`)."""
    return true() if p.is_intel else column.in_(tlp_allowed(p))


def _released_to(db: Session, b: Bulletin, ws_id: str) -> bool:
    """Whether the bulletin is published and was delivered to the workspace."""
    return b.status == BulletinStatus.PUBLISHED and db.get(BulletinWorkspace, (b.id, ws_id)) is not None


def get_delivered_bulletin(db: Session, p: Principal, bul_id: str, ws_id: str) -> Bulletin:
    """A bulletin a team received: published by `p`'s organization, delivered to the workspace, and
    within the caller's clearance. Any other (a draft, another team's, another organization's, one
    above the reader's clearance) is a 404, as if it did not exist."""
    b = db.get(Bulletin, bul_id)
    if not b or b.org_id != p.org_id or not _released_to(db, b, ws_id) or not reads_marking(p, b.tlp):
        raise not_found("The bulletin was not found")
    return b
