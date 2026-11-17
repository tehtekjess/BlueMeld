"""Remediations on a board (SPEC 2, Remediation): what to fix after an investigation, aimed at an
observable, a system, or free text; the team adds, edits and deletes them while the board is open."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def inv(org) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"][
            "id"
        ]
    )


@pytest.fixture
def other_team(org) -> tuple[str, UserClient]:
    ws2 = org.workspace("Second team")
    return ws2, org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])


def _add(c: UserClient, inv_id: str, **body: Any) -> Any:
    return c.post(f"/v1/investigations/{inv_id}/remediations", json={"text": "Rotate the VPN key", **body})


def _listed(org: SmallOrg, inv_id: str) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/investigations/{inv_id}/remediations"))


def _system(c: UserClient, ws_id: str, label: str) -> str:
    return str(c.ok("post", f"/v1/workspaces/{ws_id}/systems", json={"label": label})["id"])


def test_the_team_adds_a_remediation_with_free_text_as_its_target(org, inv):
    r = _add(org.lead, inv, text="  Rotate the VPN key  ", target="the VPN concentrator")

    assert r.status_code == 201
    assert r.json()["text"] == "Rotate the VPN key" and r.json()["target"] == "the VPN concentrator"
    assert [x["id"] for x in _listed(org, inv)] == [r.json()["id"]]


def test_a_remediation_may_aim_at_an_observable_or_a_system_of_the_team(org, inv):
    obs = org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "198.51.100.7"})
    system = _system(org.lead, org.ws_id, "VPN-01")

    r = _add(org.lead, inv, target_observable_id=obs["id"], target_system_id=system)

    assert r.status_code == 201
    listed = _listed(org, inv)[0]
    assert listed["target_observable_id"] == obs["id"] and listed["target_system"]["label"] == "VPN-01"


@pytest.mark.parametrize("text", ["", "   "], ids=["empty", "blank"])
def test_a_remediation_needs_text(org, inv, text):
    r = _add(org.lead, inv, text=text)

    assert r.status_code == 422 and r.json()["detail"] == "Write the remediation"
    assert not _listed(org, inv)


def test_a_remediation_cannot_aim_at_another_teams_observable(org, inv, other_team):
    ws2, lead2 = other_team
    board2 = lead2.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "Theirs"})["investigation"]["id"]
    theirs = lead2.ok("post", f"/v1/investigations/{board2}/observables", json={"type": "ip", "value": "198.51.100.8"})

    r = _add(org.lead, inv, target_observable_id=theirs["id"])

    assert r.status_code == 422 and r.json()["detail"] == "That observable is not in this workspace"


def test_a_remediation_cannot_aim_at_another_teams_system(org, inv, other_team):
    ws2, lead2 = other_team

    r = _add(org.lead, inv, target_system_id=_system(lead2, ws2, "THEIR-01"))

    assert r.status_code == 422 and r.json()["detail"] == "That system is not in this workspace"


def test_an_edit_replaces_the_text_and_the_target(org, inv):
    created = _add(org.lead, inv, target="the VPN").json()
    system = _system(org.lead, org.ws_id, "VPN-01")

    edited = org.lead.ok(
        "patch",
        f"/v1/remediations/{created['id']}",
        json={"text": "Reset every VPN password", "target_system_id": system},
    )

    assert edited["text"] == "Reset every VPN password" and edited["target"] == ""
    assert edited["target_system_id"] == system and _listed(org, inv)[0]["target_system"]["label"] == "VPN-01"


def test_the_team_deletes_a_remediation(org, inv):
    created = _add(org.lead, inv).json()

    r = org.lead.delete(f"/v1/remediations/{created['id']}")

    assert r.status_code == 200 and not _listed(org, inv)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("post", "/v1/investigations/{inv}/remediations"),
        ("patch", "/v1/remediations/{rem}"),
        ("delete", "/v1/remediations/{rem}"),
    ],
)
def test_a_closed_boards_remediations_are_read_only(org, inv, method, path):
    created = _add(org.lead, inv).json()
    org.lead.ok("post", f"/v1/investigations/{inv}/close", json={})

    r = org.lead.request(method.upper(), path.format(inv=inv, rem=created["id"]), json={"text": "Late fix"})

    assert r.status_code == 409 and r.json()["detail"] == "The board is closed"
    assert [x["text"] for x in _listed(org, inv)] == ["Rotate the VPN key"]


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_an_unknown_remediation_is_not_found(org, method):
    assert org.lead.request(method.upper(), "/v1/remediations/rem_unknown", json={"text": "x"}).status_code == 404


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_another_team_does_not_find_a_remediation(org, inv, other_team, method):
    created = _add(org.lead, inv).json()
    _, lead2 = other_team

    r = lead2.request(method.upper(), f"/v1/remediations/{created['id']}", json={"text": "Mine now"})

    assert r.status_code == 404 and [x["text"] for x in _listed(org, inv)] == ["Rotate the VPN key"]


def test_the_intel_cell_reads_remediations_but_does_not_add_them(org, inv):
    _add(org.lead, inv)

    listed = org.intel_lead.get(f"/v1/investigations/{inv}/remediations")
    added = _add(org.intel_lead, inv, text="Intel's idea")

    assert listed.status_code == 200 and len(listed.json()) == 1
    assert added.status_code == 403 and added.json()["detail"] == "Only the workspace's investigators can do this"


@pytest.mark.regression
def test_an_edit_trims_the_text(org, inv):
    """Regression for KD-7: an edit did not trim the text, as adding does."""
    created = _add(org.lead, inv).json()

    edited = org.lead.ok("patch", f"/v1/remediations/{created['id']}", json={"text": "  Reset passwords  "})

    assert edited["text"] == "Reset passwords" and _listed(org, inv)[0]["text"] == "Reset passwords"


@pytest.mark.regression
@pytest.mark.parametrize("text", ["", "   "], ids=["empty", "blank"])
def test_an_edit_cannot_empty_the_text(org, inv, text):
    """Regression for KD-7: an edit accepted empty text, which adding refuses."""
    created = _add(org.lead, inv).json()

    r = org.lead.patch(f"/v1/remediations/{created['id']}", json={"text": text})

    assert r.status_code == 422 and r.json()["detail"] == "Write the remediation"
    assert [x["text"] for x in _listed(org, inv)] == ["Rotate the VPN key"]


@pytest.mark.regression
def test_an_edit_cannot_aim_at_another_teams_system(org, inv, other_team):
    """Regression for KD-7: an edit did not check the target system is in the board's workspace."""
    created = _add(org.lead, inv).json()
    ws2, lead2 = other_team

    r = org.lead.patch(
        f"/v1/remediations/{created['id']}", json={"text": "x", "target_system_id": _system(lead2, ws2, "THEIR-01")}
    )

    assert r.status_code == 422 and r.json()["detail"] == "That system is not in this workspace"
    assert _listed(org, inv)[0]["target_system_id"] is None


@pytest.mark.regression
def test_an_edit_cannot_aim_at_another_teams_observable(org, inv, other_team):
    """Regression for KD-7: an edit did not check the target observable is in the board's workspace."""
    created = _add(org.lead, inv).json()
    ws2, lead2 = other_team
    board2 = lead2.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "Theirs"})["investigation"]["id"]
    theirs = lead2.ok("post", f"/v1/investigations/{board2}/observables", json={"type": "ip", "value": "198.51.100.8"})

    r = org.lead.patch(f"/v1/remediations/{created['id']}", json={"text": "x", "target_observable_id": theirs["id"]})

    assert r.status_code == 422 and r.json()["detail"] == "That observable is not in this workspace"
    assert _listed(org, inv)[0]["target_observable_id"] is None
