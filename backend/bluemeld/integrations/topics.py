"""Which live-update topics a caller may follow (see `realtime.py` for the topics).

A board or workspace topic is allowed when the caller may read that board or workspace through
`core/scoping.py`; a role queue when the caller holds the role.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.models import AccessMode
from ..core.principal import Principal
from ..core.scoping import get_investigation, get_management_investigation, get_workspace
from ..realtime import Topic, TopicPrefix


def _check_investigation(db: Session, p: Principal, inv_id: str) -> None:
    """Raise unless the caller may read the board, or follow it through Management's live view."""
    try:
        get_investigation(db, p, inv_id)
    except HTTPException:
        if not p.is_management:
            raise
        get_management_investigation(db, p, inv_id)


def _check_workspace(db: Session, p: Principal, ws_id: str) -> None:
    get_workspace(db, p, ws_id, AccessMode.READ)


# Per-object topics (`<prefix>:<id>`): a check that raises HTTPException when the object is hidden.
OBJECT_TOPICS: Final[Mapping[str, Callable[[Session, Principal, str], None]]] = {
    TopicPrefix.INVESTIGATION: _check_investigation,
    TopicPrefix.WORKSPACE: _check_workspace,
}
# Role queues: who may follow each.
ROLE_TOPICS: Final[Mapping[str, Callable[[Principal], bool]]] = {
    Topic.INTEL: lambda p: p.is_intel,
    Topic.MGMT: lambda p: p.is_management or p.is_intel,
    Topic.GOLD: lambda p: p.is_gold or bool(p.executor_groups),
}


def _may_follow(db: Session, p: Principal, topic: str) -> bool:
    prefix, _, ident = topic.partition(":")
    check = OBJECT_TOPICS.get(prefix)
    if check is not None:
        try:
            check(db, p, ident)
        except HTTPException:
            return False
        return True
    may = ROLE_TOPICS.get(topic)
    return may is not None and may(p)


def allowed_topics(db: Session, p: Principal, topics: Iterable[str]) -> set[str]:
    """The topics among `topics` the caller may follow; the others are dropped silently."""
    return {t for t in topics if _may_follow(db, p, t)}
