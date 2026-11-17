"""The caller: a signed-in person or an integrator service account, with roles and scopes.

Every route takes a Principal. Visibility is decided by the loaders handlers call, never in the
handlers themselves: `core/scoping.py` for workspaces, boards and their contents, TTP reports and
versions; a module whose rows have rules of their own keeps its loader beside them, as
`actions/access.py` does for action and assistance requests (`get_request`, `get_assistance`), and
`ttp/actors.py` (`get_actor`), `bulletins/service.py` and `linkchart/` for theirs. What the Intel
cell releases (bulletins, COP releases) reaches a reader within their TLP clearance: `core/markings.py`.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from http import HTTPStatus
from typing import Final, TypeVar

from fastapi import Depends, HTTPException, Request
from sqlalchemy import delete, event, select
from sqlalchemy.orm import Session

from ..db import get_db, is_postgres, utcnow
from .models import TLP, ApiClient, AuthSession, Membership, Organization, PrincipalKind, Role, User
from .request_errors import StateError
from .security import constant_eq, token_hash

SESSION_COOKIE = "bluemeld_session"
CSRF_HEADER = "x-csrf-token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
TLP_ORDER = {"CLEAR": 0, "WHITE": 0, "GREEN": 1, "AMBER": 2, "AMBER+STRICT": 3, "RED": 4}
BEARER_PREFIX: Final = "bearer "
# A session's last-seen time is written at most this often, not on every request.
SESSION_TOUCH_INTERVAL: Final = timedelta(minutes=5)
# The executor group a Gold member without groups of their own works for.
DEFAULT_EXECUTOR_GROUP: Final = "gold"
# The refusal of every change while the caller's organization is archived (SPEC 2.20).
ARCHIVED_MESSAGE: Final = "The incident is archived, so it is read-only"
# The mark `writable_when_archived` leaves on a route's endpoint.
_WRITABLE_WHEN_ARCHIVED: Final = "bluemeld_writable_when_archived"
# Where a request that changes something keeps its organization in its session's `info`, so its
# commit checks again that the organization is not archived (`_still_live_at_commit`).
_CHANGES_ORG: Final = "bluemeld_changes_org"

EndpointT = TypeVar("EndpointT", bound=Callable[..., object])


@dataclass
class Principal:  # pylint: disable=too-many-instance-attributes  # a record: one field per fact scoping checks
    """Who is calling: identity, roles (organization-wide and per workspace), scopes and clearance."""

    kind: str  # user | client | system
    id: str
    org_id: str
    name: str
    org_roles: frozenset[str] = frozenset()
    ws_roles: dict[str, frozenset[str]] = field(default_factory=dict)
    scopes: frozenset[str] = frozenset()
    client_workspaces: frozenset[str] | None = None  # None = every workspace in the org
    tlp_clearance: str = "AMBER"
    executor_groups: frozenset[str] = frozenset()
    session_id: str | None = None
    csrf_token: str | None = None
    email: str | None = None

    # ---- roles -------------------------------------------------------------------------
    @property
    def is_user(self) -> bool:
        """A signed-in person."""
        return self.kind == PrincipalKind.USER

    @property
    def is_client(self) -> bool:
        """An integrator's service account."""
        return self.kind == PrincipalKind.CLIENT

    @property
    def is_intel(self) -> bool:
        """In the Intel cell (as analyst or lead)."""
        return bool({Role.INTEL, Role.INTEL_LEAD} & self.org_roles)

    @property
    def is_intel_lead(self) -> bool:
        """The Intel cell's lead."""
        return Role.INTEL_LEAD in self.org_roles

    @property
    def is_management(self) -> bool:
        """In Management."""
        return Role.MANAGEMENT in self.org_roles

    @property
    def is_gold(self) -> bool:
        """In the Gold team."""
        return Role.GOLD in self.org_roles

    @property
    def is_admin(self) -> bool:
        """An organization admin."""
        return Role.ADMIN in self.org_roles

    def workspace_ids(self) -> set[str]:
        """The workspaces the caller holds any role in."""
        return {ws for ws, roles in self.ws_roles.items() if roles}

    def in_workspace(self, ws_id: str, role: str = Role.INVESTIGATOR) -> bool:
        """Whether the caller holds `role` in the workspace; a lead counts as an investigator."""
        roles = self.ws_roles.get(ws_id, frozenset())
        if role == Role.INVESTIGATOR:
            return bool({Role.INVESTIGATOR, Role.LEAD} & roles)
        return role in roles

    def is_lead(self, ws_id: str) -> bool:
        """Whether the caller leads the workspace."""
        return Role.LEAD in self.ws_roles.get(ws_id, frozenset())

    def has_scope(self, scope: str) -> bool:
        """Whether the caller is a service account granted `scope`."""
        return self.is_client and scope in self.scopes

    def client_sees_workspace(self, ws_id: str) -> bool:
        """Whether the caller is a service account whose workspace list includes `ws_id`."""
        return self.is_client and (self.client_workspaces is None or ws_id in self.client_workspaces)

    def cleared_for(self, tlp: str | None) -> bool:
        """Whether the caller's TLP clearance reaches `tlp` (no marking counts as CLEAR)."""
        return TLP_ORDER.get(self.tlp_clearance or TLP.CLEAR, 0) >= TLP_ORDER.get(tlp or TLP.CLEAR, 0)

    def all_roles(self) -> list[str]:
        """Every role the caller holds anywhere, sorted."""
        roles = set(self.org_roles)
        for r in self.ws_roles.values():
            roles |= set(r)
        return sorted(roles)


def load_user_principal(db: Session, user: User, session: AuthSession | None = None) -> Principal:
    """The principal for `user`, with their memberships; `session` adds its id and CSRF token."""
    rows = db.scalars(select(Membership).where(Membership.user_id == user.id)).all()
    org_roles: set[str] = set()
    ws_roles: dict[str, set[str]] = {}
    for m in rows:
        if m.workspace_id:
            ws_roles.setdefault(m.workspace_id, set()).add(m.role)
        else:
            org_roles.add(m.role)
    groups = set(user.executor_groups or [])
    if Role.GOLD in org_roles and not groups:
        groups.add(DEFAULT_EXECUTOR_GROUP)
    return Principal(
        kind=PrincipalKind.USER,
        id=user.id,
        org_id=user.org_id,
        name=user.display_name,
        email=user.email,
        org_roles=frozenset(org_roles),
        ws_roles={k: frozenset(v) for k, v in ws_roles.items()},
        tlp_clearance=user.tlp_clearance,
        executor_groups=frozenset(groups),
        session_id=session.id if session else None,
        csrf_token=session.csrf_token if session else None,
    )


def load_client_principal(client: ApiClient, session: AuthSession | None = None) -> Principal:
    """The principal for a service account, cleared for every TLP marking."""
    return Principal(
        kind=PrincipalKind.CLIENT,
        id=client.id,
        org_id=client.org_id,
        name=client.name,
        scopes=frozenset(client.scopes or []),
        client_workspaces=frozenset(client.workspace_ids) if client.workspace_ids else None,
        tlp_clearance=TLP.RED,
        executor_groups=frozenset(),
        session_id=session.id if session else None,
    )


def _sent_token(request: Request) -> tuple[str | None, bool]:
    """The session token the request carries, and whether it came as a bearer token."""
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith(BEARER_PREFIX):
        return auth[len(BEARER_PREFIX) :].strip(), True
    return request.cookies.get(SESSION_COOKIE), False


def _check_csrf(request: Request, sess: AuthSession) -> None:
    """A cookie-authenticated request that changes something must echo the session's CSRF token."""
    if request.method in SAFE_METHODS:
        return
    sent = request.headers.get(CSRF_HEADER, "")
    if not sent or not constant_eq(sent, sess.csrf_token):
        raise HTTPException(403, "The request's CSRF token is missing or out of date; reload the page and try again")


def _touch(db: Session, sess: AuthSession, now: datetime) -> None:
    if (now - sess.last_seen_at) > SESSION_TOUCH_INTERVAL:
        sess.last_seen_at = now
        db.commit()


def _session_principal(db: Session, sess: AuthSession) -> Principal | None:
    """The active user or client the session belongs to, if any."""
    if sess.user_id:
        user = db.get(User, sess.user_id)
        return load_user_principal(db, user, sess) if user and user.active else None
    if sess.api_client_id:
        client = db.get(ApiClient, sess.api_client_id)
        return load_client_principal(client, sess) if client and client.active else None
    return None


def end_user_sessions(db: Session, user_id: str, *, keep: str | None = None) -> None:
    """Sign a person out everywhere but the session `keep`. Deactivating them, or an admin setting
    their password, calls this: their sessions are deleted, not just refused, so reactivating them
    revives none, and an open live stream ends at its next check."""
    stmt = delete(AuthSession).where(AuthSession.user_id == user_id)
    if keep:
        stmt = stmt.where(AuthSession.id != keep)
    db.execute(stmt)


def end_client_tokens(db: Session, client_id: str) -> None:
    """Revoke every token a service account holds (deactivating it calls this)."""
    db.execute(delete(AuthSession).where(AuthSession.api_client_id == client_id))


def resolve_principal(request: Request, db: Session) -> Principal | None:
    """The caller behind the request's session cookie or bearer token, or None when there is no
    live session. Raises 403 for a cookie request that changes something without the CSRF token.
    Streaming routes call this directly on a short-lived session (see `integrations`)."""
    token, bearer = _sent_token(request)
    if not token:
        return None
    sess = db.get(AuthSession, token_hash(token))
    now = utcnow()
    if not sess or sess.expires_at < now:
        return None
    if not bearer:
        _check_csrf(request, sess)
    _touch(db, sess, now)
    return _session_principal(db, sess)


def optional_principal(request: Request, db: Session = Depends(get_db)) -> Principal | None:
    """FastAPI dependency: the caller, or None when not signed in."""
    return resolve_principal(request, db)


def writable_when_archived(endpoint: EndpointT) -> EndpointT:
    """Let a route change things while the caller's organization is archived (SPEC 2.20): signing
    out, a person's own preferences and picture, the board's presence heartbeat, unarchiving, and the admin's
    control of access and configuration (settings, people, service accounts, webhooks, a board's legal
    hold). Put it under the route's decorator, so the route registers the function it marks. A route
    that lets only some callers through calls `refuse_while_archived` for the others."""
    setattr(endpoint, _WRITABLE_WHEN_ARCHIVED, True)
    return endpoint


def is_writable_when_archived(endpoint: object) -> bool:
    """Whether a route's endpoint is marked `writable_when_archived`."""
    return bool(getattr(endpoint, _WRITABLE_WHEN_ARCHIVED, False))


def _refuse_while_archived(request: Request, db: Session, p: Principal) -> None:
    """While the caller's organization is archived, refuse a request that would change something
    (409), unless its route is `writable_when_archived`; a request let through is checked again when
    it commits (`_still_live_at_commit`). Reads, downloads and exports go on."""
    if request.method in SAFE_METHODS:
        return
    if is_writable_when_archived(getattr(request.scope.get("route"), "endpoint", None)):
        return
    refuse_while_archived(db, p)


def refuse_while_archived(db: Session, p: Principal) -> None:
    """Refuse (409) a change while the caller's organization is archived, and check again when it
    commits (`_still_live_at_commit`). `current_principal` does this for every route that changes
    something; a `writable_when_archived` route calls it for the callers it lets through only while
    the incident is live (a board's legal hold: SPEC 2.20)."""
    org = db.get(Organization, p.org_id)
    if org is not None and org.is_archived:
        raise HTTPException(HTTPStatus.CONFLICT, ARCHIVED_MESSAGE)
    db.info[_CHANGES_ORG] = p.org_id


@event.listens_for(Session, "before_commit")
def _still_live_at_commit(session: Session) -> None:
    """Refuse the commit of a request that changes something (409) when its organization was archived
    after the request passed `current_principal`: archiving would otherwise not stop a write already
    under way.

    The request's own changes are flushed first (the query does it), so it holds its write locks
    before it reads. On PostgreSQL the organization's row is read FOR SHARE: archiving, which locks
    the row to write it, waits for the commits under way, and the commits after it see it archived.
    On SQLite the flush takes the database's one write lock, which orders the two the same way.

    Raises:
        StateError: The organization is archived now.
    """
    org_id = session.info.get(_CHANGES_ORG)
    if org_id is None:
        return
    stmt = select(Organization.archived_at).where(Organization.id == org_id)
    if is_postgres(session):
        stmt = stmt.with_for_update(read=True)
    if session.scalar(stmt) is not None:
        raise StateError(ARCHIVED_MESSAGE)


def current_principal(request: Request, db: Session = Depends(get_db)) -> Principal:
    """FastAPI dependency: the caller; 401 when not signed in. Every route that changes something
    takes it, so this is where an archived organization's changes are refused (409)."""
    p = resolve_principal(request, db)
    if p is None:
        raise HTTPException(401, "You are not signed in")
    _refuse_while_archived(request, db, p)
    request.state.principal = p
    return p


def require_user(p: Principal = Depends(current_principal)) -> Principal:
    """FastAPI dependency: the caller, who must be a person (403 for service accounts)."""
    if not p.is_user:
        raise HTTPException(403, "This endpoint is for people, not service accounts")
    return p


def org_of(db: Session, p: Principal) -> Organization:
    """The caller's organization; 404 if it no longer exists."""
    org = db.get(Organization, p.org_id)
    if not org:
        raise HTTPException(404, "The organization was not found")
    return org


def system_principal(org_id: str) -> Principal:
    """BlueMeld itself acting in an organization (the coach, scheduled work)."""
    return Principal(kind=PrincipalKind.SYSTEM, id="system", org_id=org_id, name="BlueMeld")
