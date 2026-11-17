"""A small organization built without the demo, for tests that need a few people and a team or two.

It is `tenancy_walk.second_org`: an admin, the lead of one team, an Intel lead, and someone in
Management and Gold, all with the password `pw-other` (set before the password policy, which a
password set through the admin API must meet: `PERSON_PASSWORD`). A test adds people, teams and API
clients through the admin API. People sign in only when a test first uses them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from functools import cached_property
from typing import Any, Final

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from bluemeld.core.models import Membership, Organization, Role, User
from bluemeld.core.security import hash_password
from bluemeld.seed.defaults import seed_org_defaults

from conftest import UserClient
from helpers import client_token
from tenancy_walk import second_org

PASSWORD: Final = "pw-other"
# The password of the people a test adds through the admin API (12 characters or more, SPEC 6.4).
PERSON_PASSWORD: Final = "pw-other-person"


class SmallOrg:
    """The organization, its people as signed-in clients, and builders for more."""

    def __init__(self, app: FastAPI, db: Session) -> None:
        self.app = app
        self.org_id = second_org(db).id
        self.anon = TestClient(app)

    @cached_property
    def admin(self) -> UserClient:
        """The organization's admin (root@other.test)."""
        return UserClient(self.app, "root@other.test", PASSWORD)

    @cached_property
    def lead(self) -> UserClient:
        """The lead of the team (inv@other.test)."""
        return UserClient(self.app, "inv@other.test", PASSWORD)

    @cached_property
    def intel_lead(self) -> UserClient:
        """The Intel lead (intel@other.test)."""
        return UserClient(self.app, "intel@other.test", PASSWORD)

    @cached_property
    def mgmt(self) -> UserClient:
        """Someone in Management and in Gold (mgmt@other.test)."""
        return UserClient(self.app, "mgmt@other.test", PASSWORD)

    @cached_property
    def ws_id(self) -> str:
        """The team's workspace ("Other WS")."""
        return str(next(w["id"] for w in self.admin.ok("get", "/v1/admin/workspaces") if w["slug"] == "other-ws"))

    def workspace(self, name: str) -> str:
        """Add a team through the admin API; returns its id."""
        return str(self.admin.ok("post", "/v1/admin/workspaces", json={"name": name})["id"])

    def person(self, email: str, roles: Sequence[Mapping[str, Any]], **fields: Any) -> UserClient:
        """Add someone with these roles through the admin API, and sign them in."""
        body = {"display_name": email.split("@")[0].title(), "email": email, "roles": roles}
        self.admin.ok("post", "/v1/admin/users", json={**body, "password": PERSON_PASSWORD, **fields})
        return UserClient(self.app, email, PERSON_PASSWORD)

    def api_client(self, scopes: Sequence[str], workspace_ids: Sequence[str] = (), name: str = "integration") -> Any:
        """Register a service account through the admin API; returns the created client (JSON), secret included."""
        body = {"name": name, "scopes": list(scopes), "workspace_ids": list(workspace_ids)}
        return self.admin.ok("post", "/v1/admin/api-clients", json=body)

    def bearer(self, client: Mapping[str, Any]) -> dict[str, str]:
        """Request headers carrying a fresh client-credentials token for `client`."""
        return {"Authorization": f"Bearer {client_token(self.anon, client)}"}

    def draft_board(self) -> str:
        """A board an intake integration opened in the team's workspace, still a draft; its id."""
        headers = self.bearer(self.api_client(["investigations:create"], workspace_ids=[self.ws_id]))
        r = self.anon.post(
            f"/v1/workspaces/{self.ws_id}/intake", headers=headers, json={"payload": {"title": "Alert: rare domain"}}
        )
        assert r.status_code == 201 and r.json()["status"] == "draft", r.text
        return str(r.json()["id"])

    def external_stage(self, key: str, client_id: str, *, may_approve_actions: bool = False) -> None:
        """Make the pipeline Intel, then an external stage `key` owned by the service account, then Management."""
        stage = {"key": key, "kind": "external", "label": key.title(), "service_client_id": client_id}
        stages = [
            {"key": "intel", "kind": "internal", "owner_role": "intel"},
            {**stage, "may_approve_actions": may_approve_actions},
            {"key": "management", "kind": "internal", "owner_role": "management"},
        ]
        self.admin.ok("put", "/v1/admin/pipeline", json={"stages": stages})


def connection(c: UserClient, inv_id: str, at: str | None, host: str, **extra: Any) -> Any:
    """Post a connection event on the board: `host` reached 198.51.100.99 at `at` (None: time unknown)."""
    body = {
        "occurred_at": at,
        "kind": "connection",
        "source": {"type": "host", "value": host},
        "target": {"type": "ip", "value": "198.51.100.99"},
        "description_analyst": f"{host} beacons out",
    }
    return c.ok("post", f"/v1/investigations/{inv_id}/events", json={**body, **extra})


def another_org(db: Session, slug: str, admin_email: str, password: str) -> Organization:
    """A further organization (the API cannot create one) with a single admin, as `bluemeld create-org` makes it."""
    org = Organization(name=f"Org {slug}", slug=slug, coach_mode="operational", model_policy="off")
    db.add(org)
    db.flush()
    seed_org_defaults(db, org)
    admin = User(
        org_id=org.id,
        display_name="Administrator",
        email=admin_email,
        password_hash=hash_password(password),
        tlp_clearance="RED",
    )
    db.add(admin)
    db.flush()
    db.add(Membership(user_id=admin.id, org_id=org.id, role=Role.ADMIN))
    db.commit()
    return org
