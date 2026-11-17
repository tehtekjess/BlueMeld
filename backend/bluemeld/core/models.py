"""core: organizations, workspaces, identity, sessions, API clients, audit."""

from __future__ import annotations

from datetime import datetime, timedelta
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, ForeignKey, Index, Integer, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class Role(StrEnum):
    """A user's role: workspace roles are held per workspace, the others across the organization."""

    INVESTIGATOR = "investigator"
    LEAD = "lead"
    INTEL = "intel"
    INTEL_LEAD = "intel_lead"
    MANAGEMENT = "management"
    GOLD = "gold"
    ADMIN = "admin"


class TLP(StrEnum):
    """Traffic Light Protocol 2.0 levels, least to most restricted."""

    CLEAR = "CLEAR"
    GREEN = "GREEN"
    AMBER = "AMBER"
    AMBER_STRICT = "AMBER+STRICT"
    RED = "RED"


class CoachMode(StrEnum):
    """How much the coach helps: an organization setting, optionally overridden per workspace."""

    TRAINING = "training"
    GUIDED = "guided"
    OPERATIONAL = "operational"


class ModelPolicy(StrEnum):
    """Where the organization lets model calls go."""

    CLOUD = "cloud"
    LOCAL = "local"
    OFF = "off"


class ManagementView(StrEnum):
    """What Management sees of the teams' boards (an organization setting): only the boards a report
    it has received relies on (`reviewed`, the default: a white cell judging what teams reported), or
    every board, live and read-only (`live`: an incident commander)."""

    REVIEWED = "reviewed"
    LIVE = "live"


class PrincipalKind(StrEnum):
    """Who is acting: a signed-in user, an API client, or BlueMeld itself (also stored as `actor_kind`)."""

    USER = "user"
    CLIENT = "client"
    SYSTEM = "system"


class Cell(StrEnum):
    """Which side made a call that either side may make: the investigating team or the Intel cell."""

    TEAM = "team"
    INTEL = "intel"


class AccessMode(StrEnum):
    """What a caller needs to do with a row it loads through `core/scoping.py`.

    `read` lets in whoever may see the row; the others also require a role on its workspace
    (`member`, `team`, `lead`) or in the organization (`intel`, `intel_lead`).
    """

    READ = "read"
    MEMBER = "member"
    TEAM = "team"
    LEAD = "lead"
    INTEL = "intel"
    INTEL_LEAD = "intel_lead"


class ApiScope(StrEnum):
    """What an API client (an integrator's service account) may do; an admin grants scopes per client."""

    REPORTS_READ = "reports:read"
    EVENTS_READ = "events:read"
    OBSERVABLES_READ = "observables:read"
    SYSTEMS_READ = "systems:read"
    REPORTS_REVIEW = "reports:review"
    LINKS_WRITE = "links:write"
    BULLETINS_DRAFT = "bulletins:draft"
    ACTIONS_APPROVE = "actions:approve"
    ACTIONS_EXECUTE = "actions:execute"
    INVESTIGATIONS_CREATE = "investigations:create"
    FEED_READ = "feed:read"


ROLES: Final = tuple(Role)
WORKSPACE_ROLES: Final = (Role.INVESTIGATOR, Role.LEAD)
ORG_ROLES: Final = (Role.INTEL, Role.INTEL_LEAD, Role.MANAGEMENT, Role.GOLD, Role.ADMIN)
TLP_LEVELS: Final = tuple(TLP)
# The refusal for a TLP that is not one of `TLP_LEVELS`.
UNKNOWN_TLP_MESSAGE: Final = f"The TLP must be one of {', '.join(TLP_LEVELS)}"
COACH_MODES: Final = tuple(CoachMode)
MODEL_POLICIES: Final = tuple(ModelPolicy)
MANAGEMENT_VIEWS: Final = tuple(ManagementView)
# The organization setting (`settings_json`) that holds the `ManagementView`.
MANAGEMENT_VIEW_SETTING: Final = "management_view"

DEFAULT_LABELS = {
    "workspace": "Workspace",
    "workspaces": "Workspaces",
    "investigator": "Investigator",
    "intel_cell": "Intel cell",
    "management": "Management",
    "gold": "Gold team",
    "bulletin": "Bulletin",
    "bulletins": "Bulletins",
    "investigation": "Investigation",
    "investigations": "Investigations",
    "external_stage": "External stage",
}


class Organization(Base):
    """A tenant: its people, teams and settings. Nothing is shared across organizations."""

    __tablename__ = "organizations"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("org"))
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(80), unique=True)
    labels_json: Mapped[dict[str, str]] = mapped_column(JSONType, default=dict)
    coach_mode: Mapped[str] = mapped_column(String(20), default="operational")
    coach_mode_locked: Mapped[bool] = mapped_column(Boolean, default=True)
    coach_paused: Mapped[bool] = mapped_column(Boolean, default=False)
    model_policy: Mapped[str] = mapped_column(String(10), default="off")
    pii_redaction: Mapped[bool] = mapped_column(Boolean, default=False)
    retention_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    legal_hold: Mapped[bool] = mapped_column(Boolean, default=False)
    attack_version: Mapped[str] = mapped_column(String(20), default="bundled")
    allow_restricted_html_export: Mapped[bool] = mapped_column(Boolean, default=False)
    local_accounts: Mapped[bool] = mapped_column(Boolean, default=True)
    # the board's what's-next strip (SPEC Part 9); an admin hides it for everyone
    next_steps_strip: Mapped[bool] = mapped_column(Boolean, default=True)
    # the Intel lead may approve an urgent action request on the incident commander's word (SPEC 2.9)
    intel_lead_approves_urgent: Mapped[bool] = mapped_column(Boolean, default=True)
    # whoever raised an action request may also decide on it (SPEC 2.9); off, someone else must
    allow_self_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    settings_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    # when the incident was archived read-only (SPEC 2.20), and the admin who did it (empty when it
    # was archived from the command line); both empty while the incident is live
    archived_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    archived_by: Mapped[str | None] = mapped_column(String(40), nullable=True)

    @property
    def is_archived(self) -> bool:
        """Whether the incident is archived, so nothing in the organization may change (SPEC 2.20)."""
        return self.archived_at is not None

    def labels(self) -> dict[str, str]:
        """Display labels: the defaults with the organization's overrides."""
        return {**DEFAULT_LABELS, **(self.labels_json or {})}

    def setting(self, key: str, default: object = None) -> Any:
        """An organization setting: untyped JSON an admin may set, so the caller narrows it."""
        return (self.settings_json or {}).get(key, default)

    def management_view(self) -> str:
        """What Management sees of the boards (`ManagementView`); a missing or unknown setting reads as reviewed."""
        view = self.setting(MANAGEMENT_VIEW_SETTING, ManagementView.REVIEWED)
        return view if view in MANAGEMENT_VIEWS else ManagementView.REVIEWED

    def management_reads_live(self) -> bool:
        """Whether Management may open every board of the organization live (SPEC 3.12)."""
        return self.management_view() == ManagementView.LIVE


class SeededDefault(Base):
    """A piece of starter content an organization was given (`seed/defaults.py`): a catalog, such
    as `question_bank`, or a seed TTP template, `template:T1566`. It is given once: what the
    organization deletes stays deleted (DEV.md quirk 12)."""

    __tablename__ = "seeded_defaults"
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True)
    item: Mapped[str] = mapped_column(String(60), primary_key=True)


class Workspace(Base):
    """A team (blue team) and everything it investigates; shown under the organization's label."""

    __tablename__ = "workspaces"
    __table_args__ = (
        UniqueConstraint("org_id", "slug"),
        Index("ix_workspaces_org_code", "org_id", "code", unique=True),
    )
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("ws"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(80))
    # the team code on every TTP report key (CYAN-T3): typed by an admin, unique, fixed once the
    # team has filed a report
    code: Mapped[str] = mapped_column(String(10))
    coach_mode: Mapped[str | None] = mapped_column(String(20), nullable=True)
    next_number: Mapped[int] = mapped_column(Integer, default=1)
    next_ttp_number: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class User(Base):
    """A person who signs in, with a local password, an identity-provider subject, or both."""

    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("org_id", "email"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("usr"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    display_name: Mapped[str] = mapped_column(String(200))
    email: Mapped[str] = mapped_column(String(320))
    idp_subject: Mapped[str | None] = mapped_column(String(300), nullable=True, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(300), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    tlp_clearance: Mapped[str] = mapped_column(String(20), default="AMBER")
    executor_groups: Mapped[list[str]] = mapped_column(JSONType, default=list)
    # the person's own choice (PATCH /me): false folds the board's advanced tools into More, as a new
    # member starts (SPEC Part 9)
    show_advanced_tools: Mapped[bool] = mapped_column(Boolean, default=False)
    # the person's own choice (PUT /me/coach): "bank" has the coach answer them from the question bank even when
    # a model may answer; none, or "model", leaves it to the organization's model policy (SPEC 5)
    coach_source: Mapped[str | None] = mapped_column(String(10), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class UserPicture(Base):
    """A person's profile picture, shown in place of their initials (SPEC 4.26): the square JPEG
    `core/pictures.py` made of their upload, never the file they sent."""

    __tablename__ = "user_pictures"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    image: Mapped[bytes] = mapped_column(LargeBinary)
    # the start of the image's SHA-256: a new picture is a new version, and so a new URL to cache
    version: Mapped[str] = mapped_column(String(16))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Membership(Base):
    """One role a user holds: in a workspace (`workspace_id` set) or across the organization."""

    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("user_id", "workspace_id", "role"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str | None] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=True)
    role: Mapped[str] = mapped_column(String(20))


class AuthSession(Base):
    """Browser sessions and client-credential access tokens. `id` is the SHA-256 of the token."""

    __tablename__ = "auth_sessions"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    api_client_id: Mapped[str | None] = mapped_column(ForeignKey("api_clients.id", ondelete="CASCADE"), nullable=True)
    kind: Mapped[str] = mapped_column(String(10), default="browser")  # browser | token
    csrf_token: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# An OIDC sign-in must come back from the identity provider within this time.
OIDC_STATE_LIFETIME: Final = timedelta(minutes=10)


class OidcState(Base):
    """An OIDC sign-in in progress: the state, nonce and PKCE verifier until the callback."""

    __tablename__ = "oidc_states"
    state: Mapped[str] = mapped_column(String(80), primary_key=True)
    nonce: Mapped[str] = mapped_column(String(80))
    code_verifier: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


API_SCOPES: Final = tuple(ApiScope)


class ApiClient(Base):
    """An integrator's service account: client-credentials secret, scopes, and workspace list."""

    __tablename__ = "api_clients"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("cli"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    scopes: Mapped[list[str]] = mapped_column(JSONType, default=list)
    workspace_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)  # empty = all workspaces
    secret_hash: Mapped[str] = mapped_column(String(300))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class AuditLog(Base):
    """One audited action: who (person, client or BlueMeld), what, on which target, and details."""

    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str | None] = mapped_column(String(40), index=True, nullable=True)
    actor_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    actor_kind: Mapped[str] = mapped_column(String(10), default="user")
    action: Mapped[str] = mapped_column(String(80), index=True)
    target_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    detail: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class AckTarget(StrEnum):
    """What a read receipt acknowledges (`Acknowledgement.target_type`)."""

    VERSION = "version"
    BULLETIN = "bulletin"
    BRIEF = "brief"


class Acknowledgement(Base):
    """A user's acknowledgement of a version, bulletin or actor brief they were shown."""

    __tablename__ = "acknowledgements"
    __table_args__ = (UniqueConstraint("user_id", "target_type", "target_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    target_type: Mapped[str] = mapped_column(String(20))  # AckTarget
    target_id: Mapped[str] = mapped_column(String(40))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
