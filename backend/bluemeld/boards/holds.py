"""A board's own legal hold: a lead of its team or an admin places it and lifts it.

While a board is on hold, the retention sweep keeps it (`worker._sweep`) and its evidence can't be
tombstoned (`evidence.tombstone_evidence`), as under the organization's hold (SPEC 3.6). A merge
carries the hold to the board that survives it (`merge.merge_into`), where the evidence goes.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import AccessMode
from ..core.principal import Principal
from ..core.scoping import get_investigation, not_found
from ..db import utcnow
from .guards import touch
from .models import Investigation, InvestigationStatus

LEGAL_HOLD_AUDIT: Final = "investigation.legal_hold"
MERGED_BOARD_HELD: Final = "This board was merged into another, which holds its content; put that board on legal hold"


def holds_while_archived(p: Principal) -> bool:
    """Whether `p` may place or lift a board's legal hold while the incident is archived: an admin, as
    for the organization's hold, so the purge, which refuses while any board is held, can follow (SPEC
    2.20). A lead's hold waits for the incident to be live again."""
    return p.is_user and p.is_admin


def get_holdable(db: Session, p: Principal, inv_id: str) -> Investigation:
    """A board whose legal hold `p` may place or lift: a lead of its team, or an admin of its
    organization (who reads no board, but answers for keeping them).

    Raises:
        HTTPException: 404 when the caller may not see the board; 403 when they see it but neither
            lead its team nor administer the organization.
    """
    if p.is_user and p.is_admin:
        inv = db.get(Investigation, inv_id)
        if inv is None or inv.org_id != p.org_id:
            raise not_found("The investigation was not found")
        return inv
    return get_investigation(db, p, inv_id, AccessMode.LEAD)


def set_legal_hold(db: Session, p: Principal, inv: Investigation, *, on: bool) -> None:
    """Place the board on legal hold, or lift its hold. A board already in that state is left as
    it is (nothing is audited). Two requests at the same instant are taken one after the other.

    Raises:
        HTTPException: 409 for a merged board (its content lives on the board it was merged into).
    """
    lock_and_reload(db, inv)
    if inv.status == InvestigationStatus.MERGED:
        raise HTTPException(HTTPStatus.CONFLICT, MERGED_BOARD_HELD)
    if inv.legal_hold == on:
        return
    inv.legal_hold = on
    inv.legal_hold_by = p.id if on else None
    inv.legal_hold_at = utcnow() if on else None
    audit(db, p, LEGAL_HOLD_AUDIT, target_type="investigation", target_id=inv.id, value=on)
    touch(db, inv, "board")


def carry_hold(db: Session, p: Principal, dup: Investigation, survivor: Investigation) -> None:
    """A merge moves the duplicate's evidence to the survivor: a hold on the duplicate goes with it
    (audited as placed by whoever merged, from the duplicate)."""
    if not dup.legal_hold or survivor.legal_hold:
        return
    survivor.legal_hold = True
    survivor.legal_hold_by = dup.legal_hold_by
    survivor.legal_hold_at = utcnow()
    audit(db, p, LEGAL_HOLD_AUDIT, target_type="investigation", target_id=survivor.id, value=True, merged=dup.id)
