"""Who decides an action request, and on whose authority (SPEC 2.9): urgent requests reach Management
as soon as they are raised; the Intel lead approves an urgent one before endorsing it, on the
incident commander's word; every approval records its authority (the approver's own, an
instruction, or the customer's); and whoever raised a request decides nothing on it unless the
organization allows it."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, new_board, outbox
from small_org import SmallOrg

INSTRUCTION = {"kind": "delegated", "by": "Dana Reyes (incident commander)", "via": "call"}
CUSTOMER = {"kind": "customer", "by": "Sam Ortiz, client CISO", "via": "email", "ref": "CHG-4471"}


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _raise(org: SmallOrg, urgency: str = "urgent", by: UserClient | None = None) -> tuple[str, dict[str, Any]]:
    """A request raised from a new board, citing the board's evidence; returns the board id and the request."""
    board = new_board(org.lead, org.ws_id)
    body = {**URGENT_BLOCK_REQUEST, "urgency": urgency, "evidence_ids": [board["evidence"]["id"]]}
    ar = (by or org.lead).ok("post", f"/v1/investigations/{board['id']}/action-requests", json=body)
    return board["id"], ar


def _approve(c: UserClient, ar_id: str, **body: Any) -> Any:
    return c.post(f"/v1/action-requests/{ar_id}/approve", json=body)


def _org_toggle(org: SmallOrg, **toggles: bool) -> None:
    org.admin.ok("put", "/v1/admin/organization", json=toggles)


# ---- urgent requests reach Management at once ------------------------------------------------------


def test_management_sees_an_urgent_request_and_its_evidence_as_soon_as_it_is_raised(org):
    _, urgent = _raise(org)
    _, routine = _raise(org, urgency="routine")

    rows = {r["id"]: r for r in org.mgmt.ok("get", "/v1/management/action-requests?status=raised")}

    assert [e["id"] for e in rows[urgent["id"]]["evidence"]] == urgent["evidence_ids"]
    assert "evidence" not in rows[routine["id"]]
    assert org.mgmt.get(f"/v1/evidence/{urgent['evidence_ids'][0]}/download").status_code == 200
    assert org.mgmt.get(f"/v1/evidence/{routine['evidence_ids'][0]}/download").status_code == 404
    assert org.mgmt.ok("get", "/v1/management/dashboard")["urgent_waiting_for_intel"] == 1


def test_management_still_decides_only_what_the_intel_cell_endorsed(org):
    _, urgent = _raise(org)

    r = _approve(org.mgmt, urgent["id"])

    assert r.status_code == 409
    assert r.json()["detail"] == "Only an endorsed request can be approved"


# ---- the Intel lead's sign-off ---------------------------------------------------------------------


def test_the_intel_lead_approves_an_urgent_request_on_the_commanders_word(org, db):
    inv_id, urgent = _raise(org)

    done = _approve(org.intel_lead, urgent["id"], authority=INSTRUCTION, note="Block now.").json()

    assert done["status"] == "approved"
    assert done["endorsed_by_name"] == done["decided_by_name"] == org.intel_lead.me["user"]["name"]
    assert done["authority"]["kind"] == "delegated" and done["authority"]["by"] == INSTRUCTION["by"]
    assert done["history"][-1]["action"] == "approved by the Intel cell lead (urgent)"
    assert done["history"][-1]["note"].startswith(f"on {INSTRUCTION['by']}'s instruction, by phone or video call, 20")
    assert done["history"][-1]["note"].endswith(" UTC; Block now.")
    card = [c for c in org.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "system"][-1]
    approved = "Block IP or CIDR at the firewall on 198.51.100.99: approved by the Intel cell lead"
    assert card["body"].startswith(f"{approved}, on {INSTRUCTION['by']}'s instruction")
    event = outbox(db, "action_request.approved")[-1]
    assert event.payload["by_intel_lead"] is True and event.payload["authority"]["via"] == "call"
    audit = db.scalars(select(AuditLog).where(AuditLog.action == "action_request.approved")).all()[-1]
    assert audit.detail["by_intel_lead"] is True and audit.detail["authority"] == "delegated"


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({}, "Say whose instruction this approval follows, and how it was given"),
        (
            {"authority": {"kind": "delegated", "by": "Dana"}},
            "Say whose instruction this approval follows, and how it was given",
        ),
        (
            {"authority": {**INSTRUCTION, "via": "pigeon"}},
            "How it was given must be one of in_person, call, chat, email, meeting, ticket, other",
        ),
        ({"authority": {**INSTRUCTION, "at": "2099-01-01T00:00:00Z"}}, "The authority can't be given in the future"),
        ({"authority": {**INSTRUCTION, "kind": "boss"}}, "The authority must be delegated or customer"),
    ],
)
def test_the_intel_lead_says_whose_instruction_it_was_and_how(org, body, detail):
    _, urgent = _raise(org)

    r = _approve(org.intel_lead, urgent["id"], **body)

    assert r.status_code == 422
    assert r.json()["detail"] == detail


def test_the_intel_lead_approves_no_routine_request(org):
    _, routine = _raise(org, urgency="routine")

    r = _approve(org.intel_lead, routine["id"], authority=INSTRUCTION)

    assert r.status_code == 409
    assert r.json()["detail"] == "Only an urgent request can be approved by the Intel cell lead; endorse this one"


def test_an_organization_can_keep_urgent_approvals_for_management(org):
    _org_toggle(org, intel_lead_approves_urgent=False)
    _, urgent = _raise(org)

    assert _approve(org.intel_lead, urgent["id"], authority=INSTRUCTION).status_code == 403
    assert org.intel_lead.ok("get", "/v1/me")["org"]["intel_lead_approves_urgent"] is False


def test_an_intel_analyst_who_is_not_the_lead_does_not_approve(org):
    analyst = org.person("analyst@other.test", [{"role": "intel"}])
    _, urgent = _raise(org)

    assert _approve(analyst, urgent["id"], authority=INSTRUCTION).status_code == 403


def test_the_executor_sees_whose_authority_the_task_rests_on(org):
    _, urgent = _raise(org)
    _approve(org.intel_lead, urgent["id"], authority=INSTRUCTION)

    task = next(t for t in org.mgmt.ok("get", "/v1/gold/tasks") if t["id"] == urgent["id"])  # mgmt is in Gold too

    assert task["authority"]["by"] == INSTRUCTION["by"]


# ---- Management's approvals ------------------------------------------------------------------------


def _endorsed(org: SmallOrg, **kw: Any) -> dict[str, Any]:
    _, ar = _raise(org, **kw)
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={"note": ""})
    return ar


def test_management_approves_on_its_own_authority_unless_it_names_another(org):
    mine = _approve(org.mgmt, _endorsed(org)["id"]).json()
    theirs = _approve(org.mgmt, _endorsed(org)["id"], authority=CUSTOMER).json()

    assert mine["authority"]["kind"] == "delegated" and mine["authority"]["by"] == org.mgmt.me["user"]["name"]
    assert mine["history"][-1]["note"] is None  # nothing to say about one's own authority
    assert theirs["authority"] == {**CUSTOMER, "at": theirs["authority"]["at"]}
    assert theirs["history"][-1]["note"].startswith(
        "with the customer's approval: Sam Ortiz, client CISO, by email, 20"
    )
    assert theirs["history"][-1]["note"].endswith(" UTC (CHG-4471)")


def test_an_action_that_needs_the_customer_is_approved_only_with_the_customers_authority(org):
    catalog = org.admin.ok("get", "/v1/admin/action-types")
    items = [{**a, "needs_customer_approval": a["key"] == "block_ip_firewall"} for a in catalog]
    saved = org.admin.ok("put", "/v1/admin/action-types", json={"items": items})
    assert next(a for a in saved if a["key"] == "block_ip_firewall")["needs_customer_approval"] is True
    ar = _endorsed(org)

    refused = _approve(org.mgmt, ar["id"])
    no_how = _approve(org.mgmt, ar["id"], authority={**CUSTOMER, "via": None})
    approved = _approve(org.mgmt, ar["id"], authority=CUSTOMER)

    assert refused.status_code == 422
    assert (
        refused.json()["detail"]
        == "Block IP or CIDR at the firewall needs the customer's approval: say who gave it, and how"
    )
    assert no_how.json()["detail"] == "Say who at the customer approved it, and how"
    assert approved.json()["authority"]["kind"] == "customer"


# ---- no self-approval ------------------------------------------------------------------------------


@pytest.fixture
def commander(org: SmallOrg) -> UserClient:
    """Someone on the team who is also Management and the Intel lead: the rights of all three."""
    return org.person(
        "both@other.test",
        [{"role": "investigator", "workspace_id": org.ws_id}, {"role": "management"}, {"role": "intel_lead"}],
    )


@pytest.mark.parametrize("step", ["endorse", "return", "decline"])
def test_whoever_raised_a_request_does_not_vet_it(org, commander, step):
    _, ar = _raise(org, by=commander)

    r = commander.post(f"/v1/action-requests/{ar['id']}/{step}", json={"note": "Looks right"})

    assert r.status_code == 409
    assert r.json()["detail"] == "Someone else must decide on a request you raised"


@pytest.mark.parametrize("step", ["approve", "deny"])
def test_whoever_raised_a_request_does_not_decide_it(org, commander, step):
    _, ar = _raise(org, by=commander)
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={"note": ""})

    r = commander.post(f"/v1/action-requests/{ar['id']}/{step}", json={"note": "No"})

    assert r.status_code == 409
    assert r.json()["detail"] == "Someone else must decide on a request you raised"


def test_nor_does_it_approve_its_own_urgent_request_in_the_fast_lane(org, commander):
    _, ar = _raise(org, by=commander)

    assert _approve(commander, ar["id"], authority=INSTRUCTION).status_code == 409


def test_an_organization_may_allow_self_approval_and_each_one_is_audited(org, commander, db):
    _org_toggle(org, allow_self_approval=True)
    _, ar = _raise(org, by=commander)

    commander.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={"note": ""})
    done = _approve(commander, ar["id"]).json()

    assert done["status"] == "approved"
    rows = db.scalars(select(AuditLog).where(AuditLog.action == "action_request.self_approved")).all()
    assert [r.detail["decision"] for r in rows] == ["endorsed", "approved"]


def test_whoever_resubmitted_a_request_does_not_decide_it_either(org, commander):
    """Regression: resubmitting a returned request rewrote what it asks for, but only the person who first
    raised it was kept from deciding it."""
    _, ar = _raise(org, urgency="routine")
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/return", json={"note": "Which host?"})
    commander.ok("patch", f"/v1/action-requests/{ar['id']}", json={"scope": "everything", "urgency": "urgent"})

    r = _approve(commander, ar["id"], authority=INSTRUCTION)

    assert r.status_code == 409
    assert r.json()["detail"] == "Someone else must decide on a request you raised"


def test_a_name_without_a_way_is_managements_own_authority(org):
    """Regression: a delegated authority naming someone, with no way it was given, was stored in their name but
    shown everywhere as the approver's own."""
    done = _approve(org.mgmt, _endorsed(org)["id"], authority={"kind": "delegated", "by": "The CEO"}).json()

    assert done["authority"]["by"] == org.mgmt.me["user"]["name"]


def test_the_organizations_choice_explains_the_intel_leads_refusal(org):
    _org_toggle(org, intel_lead_approves_urgent=False)
    _, urgent = _raise(org)

    r = _approve(org.intel_lead, urgent["id"], authority=INSTRUCTION)

    assert r.json()["detail"] == "This organization keeps every approval for Management, urgent ones too"
