"""Archiving the incident read-only (SPEC 2.20). At the end of an incident an admin archives its
organization, so nothing changes or disappears while the close-out package and the customer's handover
are built from it; unarchiving undoes it.

While it is archived, `core/principal.py` refuses every request that would change the incident's data
(as it begins, and again as it commits), apart from the routes marked `writable_when_archived`; the
worker leaves its jobs queued and its scheduled bulletins and retention alone (`archived_org_ids`), and
start-up seeds nothing into it.
"""

from __future__ import annotations

from typing import Final

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import Organization
from ..core.principal import Principal
from ..core.request_errors import StateError
from ..db import utcnow
from ..serialize import iso, names_for

ARCHIVED: Final = "organization.archived"
UNARCHIVED: Final = "organization.unarchived"
ALREADY_ARCHIVED_MESSAGE: Final = "The incident is already archived"
NOT_ARCHIVED_MESSAGE: Final = "The incident is not archived"


class ArchiveState(TypedDict):
    """Whether the incident is archived: when, and by whom (no name when the command line did it)."""

    archived_at: str | None
    archived_by_name: str | None


def archive(db: Session, actor: Principal | None, org: Organization) -> None:
    """Archive the organization's incident read-only; the caller commits.

    Args:
        db: The session; the caller commits.
        actor: The admin who archives it; None for the command line (BlueMeld itself).
        org: The organization.

    Raises:
        StateError: It is already archived.
    """
    lock_and_reload(db, org)  # two admins archiving at once: the second finds it archived
    if org.is_archived:
        raise StateError(ALREADY_ARCHIVED_MESSAGE)
    org.archived_at = utcnow()
    org.archived_by = actor.id if actor else None
    audit(db, actor, ARCHIVED, target_type="organization", target_id=org.id, **_named_org(actor, org))


def unarchive(db: Session, actor: Principal | None, org: Organization) -> None:
    """Make the organization's incident live again; the caller commits.

    Args:
        db: The session; the caller commits.
        actor: The admin who unarchives it; None for the command line (BlueMeld itself).
        org: The organization.

    Raises:
        StateError: It is not archived.
    """
    lock_and_reload(db, org)
    if not org.is_archived:
        raise StateError(NOT_ARCHIVED_MESSAGE)
    org.archived_at = None
    org.archived_by = None
    audit(db, actor, UNARCHIVED, target_type="organization", target_id=org.id, **_named_org(actor, org))


def _named_org(actor: Principal | None, org: Organization) -> dict[str, str]:
    """What an audit row needs besides the actor: the organization, when BlueMeld itself acts."""
    return {} if actor else {"org_id": org.id}


def archive_state(db: Session, org: Organization) -> ArchiveState:
    """When the incident was archived and by whom, or nothing while it is live."""
    by = names_for(db, [org.archived_by]).get(org.archived_by or "")
    return {"archived_at": iso(org.archived_at), "archived_by_name": by}


def archived_org_ids() -> Select[tuple[str]]:
    """The ids of the archived organizations, as a subquery: the worker leaves their work alone."""
    return select(Organization.id).where(Organization.archived_at.is_not(None))
