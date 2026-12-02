"""Requirements on a team's plan (SPEC 2.19, 2.21): Management and the Intel cell answer a requirement for one
team as well as for the incident, and a team's plan shows the list with why each matters, the incident's answer
and the team's, and the suggestions waiting."""

from __future__ import annotations

from typing import Any

import pytest

from bluemeld.core.models import Workspace

from conftest import UserClient
from small_org import SmallOrg, another_org


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _add(c: UserClient, text: str = "Is data leaving the network?", why: str = "") -> dict[str, Any]:
    return dict(c.ok("post", "/v1/requirements", json={"text": text, "why": why}))


def _answer(c: UserClient, req_id: str, text: str, ws_id: str | None = None) -> Any:
    body = {"text": text, "confidence": "medium", "workspace_id": ws_id}
    return c.post(f"/v1/requirements/{req_id}/answer", json=body)


def _plan(c: UserClient, ws_id: str) -> dict[str, Any]:
    return dict(c.ok("get", f"/v1/workspaces/{ws_id}/plan/requirements"))


def test_an_answer_for_a_team_leaves_the_incident_open(org):
    req = _add(org.mgmt)

    answered = _answer(org.intel_lead, req["id"], "Not from this team's hosts.", org.ws_id)

    assert answered.status_code == 200
    assert (answered.json()["status"], answered.json()["answer"]) == ("open", None)
    detail = org.mgmt.ok("get", f"/v1/requirements/{req['id']}")
    assert [(a["text"], a["workspace"]["id"]) for a in detail["answers"]] == [
        ("Not from this team's hosts.", org.ws_id)
    ]


def test_the_team_answer_is_for_a_team_of_the_organization(org, db):
    req = _add(org.mgmt)
    other = org.workspace("Other team")
    elsewhere = Workspace(
        org_id=another_org(db, "third", "root@third.test", "pw-third").id, name="Theirs", slug="t", code="T1"
    )
    db.add(elsewhere)
    db.commit()

    kept = _answer(org.mgmt, req["id"], "Yes.", other)
    refused = [_answer(org.mgmt, req["id"], "Yes.", ws_id) for ws_id in ("ws_none", elsewhere.id)]

    assert kept.status_code == 200
    assert [(r.status_code, r.json()["detail"]) for r in refused] == [
        (422, "The workspace to answer for was not found")
    ] * len(refused)


def test_the_list_names_the_teams_with_answers_of_their_own(org):
    a, b = _add(org.mgmt), _add(org.mgmt, "Is the actor still active?")
    zulu, alpha = org.workspace("Zulu team"), org.workspace("Alpha team")
    for ws_id in (zulu, alpha, zulu):
        _answer(org.intel_lead, a["id"], "Not from its hosts.", ws_id)
    _answer(org.intel_lead, a["id"], "No.")

    rows = org.mgmt.ok("get", "/v1/requirements")

    assert [r["teams_answered"] for r in rows] == [
        [{"id": alpha, "name": "Alpha team"}, {"id": zulu, "name": "Zulu team"}],
        [],
    ]
    assert [r["id"] for r in rows] == [a["id"], b["id"]]


def test_a_team_reads_why_and_both_answers_on_its_plan(org, hunter):
    a = _add(org.mgmt, "Is data leaving the network?", "Whether to notify the regulator")
    b = _add(org.mgmt, "Is the actor still active?")
    _answer(org.intel_lead, a["id"], "Yes, 412 MB to 198.51.100.23.")
    _answer(org.intel_lead, a["id"], "Not over this team's proxy.", org.ws_id)
    _answer(org.mgmt, a["id"], "Only over DNS from this team's hosts.", org.ws_id)

    plan = _plan(hunter, org.ws_id)

    first, second = plan["requirements"]
    assert (first["id"], second["id"]) == (a["id"], b["id"])
    assert first["why"] == "Whether to notify the regulator"
    assert first["answer"]["text"] == "Yes, 412 MB to 198.51.100.23." and first["answer"]["workspace"] is None
    assert first["team_answer"]["text"] == "Only over DNS from this team's hosts."
    assert first["team_answer"]["by"]["name"] == org.mgmt.me["user"]["name"]
    assert (second["answer"], second["team_answer"]) == (None, None)


def test_another_teams_answer_is_not_on_this_plan(org, hunter):
    req = _add(org.mgmt)
    other = org.workspace("Other team")
    _answer(org.intel_lead, req["id"], "Yes, from the other team's hosts.", other)

    (row,) = _plan(hunter, org.ws_id)["requirements"]

    assert row["team_answer"] is None


def test_the_plan_lists_the_waiting_suggestions_and_what_the_reader_may_do(org, hunter):
    _add(org.mgmt)
    suggested = _add(hunter, "Did they reach the backup server?")
    org.mgmt.ok("patch", f"/v1/requirements/{_add(org.mgmt, 'Closed?')['id']}", json={"status": "closed"})

    seen = {
        name: _plan(c, org.ws_id) for name, c in (("hunter", hunter), ("intel", org.intel_lead), ("mgmt", org.mgmt))
    }

    assert [r["text"] for r in seen["hunter"]["requirements"]] == ["Is data leaving the network?"]
    assert [s["id"] for s in seen["hunter"]["suggestions"]] == [suggested["id"]]
    assert {name: (v["adds"], v["answers"]) for name, v in seen.items()} == {
        "hunter": (False, False),
        "intel": (False, True),
        "mgmt": (True, True),
    }


def test_another_teams_member_does_not_read_this_plan(org):
    other = org.workspace("Other team")
    outsider = org.person("outsider@other.test", [{"role": "investigator", "workspace_id": other}])

    r = outsider.get(f"/v1/workspaces/{org.ws_id}/plan/requirements")

    assert r.status_code == 404 and r.json()["detail"] == "The workspace was not found"
