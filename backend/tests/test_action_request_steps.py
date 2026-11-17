"""The steps of an action request and of an Ask-Gold question (SPEC 2.9 and 2.10), and what each
writes that the lifecycle machine does not check: the board's cards, the request's fields and
history, the containment event, the outbox flags and the exact refusals."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy.orm import Session

from helpers import outbox
from small_org import SmallOrg

TARGET = "203.0.113.7"
LABEL = "Block IP or CIDR at the firewall"
SCOPE_LIMIT, JUSTIFICATION_LIMIT = 5000, 10_000


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def inv(org: SmallOrg) -> str:
    """An open board of the team."""
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})
    return str(board["investigation"]["id"])


def _raise(org: SmallOrg, inv: str, **body: Any) -> Any:
    request = {"action_key": "block_ip_firewall", "target": TARGET, **body}
    return org.lead.ok("post", f"/v1/investigations/{inv}/action-requests", json=request)


def _approved(org: SmallOrg, inv: str, **body: Any) -> Any:
    """A request the Intel cell endorsed and Management approved (routed to the gold group)."""
    request = _raise(org, inv, **body)
    org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={})
    org.mgmt.ok("post", f"/v1/action-requests/{request['id']}/approve", json={})
    return request


def _last_card(org: SmallOrg, inv: str) -> Any:
    return org.lead.ok("get", f"/v1/investigations/{inv}/cards")[-1]


def _sent(db: Session, event_type: str, request_id: str) -> list[Any]:
    return [o.payload for o in outbox(db, event_type) if o.payload["action_request"]["id"] == request_id]


# ---- raising ----------------------------------------------------------------------------------


def test_raising_tells_the_board_and_says_urgent(org, inv):
    _raise(org, inv, urgency="urgent")

    assert _last_card(org, inv)["body"] == f"Action request raised: {LABEL} on {TARGET} (urgent)."


def test_the_urgency_is_routine_or_urgent(org, inv):
    r = org.lead.post(
        f"/v1/investigations/{inv}/action-requests",
        json={"action_key": "block_ip_firewall", "target": TARGET, "urgency": "now"},
    )

    assert (r.status_code, r.json()["detail"]) == (422, "The urgency must be routine or urgent")


def test_a_request_cites_evidence_from_its_own_board(org, inv):
    other = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Other"})
    card = org.lead.ok("post", f"/v1/investigations/{other['investigation']['id']}/cards", json={"body": "log"})
    evidence = org.lead.ok("post", f"/v1/cards/{card['id']}/promote-evidence", json={})["id"]

    r = org.lead.post(
        f"/v1/investigations/{inv}/action-requests",
        json={"action_key": "block_ip_firewall", "target": TARGET, "evidence_ids": [evidence]},
    )

    assert (r.status_code, r.json()["detail"]) == (422, f"Evidence {evidence} is not on this board")


def test_a_requests_scope_and_justification_are_kept_to_their_limits(org, inv):
    request = _raise(org, inv, scope="s" * (SCOPE_LIMIT + 1), justification="j" * (JUSTIFICATION_LIMIT + 1))

    kept = org.lead.ok("get", f"/v1/action-requests/{request['id']}")

    assert (len(kept["scope"]), len(kept["justification"])) == (SCOPE_LIMIT, JUSTIFICATION_LIMIT)


def test_a_disabled_action_cannot_be_requested(org, inv):
    actions = org.admin.ok("get", "/v1/admin/action-types")
    org.admin.ok("put", "/v1/admin/action-types", json={"items": [a for a in actions if a["key"] != "block_dns"]})

    r = org.lead.post(
        f"/v1/investigations/{inv}/action-requests", json={"action_key": "block_dns", "target": "x.example"}
    )

    assert (r.status_code, r.json()["detail"]) == (422, "Pick an action from the catalog")


# ---- the Intel cell's and Management's decisions ------------------------------------------------


def test_endorsing_keeps_the_note_and_tells_the_board(org, inv):
    request = _raise(org, inv)

    out = org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={"note": "Solid."})

    assert out["intel_note"] == "Solid."
    assert _last_card(org, inv)["body"] == f"{LABEL} on {TARGET}: endorsed by the Intel cell, awaiting approval."


def test_a_return_says_what_evidence_is_missing(org, inv):
    request = _raise(org, inv)

    r = org.intel_lead.post(f"/v1/action-requests/{request['id']}/return", json={"note": "  "})

    assert (r.status_code, r.json()["detail"]) == (422, "Say what evidence is missing")


def test_declining_tells_the_board_in_the_cells_name(org, inv):
    request = _raise(org, inv)

    org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/decline", json={"note": ""})

    assert _last_card(org, inv)["body"] == f"{LABEL} on {TARGET}: declined by the Intel cell."


def test_a_resubmitted_request_is_announced_as_resubmitted(db, org, inv):
    request = _raise(org, inv)
    org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/return", json={"note": "Attach the log"})

    out = org.lead.ok("patch", f"/v1/action-requests/{request['id']}", json={"target": "203.0.113.8", "scope": "edge"})

    assert (out["status"], out["target"], out["scope"]) == ("raised", "203.0.113.8", "edge")
    assert [p.get("resubmitted") for p in _sent(db, "action_request.raised", request["id"])] == [None, True]


def test_approving_a_raised_request_says_it_needs_an_endorsement(org, inv):
    request = _raise(org, inv)

    r = org.mgmt.post(f"/v1/action-requests/{request['id']}/approve", json={})

    assert (r.status_code, r.json()["detail"]) == (409, "Only an endorsed request can be approved")


def test_the_same_scope_is_not_a_narrower_one(org, inv):
    request = _raise(org, inv, scope="all egress")
    org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={})

    out = org.mgmt.ok("post", f"/v1/action-requests/{request['id']}/approve", json={"approved_scope": " all egress "})

    assert not out["approved_scope"]
    assert _last_card(org, inv)["body"] == f"{LABEL} on {TARGET}: approved; routed to gold."


def test_each_step_is_in_the_history_with_who_when_and_the_note(org, inv):
    request = _raise(org, inv)

    out = org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={"note": "Solid."})

    step = out["history"][-1]
    assert (step["action"], step["by"], step["by_kind"], step["note"]) == (
        "endorsed",
        org.intel_lead.me["user"]["id"],
        "user",
        "Solid.",
    )
    assert step["at"].endswith("Z")


# ---- recording the outcome --------------------------------------------------------------------


def _containment(org: SmallOrg, inv: str) -> Any:
    [event] = [e for e in org.lead.ok("get", f"/v1/investigations/{inv}/events") if e["kind"] == "containment"]
    return event


def test_an_executed_request_leaves_a_high_confidence_containment_event(db, org, inv):
    request = _approved(org, inv)

    org.mgmt.ok("post", f"/v1/gold/tasks/{request['id']}/executed", json={"outcome": "Blocked."})

    event = _containment(org, inv)
    assert (event["confidence"], event["description_management"]) == ("high", f"{LABEL} carried out on {TARGET}.")
    assert [p["success"] for p in _sent(db, "action_request.executed", request["id"])] == [True]


def test_a_users_lockout_names_the_account_as_the_events_principal(org, inv):
    request = _approved(org, inv, action_key="lockout_user", target="CORP\\r.lopez")

    org.mgmt.ok("post", f"/v1/gold/tasks/{request['id']}/executed", json={"outcome": "Locked."})

    assert _containment(org, inv)["principal"]["value"] == "CORP\\r.lopez"


def test_a_failed_request_needs_the_outcome(org, inv):
    request = _approved(org, inv)

    r = org.mgmt.post(f"/v1/gold/tasks/{request['id']}/failed", json={"outcome": ""})

    assert (r.status_code, r.json()["detail"]) == (422, "Record what happened")


def test_a_failed_request_says_failed_and_announces_no_success(db, org, inv):
    request = _approved(org, inv)

    org.mgmt.ok("post", f"/v1/gold/tasks/{request['id']}/failed", json={"outcome": "Rule refused."})

    assert "FAILED" in _last_card(org, inv)["body"]
    assert [p["success"] for p in _sent(db, "action_request.executed", request["id"])] == [False]


def test_someone_outside_the_group_cannot_record_the_outcome(org, inv):
    request = _approved(org, inv)

    r = org.lead.post(f"/v1/gold/tasks/{request['id']}/executed", json={"outcome": "Done."})

    assert (r.status_code, r.json()["detail"]) == (403, "This task is routed to gold")


# ---- Ask Gold (SPEC 2.10) -------------------------------------------------------------------------


def _ask(org: SmallOrg, inv: str, **body: Any) -> Any:
    question = {"platform": "pfSense", "question": "How do we block it?", **body}
    return org.lead.ok("post", f"/v1/investigations/{inv}/assistance-requests", json=question)


def test_asking_gold_needs_a_question(org, inv):
    r = org.lead.post(f"/v1/investigations/{inv}/assistance-requests", json={"platform": "x", "question": " "})

    assert (r.status_code, r.json()["detail"]) == (422, "Write the question")


def test_the_question_is_a_note_tagged_ask_gold_replying_to_the_card(org, inv):
    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "The rule we need"})

    _ask(org, inv, card_id=card["id"])

    asked = _last_card(org, inv)
    assert (asked["kind"], asked["tags"], asked["reply_to_id"]) == ("note", ["ask-gold"], card["id"])


def test_a_reply_to_a_resolved_question_is_refused(org, inv):
    ticket = _ask(org, inv)
    org.lead.ok("post", f"/v1/gold/assistance/{ticket['id']}/resolve")

    r = org.mgmt.post(f"/v1/gold/assistance/{ticket['id']}/reply", json={"body": "Like this"})

    assert (r.status_code, r.json()["detail"]) == (409, "This question is already resolved")


def test_resolving_records_who_and_when(org, inv):
    ticket = _ask(org, inv)

    org.lead.ok("post", f"/v1/gold/assistance/{ticket['id']}/resolve")

    [row] = org.lead.ok("get", f"/v1/investigations/{inv}/assistance-requests")
    assert row["resolved_by_name"] == "Other Investigator" and row["resolved_at"]


# ---- renaming an executor group in the catalog (SPEC 3.9) -------------------------------------


def _rename_group(org: SmallOrg, key: str, group: str) -> None:
    """The admin saves the catalog with `key`'s executor group renamed to `group`."""
    actions = org.admin.ok("get", "/v1/admin/action-types")
    items = [{**a, "executor_group": group} if a["key"] == key else a for a in actions]
    org.admin.ok("put", "/v1/admin/action-types", json={"items": items})


def test_renaming_an_executor_group_moves_its_approved_tasks_to_the_new_name(org, inv):
    task = _approved(org, inv)
    firewall = org.person("fw@other.test", [], executor_groups=["firewall"])

    _rename_group(org, "block_ip_firewall", "firewall")

    moved = org.lead.ok("get", f"/v1/action-requests/{task['id']}")
    assert moved["executor_group"] == "firewall"
    assert (moved["history"][-1]["action"], moved["history"][-1]["note"]) == (
        "rerouted",
        "Moved from gold to firewall in the action catalog",
    )
    assert [t["id"] for t in firewall.ok("get", "/v1/gold/tasks")] == [task["id"]]
    assert task["id"] not in [t["id"] for t in org.mgmt.ok("get", "/v1/gold/tasks")]
    done = firewall.ok("post", f"/v1/gold/tasks/{task['id']}/executed", json={"outcome": "Blocked."})
    assert done["status"] == "executed"


def test_a_request_awaiting_approval_is_routed_to_the_new_name_once_approved(org, inv):
    request = _raise(org, inv)
    org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={})

    _rename_group(org, "block_ip_firewall", "firewall")
    approved = org.mgmt.ok("post", f"/v1/action-requests/{request['id']}/approve", json={})

    assert approved["executor_group"] == "firewall"
    assert _last_card(org, inv)["body"] == f"{LABEL} on {TARGET}: approved; routed to firewall."


def test_a_rename_leaves_finished_requests_and_other_actions_where_they_were(org, inv):
    executed = _approved(org, inv)
    org.mgmt.ok("post", f"/v1/gold/tasks/{executed['id']}/executed", json={"outcome": "Blocked."})
    other = _approved(org, inv, action_key="block_dns", target="bad.example")

    _rename_group(org, "block_ip_firewall", "firewall")

    groups = [org.lead.ok("get", f"/v1/action-requests/{r['id']}")["executor_group"] for r in (executed, other)]
    assert groups == ["gold", "gold"]
    [entry] = org.admin.ok("get", "/v1/admin/audit", params={"action": "admin.action_types.updated"})
    assert entry["detail"]["rerouted"] == 0
