"""Who sees and who decides action requests (SPEC 1, Action requests): Management always approves;
a service account approves only through an external stage marked to approve actions and with
`actions:approve`; what a service account may see; executors and their groups."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _approver(org: SmallOrg, scopes: list[str], may_approve: bool = True, workspaces: tuple[str, ...] = ()) -> Any:
    """A service account owning the external stage; returns its bearer headers."""
    svc = org.api_client(scopes, workspace_ids=workspaces, name="Control app")
    org.external_stage("control", svc["client_id"], may_approve_actions=may_approve)
    return org.bearer(svc)


@pytest.fixture
def endorsed(org) -> Any:
    """A routine firewall block the team raised and the Intel cell endorsed."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"]
    ar = org.lead.ok(
        "post",
        f"/v1/investigations/{inv['id']}/action-requests",
        json={"action_key": "block_ip_firewall", "target": "198.51.100.99", "urgency": "routine"},
    )
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    return ar


def _get(org: SmallOrg, headers: dict[str, str], ar: Any) -> Any:
    return org.anon.get(f"/v1/action-requests/{ar['id']}", headers=headers)


def _approve(org: SmallOrg, headers: dict[str, str], ar: Any) -> Any:
    return org.anon.post(f"/v1/action-requests/{ar['id']}/approve", headers=headers, json={})


def _status(org: SmallOrg, ar: Any) -> str:
    return str(org.lead.ok("get", f"/v1/action-requests/{ar['id']}")["status"])


# ---- service accounts that approve ---------------------------------------------------------


def test_an_approving_stages_service_account_sees_the_queue_and_approves(org, endorsed):
    headers = _approver(org, ["actions:approve"])

    queue = org.anon.get("/v1/management/action-requests", headers=headers)
    r = _approve(org, headers, endorsed)

    assert queue.status_code == 200 and [a["id"] for a in queue.json()] == [endorsed["id"]]
    assert r.status_code == 200 and _status(org, endorsed) == "approved"


def test_an_approving_stages_service_account_may_deny(org, endorsed):
    headers = _approver(org, ["actions:approve"])

    r = org.anon.post(f"/v1/action-requests/{endorsed['id']}/deny", headers=headers, json={"note": "Out of scope"})

    assert r.status_code == 200 and _status(org, endorsed) == "denied"


def test_a_stage_not_marked_to_approve_sees_but_may_not_approve(org, endorsed):
    headers = _approver(org, ["actions:approve"], may_approve=False)

    seen = _get(org, headers, endorsed)
    r = _approve(org, headers, endorsed)
    queue = org.anon.get("/v1/management/action-requests", headers=headers)

    assert seen.status_code == 200
    assert r.status_code == 403 and r.json()["detail"] == "Management approves action requests"
    assert queue.status_code == 403 and _status(org, endorsed) == "endorsed"


def test_a_stage_owner_without_the_approve_scope_may_not_approve(org, endorsed):
    headers = _approver(org, ["reports:read"])

    r = _approve(org, headers, endorsed)

    assert r.status_code == 403 and _status(org, endorsed) == "endorsed"


def test_an_approver_limited_to_another_workspace_finds_nothing_here(org, endorsed):
    elsewhere = org.workspace("Second team")
    headers = _approver(org, ["actions:approve"], workspaces=(elsewhere,))

    seen = _get(org, headers, endorsed)
    queue = org.anon.get("/v1/management/action-requests", headers=headers)

    assert seen.status_code == 404 and queue.json() == []


# ---- service accounts that only read -------------------------------------------------------


def test_a_service_account_reading_reports_sees_a_boards_request(org, endorsed):
    headers = org.bearer(org.api_client(["reports:read"]))

    r = _get(org, headers, endorsed)

    assert r.status_code == 200 and r.json()["id"] == endorsed["id"]


def test_a_service_account_without_reading_scopes_does_not_find_a_request(org, endorsed):
    headers = org.bearer(org.api_client(["feed:read"]))

    r = _get(org, headers, endorsed)

    assert r.status_code == 404 and r.json()["detail"] == "The action request was not found"


# ---- service accounts that record outcomes ---------------------------------------------------


@pytest.mark.parametrize("outcome", ["executed", "failed"])
def test_a_service_account_records_an_outcome_only_with_actions_execute(org, endorsed, outcome):
    org.mgmt.ok("post", f"/v1/action-requests/{endorsed['id']}/approve", json={})
    reader = org.bearer(org.api_client(["reports:read"]))
    executor = org.bearer(org.api_client(["reports:read", "actions:execute"]))
    url = f"/v1/gold/tasks/{endorsed['id']}/{outcome}"

    refused = org.anon.post(url, headers=reader, json={"outcome": "Rule 88 added"})
    recorded = org.anon.post(url, headers=executor, json={"outcome": "Rule 88 added"})

    assert refused.status_code == 403 and "actions:execute" in refused.json()["detail"]
    assert recorded.status_code == 200 and recorded.json()["status"] == outcome


# ---- people --------------------------------------------------------------------------------


def test_management_approves_without_any_stage(org, endorsed):
    org.mgmt.ok("post", f"/v1/action-requests/{endorsed['id']}/approve", json={})

    assert _status(org, endorsed) == "approved"


@pytest.mark.parametrize("who", ["intel_lead", "lead"], ids=["intel lead", "team lead"])
def test_people_outside_management_may_not_approve(org, endorsed, who):
    r = getattr(org, who).post(f"/v1/action-requests/{endorsed['id']}/approve", json={})

    assert r.status_code == 403 and _status(org, endorsed) == "endorsed"


def test_another_team_does_not_find_the_request(org, endorsed):
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    assert lead2.get(f"/v1/action-requests/{endorsed['id']}").status_code == 404


@pytest.fixture
def netops(org: SmallOrg) -> UserClient:
    """An executor in the netops group, without the Gold role."""
    return org.person("net@other.test", [], executor_groups=["netops"])


def test_an_executor_of_another_group_does_not_find_an_approved_task(org, endorsed, netops):
    org.mgmt.ok("post", f"/v1/action-requests/{endorsed['id']}/approve", json={})  # routed to gold

    assert netops.get(f"/v1/action-requests/{endorsed['id']}").status_code == 404


def test_an_executor_does_not_see_a_request_before_it_is_approved(org, endorsed):
    gold = org.person("gus@other.test", [], executor_groups=["gold"])

    before = gold.get(f"/v1/action-requests/{endorsed['id']}")
    org.mgmt.ok("post", f"/v1/action-requests/{endorsed['id']}/approve", json={})
    after = gold.get(f"/v1/action-requests/{endorsed['id']}")

    assert (before.status_code, after.status_code) == (404, 200)


@pytest.mark.parametrize("action", ["reply", "resolve"])
def test_an_unknown_question_for_gold_is_not_found(org, action):
    r = org.mgmt.post(f"/v1/gold/assistance/asr_unknown/{action}", json={"body": "On it"})

    assert r.status_code == 404 and r.json()["detail"] == "The assistance request was not found"


@pytest.mark.parametrize(
    "target",
    ["the attacker's VPS", "10.4.2.300"],
    ids=["no-address", "not-an-address"],
)
def test_a_target_that_is_no_valid_address_names_no_system(org, target):
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"]

    ar = org.lead.ok(
        "post",
        f"/v1/investigations/{inv['id']}/action-requests",
        json={"action_key": "block_ip_firewall", "target": target, "urgency": "routine"},
    )

    assert (ar["target"], ar["target_system"], ar["target_observable_id"]) == (target, None, None)
    assert org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"] == []
