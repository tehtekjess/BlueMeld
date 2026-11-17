"""A hunt from a bulletin (SPEC 2.1, Bulletins page): starting one, one board per bulletin and
workspace even when two people start at once, merged hunts, and the create route's `bulletin_id`,
which must name a bulletin the team received."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy.exc import IntegrityError

from bluemeld.boards import service as board_service
from bluemeld.boards.models import Investigation

from conftest import UserClient
from helpers import RivalFirst
from small_org import SmallOrg, another_org

NOT_FOUND = "The bulletin was not found"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _draft(c: UserClient, **body: Any) -> Any:
    return c.post("/v1/intel/bulletins", json={"title": "Invoice lure", **body})


def _publish(c: UserClient, bul_id: str, **body: Any) -> Any:
    return c.post(f"/v1/intel/bulletins/{bul_id}/publish", json=body)


# ---- a hunt from a bulletin ---------------------------------------------------------------


@pytest.fixture
def released(org) -> Any:
    """A bulletin released to the team, with what to look for and two indicators."""
    created = _draft(
        org.intel_lead,
        what_to_look_for="Office spawning PowerShell",
        indicators=[
            {"type": "domain", "value": "invoice-portal.example", "note": "landing page"},
            {"type": "ip", "value": "203.0.113.44"},
        ],
        all_workspaces=False,
        workspace_ids=[org.ws_id],
    ).json()
    _publish(org.intel_lead, created["id"])
    return created


def _start(c: UserClient, bul_id: str, ws_id: str) -> Any:
    return c.post(f"/v1/bulletins/{bul_id}/start-investigation", json={"workspace_id": ws_id})


def test_a_hunt_starts_with_what_to_look_for_and_the_indicators(org, released):
    r = _start(org.lead, released["id"], org.ws_id)

    assert r.status_code == 201 and r.json()["existing"] is False
    inv = r.json()["investigation"]
    assert inv["title"] == "Hunt: Invoice lure"
    first = org.lead.ok("get", f"/v1/investigations/{inv['id']}/cards")[0]
    assert first["body"] == (
        "Started from Invoice lure\n\nOffice spawning PowerShell\n\nReleased indicators:\n"
        "- domain: invoice-portal.example (landing page)\n- ip: 203.0.113.44"
    )


def test_a_hunt_cannot_start_from_a_bulletin_the_team_did_not_receive(org):
    second = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": second}])
    created = _draft(org.intel_lead, all_workspaces=False, workspace_ids=[org.ws_id]).json()
    _publish(org.intel_lead, created["id"])

    r = _start(lead2, created["id"], second)

    assert r.status_code == 404 and r.json()["detail"] == NOT_FOUND


def test_a_hunt_cannot_start_from_a_draft(org):
    created = _draft(org.intel_lead, all_workspaces=True).json()

    r = _start(org.lead, created["id"], org.ws_id)

    assert r.status_code == 404 and r.json()["detail"] == NOT_FOUND


def test_starting_again_after_the_hunt_was_merged_opens_the_board_it_became(org, released):
    hunt = _start(org.lead, released["id"], org.ws_id).json()["investigation"]
    survivor = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Phishing wave"})
    org.lead.ok("post", f"/v1/investigations/{hunt['id']}/merge", json={"into_id": survivor["investigation"]["id"]})

    again = _start(org.lead, released["id"], org.ws_id)

    assert again.status_code == 200 and again.json()["existing"] is True
    assert again.json()["investigation"]["id"] == survivor["investigation"]["id"]


def test_a_merged_hunt_whose_survivor_was_merged_again_leads_to_the_last_board(org, released):
    hunt = _start(org.lead, released["id"], org.ws_id).json()["investigation"]
    middle, last = (
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": t})["investigation"]["id"]
        for t in ("Middle", "Last")
    )
    org.lead.ok("post", f"/v1/investigations/{hunt['id']}/merge", json={"into_id": middle})
    org.lead.ok("post", f"/v1/investigations/{middle}/merge", json={"into_id": last})

    again = _start(org.lead, released["id"], org.ws_id)

    assert again.json()["investigation"]["id"] == last


@pytest.mark.regression
def test_two_people_starting_at_the_same_instant_share_one_board(org, released, monkeypatch):
    """Regression for SPEC A.1 #1: two people starting a board from the same bulletin at the same
    instant could create two boards (the check was only in the handler; no unique index)."""
    alice = org.person("alice@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    race = RivalFirst(board_service.create_investigation, lambda: _start(alice, released["id"], org.ws_id))
    monkeypatch.setattr(board_service, "create_investigation", race)

    mine = _start(org.lead, released["id"], org.ws_id)

    theirs = race.rival_response
    assert (theirs.status_code, theirs.json()["existing"]) == (201, False)
    assert (mine.status_code, mine.json()["existing"]) == (200, True)
    assert mine.json()["investigation"]["id"] == theirs.json()["investigation"]["id"]
    boards = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations")
    assert [b["id"] for b in boards if b["bulletin_id"] == released["id"]] == [theirs.json()["investigation"]["id"]]


def test_the_create_route_refuses_a_second_board_from_one_bulletin(org, released):
    hunt = _start(org.lead, released["id"], org.ws_id).json()["investigation"]

    r = org.lead.post(
        f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Second hunt", "bulletin_id": released["id"]}
    )

    assert (r.status_code, r.json()["detail"]) == (409, f"#{hunt['number']} was already started from this bulletin")
    assert [b["title"] for b in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations")] == [hunt["title"]]


def test_the_database_holds_one_board_per_bulletin_and_workspace(org, released, db):
    _start(org.lead, released["id"], org.ws_id)
    db.add(
        Investigation(org_id=org.org_id, workspace_id=org.ws_id, number=99, title="Copy", bulletin_id=released["id"])
    )

    with pytest.raises(IntegrityError):
        db.flush()


# ---- a bulletin named by the create route -------------------------------------------------


def _their_bulletin(org: SmallOrg, db) -> str:
    """A bulletin another organization published to all its teams."""
    another_org(db, "third", "admin@third.test", "pw-third")
    admin = UserClient(org.app, "admin@third.test", "pw-third")
    admin.ok("post", "/v1/admin/workspaces", json={"name": "Third team"})
    body = {"display_name": "Third Intel", "email": "intel@third.test", "password": "pw-third-intel"}
    admin.ok("post", "/v1/admin/users", json={**body, "roles": [{"role": "intel_lead"}]})
    intel = UserClient(org.app, "intel@third.test", "pw-third-intel")
    created = _draft(intel, all_workspaces=True).json()
    _publish(intel, created["id"])
    return str(created["id"])


def _create_from(org: SmallOrg, bulletin_id: str) -> Any:
    return org.lead.post(
        f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Hunt", "bulletin_id": bulletin_id}
    )


@pytest.mark.regression
def test_the_create_route_refuses_another_organizations_bulletin(org, db):
    """Regression (found while fixing SPEC A.1 #1): the create route stored any `bulletin_id`,
    even another organization's, on the new board."""
    theirs = _their_bulletin(org, db)

    r = _create_from(org, theirs)

    assert (r.status_code, r.json()["detail"]) == (404, NOT_FOUND)
    assert org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations") == []


def _released_elsewhere(org: SmallOrg) -> str:
    """A bulletin released to another team of the organization only."""
    created = _draft(org.intel_lead, all_workspaces=False, workspace_ids=[org.workspace("Second team")]).json()
    _publish(org.intel_lead, created["id"])
    return str(created["id"])


def _unreleased(org: SmallOrg) -> str:
    return str(_draft(org.intel_lead, all_workspaces=True).json()["id"])


def _unknown(_org: SmallOrg) -> str:
    return "bul_nope"


@pytest.mark.parametrize(
    "bulletin", [_released_elsewhere, _unreleased, _unknown], ids=["released-elsewhere", "draft", "unknown"]
)
def test_the_create_route_refuses_a_bulletin_the_team_did_not_receive(org, bulletin):
    r = _create_from(org, bulletin(org))

    assert (r.status_code, r.json()["detail"]) == (404, NOT_FOUND)
    assert org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations") == []


def test_the_create_route_links_a_bulletin_the_team_received(org, released):
    r = _create_from(org, released["id"])

    assert r.status_code == 201 and r.json()["investigation"]["bulletin_id"] == released["id"]
