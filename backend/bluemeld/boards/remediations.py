"""Remediations: what to fix after an investigation, aimed at an observable, a system, or free text."""

from __future__ import annotations

from dataclasses import dataclass
from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.principal import Principal
from ..environment import systems as sys_service
from ..observables import service as obs_service
from .guards import require_postable, touch
from .models import Investigation, Remediation


@dataclass(frozen=True)
class RemediationSpec:
    """What a remediation says, and what it is aimed at."""

    text: str
    target: str = ""  # free text, shown when no observable or system is picked
    target_observable_id: str | None = None
    target_system_id: str | None = None


def _checked_text(db: Session, inv: Investigation, spec: RemediationSpec) -> str:
    """The remediation's text, trimmed, once the spec may be stored on this board.

    Raises:
        HTTPException: 422 for an empty text; 409 when the board is merged or closed; 422 when
            the target observable or system is not in the board's workspace.
    """
    text = spec.text.strip()
    if not text:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the remediation")
    require_postable(inv)
    if spec.target_observable_id:
        obs_service.get_in_workspace(db, inv.workspace_id, spec.target_observable_id)
    if spec.target_system_id:
        sys_service.get_in_workspace(db, inv.workspace_id, spec.target_system_id)
    return text


def add_remediation(db: Session, p: Principal, inv: Investigation, spec: RemediationSpec) -> Remediation:
    """Add a remediation to the board.

    Raises:
        HTTPException: 422 for an empty text; 409 when the board is merged or closed; 422 when
            the target observable or system is not in the board's workspace.
    """
    r = Remediation(
        investigation_id=inv.id,
        text=_checked_text(db, inv, spec),
        target_text=spec.target,
        target_observable_id=spec.target_observable_id,
        target_system_id=spec.target_system_id,
        created_by=p.id,
    )
    db.add(r)
    db.flush()
    touch(db, inv, "remediations")
    return r


def update_remediation(db: Session, inv: Investigation, r: Remediation, spec: RemediationSpec) -> None:
    """Replace a remediation's text and target, checked as when it was added.

    Raises:
        HTTPException: 422 for an empty text; 409 when the board is merged or closed; 422 when
            the target observable or system is not in the board's workspace.
    """
    r.text = _checked_text(db, inv, spec)
    r.target_text = spec.target
    r.target_observable_id = spec.target_observable_id
    r.target_system_id = spec.target_system_id
    touch(db, inv, "remediations")


def delete_remediation(db: Session, inv: Investigation, r: Remediation) -> None:
    """Delete a remediation.

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    require_postable(inv)
    db.delete(r)
    touch(db, inv, "remediations")
