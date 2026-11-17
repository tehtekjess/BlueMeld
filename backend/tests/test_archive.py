"""Archiving the incident read-only (SPEC 2.20): an admin archives and unarchives it, every change is
refused meanwhile apart from the routes still allowed, reads and downloads go on, and boards show
read-only. Every route is walked in `test_archive_walk.py`, the background work is in
`test_archive_background.py`, the race with a change under way in `test_races_platform.py`, and the
commands in `test_cli.py`."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.core.models import AuditLog, Organization
from bluemeld.core.principal import ARCHIVED_MESSAGE
from bluemeld.core.request_errors import StateError
from bluemeld.incident.archive import NOT_ARCHIVED_MESSAGE
from bluemeld.incident.purge import LEGAL_HOLD, check_purgeable

from agents_testkit import Team, other_team
from conftest import UserClient
from helpers import client_token, new_board


@pytest.fixture
def team(app, db):
    return other_team(app, db)


def _archive(team: Team) -> Any:
    """Archive the team's incident as its admin; the archive state it answers (untyped JSON)."""
    return team.admin.ok("post", "/v1/admin/organization/archive")


def _actions(db: Session, org_id: str) -> list[str]:
    """The organization's audited actions, oldest first."""
    db.expire_all()
    return list(db.scalars(select(AuditLog.action).where(AuditLog.org_id == org_id).order_by(AuditLog.id)).all())


# ---- archiving and unarchiving ------------------------------------------------------------


def test_an_admin_archives_the_incident_and_every_app_knows(team, db):
    out = _archive(team)

    assert out["archived_at"] and out["archived_by_name"] == "Other Admin"
    assert team.lead.ok("get", "/v1/me")["org"]["archived_at"] == out["archived_at"]
    settings = team.admin.ok("get", "/v1/admin/organization")
    assert (settings["archived_at"], settings["archived_by_name"]) == (out["archived_at"], "Other Admin")
    assert "organization.archived" in _actions(db, team.org_id)


def test_a_live_incident_says_so(team):
    assert team.lead.ok("get", "/v1/me")["org"]["archived_at"] is None
    settings = team.admin.ok("get", "/v1/admin/organization")
    assert (settings["archived_at"], settings["archived_by_name"]) == (None, None)


@pytest.mark.parametrize("who", ["lead", "intel", "mgmt"])
def test_only_an_admin_archives_or_unarchives(team, who):
    caller: UserClient = getattr(team, who)

    assert caller.post("/v1/admin/organization/archive").status_code == 403
    _archive(team)
    assert caller.post("/v1/admin/organization/unarchive").status_code == 403


def test_archiving_an_archived_incident_is_refused(team):
    _archive(team)

    r = team.admin.post("/v1/admin/organization/archive")

    assert (r.status_code, r.json()["detail"]) == (409, ARCHIVED_MESSAGE)


def test_unarchiving_a_live_incident_is_refused(team):
    r = team.admin.post("/v1/admin/organization/unarchive")

    assert (r.status_code, r.json()["detail"]) == (409, NOT_ARCHIVED_MESSAGE)


def test_unarchiving_makes_the_incident_live_again(team, db):
    board = new_board(team.lead, team.ws_id, complete=False)
    _archive(team)

    out = team.admin.ok("post", "/v1/admin/organization/unarchive")

    assert out == {"archived_at": None, "archived_by_name": None}
    assert team.lead.ok("get", "/v1/me")["org"]["archived_at"] is None
    team.lead.ok("post", f"/v1/investigations/{board['id']}/cards", json={"body": "Back at it"})
    assert _actions(db, team.org_id).count("organization.unarchived") == 1


# ---- while archived -----------------------------------------------------------------------


def test_a_change_is_refused_while_archived(team):
    board = new_board(team.lead, team.ws_id, complete=False)
    _archive(team)

    r = team.lead.post(f"/v1/investigations/{board['id']}/cards", json={"body": "One more thing"})

    assert (r.status_code, r.json()["detail"]) == (409, ARCHIVED_MESSAGE)
    assert len(team.lead.ok("get", f"/v1/investigations/{board['id']}/cards")) == 1


def test_an_admin_still_controls_access_and_configuration_while_archived(team):
    _archive(team)
    admin = team.admin

    admin.ok("put", "/v1/admin/organization", json={"legal_hold": True})
    person = admin.ok("post", "/v1/admin/users", json={"display_name": "Late Joiner", "email": "late@other.test"})
    admin.ok("patch", f"/v1/admin/users/{person['id']}", json={"active": False})
    client = admin.ok("post", "/v1/admin/api-clients", json={"name": "Archive reader", "scopes": ["reports:read"]})
    admin.ok("post", f"/v1/admin/api-clients/{client['id']}/rotate")
    hook = admin.ok("post", "/v1/admin/webhooks", json={"name": "Hook", "url": "https://hooks.example/a"})
    admin.ok("delete", f"/v1/admin/webhooks/{hook['id']}")

    assert admin.ok("get", "/v1/admin/organization")["legal_hold"] is True


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("post", "/v1/admin/workspaces", {"name": "Red team"}),
        ("put", "/v1/admin/pipeline", {"stages": [{"key": "intel", "owner_role": "intel"}]}),
        ("put", "/v1/admin/action-types", {"items": []}),
    ],
    ids=["teams", "pipeline", "action-catalog"],
)
def test_an_admins_incident_setup_stays_read_only_while_archived(team, method, path, body):
    _archive(team)

    r = team.admin.request(method.upper(), path, json=body)

    assert (r.status_code, r.json()["detail"]) == (409, ARCHIVED_MESSAGE)


def test_a_kit_exports_but_does_not_import_while_archived(team):
    """A kit sets up a new incident: its import is refused as archived, before the check for boards."""
    kit = team.admin.get("/v1/admin/kit")
    _archive(team)

    assert team.admin.get("/v1/admin/kit").status_code == 200
    r = team.admin.post("/v1/admin/kit", files={"file": ("kit.json", kit.content, "application/json")})
    assert (r.status_code, r.json()["detail"]) == (409, ARCHIVED_MESSAGE)


def test_reads_downloads_and_exports_go_on_while_archived(team):
    board = new_board(team.lead, team.ws_id, complete=False)
    _archive(team)

    assert team.lead.get(f"/v1/investigations/{board['id']}").status_code == 200
    assert team.lead.get(f"/v1/evidence/{board['evidence']['id']}/download").status_code == 200
    assert team.admin.get(f"/v1/organizations/{team.org_id}/export").status_code == 200


def test_a_board_is_read_only_for_its_team_while_archived(team):
    board = new_board(team.lead, team.ws_id, complete=False)
    _archive(team)

    header = team.lead.ok("get", f"/v1/investigations/{board['id']}")

    assert header["archived"] is True
    assert not [name for name, allowed in header["permissions"].items() if name.startswith("can_") and allowed]
    assert (header["permissions"]["team"], header["permissions"]["lead"]) == (True, True)


def test_a_board_says_it_is_live_while_the_incident_is(team):
    board = new_board(team.lead, team.ws_id, complete=False)

    header = team.lead.ok("get", f"/v1/investigations/{board['id']}")

    assert header["archived"] is False and header["permissions"]["can_post"] is True


def test_signing_in_and_out_and_ones_own_preferences_go_on_while_archived(app, team):
    _archive(team)
    person = UserClient(app, "inv@other.test", "pw-other")

    assert person.ok("patch", "/v1/me", json={"show_advanced_tools": True})["user"]["show_advanced_tools"] is True
    assert person.ok("post", "/v1/auth/logout") == {"ok": True}
    assert person.get("/v1/me").status_code == 401


def test_a_service_account_gets_a_token_and_reads_but_changes_nothing_while_archived(app, team):
    created = team.admin.ok(
        "post", "/v1/admin/api-clients", json={"name": "Intake", "scopes": ["reports:read", "investigations:create"]}
    )
    _archive(team)
    anon = TestClient(app)
    bearer = {"Authorization": f"Bearer {client_token(anon, created)}"}

    assert anon.get(f"/v1/workspaces/{team.ws_id}/investigations", headers=bearer).status_code == 200
    r = anon.post(f"/v1/workspaces/{team.ws_id}/intake", headers=bearer, json={"title": "From the SIEM"})
    assert (r.status_code, r.json()["detail"]) == (409, ARCHIVED_MESSAGE)


def _held_board(team: Team) -> str:
    """A board of the team's, put on legal hold by its lead, and then the incident archived; its id."""
    inv = new_board(team.lead, team.ws_id, complete=False)["id"]
    team.lead.ok("put", f"/v1/investigations/{inv}/legal-hold", json={"legal_hold": True})
    _archive(team)
    return str(inv)


def test_regression_an_admin_lifts_a_boards_legal_hold_while_archived_so_the_purge_can_follow(team, db):
    """The purge refuses while any board is held: the admin lifts a board's hold on the archived incident as
    they lift the organization's, without unarchiving it (which would mean building the handover again)."""
    inv = _held_board(team)
    org = db.get(Organization, team.org_id)
    assert org is not None
    with pytest.raises(StateError, match=LEGAL_HOLD):
        check_purgeable(db, org, None)

    lifted = team.admin.ok("put", f"/v1/investigations/{inv}/legal-hold", json={"legal_hold": False})
    placed = team.admin.ok("put", f"/v1/investigations/{inv}/legal-hold", json={"legal_hold": True})
    team.admin.ok("put", f"/v1/investigations/{inv}/legal-hold", json={"legal_hold": False})

    assert (lifted["legal_hold"], placed["legal_hold"]) == (False, True)
    db.expire_all()
    check_purgeable(db, org, None)
    assert _actions(db, team.org_id).count("investigation.legal_hold") == 4


def test_a_lead_cant_change_a_boards_legal_hold_while_archived(team):
    inv = _held_board(team)

    r = team.lead.put(f"/v1/investigations/{inv}/legal-hold", json={"legal_hold": False})

    assert (r.status_code, r.json()["detail"]) == (409, ARCHIVED_MESSAGE)
    assert team.lead.ok("get", f"/v1/investigations/{inv}")["legal_hold_placed"] is not None


def test_while_archived_the_board_offers_its_legal_hold_to_an_admin_on_the_team_only(team):
    inv = _held_board(team)
    admin_id = team.admin.me["user"]["id"]
    roles = [{"role": "admin"}, {"role": "lead", "workspace_id": team.ws_id}]
    team.admin.ok("patch", f"/v1/admin/users/{admin_id}", json={"roles": roles})

    as_admin = team.admin.ok("get", f"/v1/investigations/{inv}")["permissions"]
    as_lead = team.lead.ok("get", f"/v1/investigations/{inv}")["permissions"]

    assert [name for name, allowed in as_admin.items() if name.startswith("can_") and allowed] == ["can_legal_hold"]
    assert as_lead["can_legal_hold"] is False


def test_the_boards_presence_heartbeat_goes_on_while_archived(team):
    board = new_board(team.lead, team.ws_id, complete=False)
    _archive(team)

    people = team.lead.ok("post", f"/v1/investigations/{board['id']}/presence", json={"card_id": None})

    assert [p["name"] for p in people] == ["Other Investigator"]


@pytest.mark.unit
def test_the_front_end_knows_the_refusal_of_an_archived_incident():
    """The shell reloads the user when a change is refused with this sentence (`shared/api.ts`)."""
    api_ts = (Path(__file__).resolve().parents[2] / "frontend" / "src" / "shared" / "api.ts").read_text(
        encoding="utf-8"
    )

    assert f'export const ARCHIVED_DETAIL = "{ARCHIVED_MESSAGE}";' in api_ts
