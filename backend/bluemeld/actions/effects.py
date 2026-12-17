"""What carrying an action out did to its target (SPEC 2.9): the system it was carried out on, and which
systems it cut off the network."""

from __future__ import annotations

from sqlalchemy.orm import Session

from ..boards.models import Investigation
from ..core.wording import plural
from ..environment import systems as sys_service
from ..environment.containment import systems_in_range
from ..environment.matching import names_a_range
from ..observables.models import Observable
from .models import ActionRequest, ActionType


def _contains(at: ActionType | None) -> bool:
    """Whether the catalog says the action cuts its target off; no for one no longer there."""
    return at is not None and at.contains_target


def target_system(
    db: Session, inv: Investigation, ar: ActionRequest, *, at: ActionType | None, observable: Observable | None
) -> str | None:
    """The system the action was carried out on: the request's, or, for an action that contains its
    target, the one on the map that the observable it names goes by."""
    if ar.target_system_id or observable is None or not _contains(at):
        return sys_service.canonical_id(db, ar.target_system_id)
    named = sys_service.find_system(db, inv.workspace_id, observable.type, observable.value)
    return named.id if named else None


def cut_off_by(
    db: Session,
    inv: Investigation,
    ar: ActionRequest,
    *,
    at: ActionType | None,
    system_id: str | None,
    observable: Observable | None,
) -> tuple[list[str], str]:
    """The systems the action cut off the network, by id, and, when its target is not one system, what
    that came to in words. None for an action that cuts nothing off: a blocked address or a locked
    account."""
    if not _contains(at):
        return [], ""
    if system_id:
        return [system_id], ""
    if observable and names_a_range(observable.type, observable.value):
        return _held_by(db, inv, observable.value)
    return [], f"No system on the map goes by {ar.target}, so it shows none contained."


def _held_by(db: Session, inv: Investigation, cidr: str) -> tuple[list[str], str]:
    """The systems known in an isolated range, by id, and how many in words."""
    held = [s.id for s in systems_in_range(db, inv.workspace_id, cidr)]
    if not held:
        return [], "No known system is in it, so the map shows none contained."
    return held, f"{plural(len(held), 'known system')} in it: contained."
