"""A team's plan, its top (SPEC 2.21): the working theory, which Management and the Intel cell write and anyone on
the team suggests a change to, and what the team knows, its facts and assumptions. The team, the Intel cell and
Management read and work on it; nobody else sees it."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan import service

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from small_org import SmallOrg

THEORY = "A phishing email opened on WKS-FIN-07 ran PowerShell that still calls 203.0.113.44."


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _plan(c: UserClient, org: SmallOrg) -> dict[str, Any]:
    return dict(c.ok("get", f"/v1/workspaces/{org.ws_id}/plan"))


def _theory(c: UserClient, org: SmallOrg, text: str = THEORY) -> Any:
    return c.put(f"/v1/workspaces/{org.ws_id}/plan/theory", json={"text": text})


def _known(c: UserClient, org: SmallOrg, kind: str = "fact", text: str = "WKS-FIN-07 beacons every minute.", **more):
    return c.post(f"/v1/workspaces/{org.ws_id}/plan/known", json={"kind": kind, "text": text, **more})


# ---- what waits on the teams' plans ---------------------------------------------------------------------


def test_management_and_the_intel_cell_see_which_teams_have_a_change_waiting(org, hunter):
    assert org.mgmt.ok("get", "/v1/plans/waiting") == {"theory": [], "hypotheses": [], "questions": []}
    _theory(hunter, org)  # a suggestion: the hunter doesn't decide

    for decider in (org.mgmt, org.intel_lead):
        # this organization's teams only
        assert decider.ok("get", "/v1/plans/waiting") == {"theory": [org.ws_id], "hypotheses": [], "questions": []}
    org.mgmt.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/approve")
    assert org.intel_lead.ok("get", "/v1/plans/waiting") == {"theory": [], "hypotheses": [], "questions": []}


def test_each_organization_sees_only_its_own_teams_waiting(demo, client_for, app, db):
    other = SmallOrg(app, db)
    other.person("hunter@other.test", [{"role": "investigator", "workspace_id": other.ws_id}]).ok(
        "put", f"/v1/workspaces/{other.ws_id}/plan/theory", json={"text": THEORY}
    )
    mara = client_for("mara")
    # what the demo's seed left waiting on Blue team 1's plan, or nothing when an older release seeded the demo
    seeded = mara.ok("get", "/v1/plans/waiting")
    assert other.ws_id not in seeded["theory"]
    blue2 = demo["ws"]["blue-2"].id
    # Bob leads Blue team 2, so his theory is a suggestion
    client_for("bob").ok("put", f"/v1/workspaces/{blue2}/plan/theory", json={"text": THEORY})

    assert mara.ok("get", "/v1/plans/waiting") == {**seeded, "theory": sorted({*seeded["theory"], blue2})}
    assert other.mgmt.ok("get", "/v1/plans/waiting") == {"theory": [other.ws_id], "hypotheses": [], "questions": []}


def test_a_team_member_is_not_told_what_waits_for_a_decision(org, hunter):
    r = hunter.get("/v1/plans/waiting")

    assert r.status_code == HTTPStatus.FORBIDDEN
    assert r.json()["detail"] == "Only Management and the Intel cell approve what the teams suggest"


# ---- the working theory ------------------------------------------------------------------------------


def test_a_new_plan_has_no_working_theory_and_knows_nothing(org):
    plan = _plan(org.lead, org)

    assert plan["theory"] is None and plan["suggestion"] is None and plan["earlier"] == 0
    assert plan["facts"] == [] and plan["assumptions"] == [] and plan["decides"] is False


def test_management_and_the_intel_cell_write_the_working_theory_and_keep_each_version(org):
    first = _theory(org.intel_lead, org).json()
    second = _theory(org.mgmt, org, THEORY + " The task on WKS-HR-02 is a second foothold.").json()

    plan = _plan(org.lead, org)
    assert plan["theory"]["id"] == second["id"] and plan["theory"]["state"] == "current"
    assert plan["theory"]["by"]["name"] == org.mgmt.me["user"]["name"]
    assert plan["earlier"] == 1
    versions = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/plan/theory/versions")
    assert [(v["id"], v["state"]) for v in versions] == [(second["id"], "current"), (first["id"], "earlier")]
    assert _plan(org.mgmt, org)["decides"] is True


def test_someone_on_the_team_suggests_a_change_that_management_approves(org, hunter):
    _theory(org.intel_lead, org)

    suggested = _theory(hunter, org, THEORY + " Add: the Kerberoasting on WKS-FIN-03.").json()

    plan = _plan(org.lead, org)
    assert suggested["state"] == "suggested"
    assert plan["suggestion"]["id"] == suggested["id"] and plan["theory"]["text"] == THEORY
    approved = org.mgmt.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/approve")
    after = _plan(hunter, org)
    assert approved["state"] == "current" and approved["decided_by"]["name"] == org.mgmt.me["user"]["name"]
    assert after["theory"]["id"] == suggested["id"] and after["suggestion"] is None and after["earlier"] == 1


def test_a_declined_change_leaves_the_working_theory_as_it_was(org, hunter):
    _theory(org.intel_lead, org)
    _theory(hunter, org, "Something else entirely.")

    org.intel_lead.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/decline")

    plan = _plan(org.lead, org)
    assert plan["theory"]["text"] == THEORY and plan["suggestion"] is None and plan["earlier"] == 0


def test_only_management_and_the_intel_cell_decide_a_change(org, hunter):
    _theory(hunter, org)

    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/approve")

    assert r.status_code == HTTPStatus.FORBIDDEN
    assert r.json()["detail"] == "Only Management and the Intel cell approve the working theory"


def test_one_change_waits_at_a_time(org, hunter):
    _theory(hunter, org)

    r = _theory(org.lead, org, "Another reading.")

    assert r.status_code == HTTPStatus.CONFLICT
    name = hunter.me["user"]["name"]
    assert r.json()["detail"] == (
        f"{name}'s change to the working theory is waiting for approval. It has to be approved or declined first."
    )


def test_suggesting_again_replaces_your_own_waiting_change(org, hunter):
    first = _theory(hunter, org, "One reading.").json()

    second = _theory(hunter, org, "A better reading.").json()

    plan = _plan(org.lead, org)
    assert plan["suggestion"]["id"] == second["id"] and plan["suggestion"]["id"] != first["id"]
    assert plan["suggestion"]["text"] == "A better reading."


def test_whoever_suggested_a_change_withdraws_it_and_nobody_else(org, hunter):
    _theory(org.mgmt, org)
    _theory(hunter, org, "Another reading.")

    others = [c.post(f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/withdraw") for c in (org.lead, org.mgmt)]
    hunter.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/withdraw")

    assert {r.status_code for r in others} == {HTTPStatus.FORBIDDEN}
    assert others[0].json()["detail"] == "Only the person who suggested a change withdraws it"
    plan = _plan(org.lead, org)
    assert plan["suggestion"] is None and plan["theory"]["text"] == THEORY and plan["earlier"] == 0
    again = hunter.post(f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/withdraw")
    assert again.status_code == HTTPStatus.CONFLICT


def test_deciding_with_no_change_waiting_says_so(org):
    r = org.mgmt.post(f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/approve")

    assert r.status_code == HTTPStatus.CONFLICT
    assert r.json()["detail"] == "No change to the working theory is waiting for approval"


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("  ", "Write the working theory"),
        ("x" * (service.MAX_THEORY_CHARS + 1), f"Keep the working theory to {service.MAX_THEORY_CHARS} characters"),
    ],
)
def test_a_working_theory_has_words_and_is_kept_short(org, text, message):
    r = _theory(org.mgmt, org, text)

    assert r.status_code == HTTPStatus.UNPROCESSABLE_ENTITY and r.json()["detail"] == message


def test_writing_the_same_working_theory_again_is_refused(org):
    _theory(org.mgmt, org)

    r = _theory(org.mgmt, org, f"  {THEORY} ")

    assert r.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
    assert r.json()["detail"] == "The working theory already says that"


# ---- what we know ---------------------------------------------------------------------------------------


def test_anyone_who_reads_the_plan_adds_facts_and_assumptions_newest_first(org, hunter):
    _known(hunter, org, text="WKS-FIN-07 beacons every minute.", source="Firewall log")
    _known(org.mgmt, org, text="412 MB left for 198.51.100.23.")
    _known(org.intel_lead, org, kind="assumption", text="The actor has no other foothold.")

    plan = _plan(org.lead, org)

    assert [f["text"] for f in plan["facts"]] == ["412 MB left for 198.51.100.23.", "WKS-FIN-07 beacons every minute."]
    assert plan["facts"][1]["source"] == "Firewall log"
    assert plan["facts"][1]["by"]["name"] == hunter.me["user"]["name"]
    assert [a["text"] for a in plan["assumptions"]] == ["The actor has no other foothold."]


def test_a_fact_or_assumption_is_edited_ruled_out_and_removed(org, hunter):
    a = _known(org.lead, org, kind="assumption", text="Backups are untouched.").json()
    path = f"/v1/workspaces/{org.ws_id}/plan/known/{a['id']}"

    edited = hunter.ok("patch", path, json={"text": "The backups are untouched.", "source": "Backup console"})
    ruled = org.intel_lead.ok("patch", path, json={"ruled_out": True})

    assert edited["text"] == "The backups are untouched." and edited["source"] == "Backup console"
    assert ruled["ruled_out"]["by"]["name"] == org.intel_lead.me["user"]["name"]
    assert org.mgmt.ok("patch", path, json={"ruled_out": False})["ruled_out"] is None
    org.mgmt.ok("delete", path)
    assert _plan(org.lead, org)["assumptions"] == []


def test_only_an_assumption_is_ruled_out(org):
    f = _known(org.lead, org).json()

    r = org.lead.patch(f"/v1/workspaces/{org.ws_id}/plan/known/{f['id']}", json={"ruled_out": True})

    assert r.status_code == HTTPStatus.UNPROCESSABLE_ENTITY and r.json()["detail"] == "Only an assumption is ruled out"


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"kind": "rumour", "text": "x"}, "Choose whether it is a fact or an assumption"),
        ({"kind": "fact", "text": " "}, "Write the fact"),
        ({"kind": "assumption", "text": ""}, "Write the assumption"),
        (
            {"kind": "fact", "text": "x" * (service.MAX_KNOWN_CHARS + 1)},
            f"Keep the fact to {service.MAX_KNOWN_CHARS} characters",
        ),
        (
            {"kind": "fact", "text": "x", "source": "s" * (service.MAX_SOURCE_CHARS + 1)},
            f"Keep the source to {service.MAX_SOURCE_CHARS} characters",
        ),
    ],
)
def test_a_fact_or_assumption_is_checked(org, body, message):
    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/plan/known", json=body)

    assert r.status_code == HTTPStatus.UNPROCESSABLE_ENTITY and r.json()["detail"] == message


def test_another_teams_item_is_not_found_on_this_plan(org):
    other_ws = org.workspace("Second team")
    item = _known(org.mgmt, org).json()

    r = org.mgmt.patch(f"/v1/workspaces/{other_ws}/plan/known/{item['id']}", json={"text": "x"})

    assert r.status_code == HTTPStatus.NOT_FOUND and r.json()["detail"] == "The fact or assumption was not found"


# ---- who sees the plan -------------------------------------------------------------------------------------


def test_another_team_does_not_see_the_plan(org):
    other_ws = org.workspace("Second team")
    outsider = org.person("outsider@other.test", [{"role": "lead", "workspace_id": other_ws}])

    assert outsider.get(f"/v1/workspaces/{org.ws_id}/plan").status_code == HTTPStatus.NOT_FOUND
    assert _known(outsider, org).status_code == HTTPStatus.NOT_FOUND


def test_management_reads_and_changes_any_teams_plan(org):
    other_ws = org.workspace("Second team")

    org.mgmt.ok("put", f"/v1/workspaces/{other_ws}/plan/theory", json={"text": THEORY})

    assert org.mgmt.ok("get", f"/v1/workspaces/{other_ws}/plan")["theory"]["text"] == THEORY


def test_another_organization_sees_none_of_it(demo, client_for, org):
    _theory(org.mgmt, org)
    mara = client_for("mara")

    assert mara.get(f"/v1/workspaces/{org.ws_id}/plan").status_code == HTTPStatus.NOT_FOUND


# ---- audit and live updates --------------------------------------------------------------------------------


def test_each_change_is_audited(org, hunter, db):
    _theory(org.mgmt, org)
    _theory(hunter, org, "Another reading.")
    org.mgmt.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/decline")
    _theory(hunter, org, "A third reading.")
    org.mgmt.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/approve")
    _theory(hunter, org, "A fourth reading.")
    hunter.ok("post", f"/v1/workspaces/{org.ws_id}/plan/theory/suggestion/withdraw")
    item = _known(org.lead, org, kind="assumption", text="No other foothold.").json()
    org.lead.ok("patch", f"/v1/workspaces/{org.ws_id}/plan/known/{item['id']}", json={"ruled_out": True})
    org.lead.ok("delete", f"/v1/workspaces/{org.ws_id}/plan/known/{item['id']}")

    actions = db.scalars(select(AuditLog.action).where(AuditLog.action.like("plan.%"))).all()

    assert sorted(actions) == [
        "plan.known_added",
        "plan.known_changed",
        "plan.known_removed",
        "plan.suggestion_approved",
        "plan.suggestion_declined",
        "plan.suggestion_withdrawn",
        "plan.theory_changed",
        "plan.theory_suggested",
        "plan.theory_suggested",
        "plan.theory_suggested",
    ]


def test_a_change_reaches_the_team_the_intel_cell_and_management(org, monkeypatch):
    sent: list[tuple[str, str, Any]] = []
    monkeypatch.setattr(
        "bluemeld.plan.service.publish", lambda _db, topic, kind, **data: sent.append((topic, kind, data))
    )

    _known(org.lead, org)

    assert sent == [
        (f"ws:{org.ws_id}", "plan", {}),
        ("intel", "plan", {"workspace_id": org.ws_id}),
        ("mgmt", "plan", {"workspace_id": org.ws_id}),
    ]


# ---- at the same instant (SPEC 4.22) ------------------------------------------------------------------------


def test_two_suggestions_at_once_leave_one_waiting(app, org, hunter, monkeypatch):
    sends = [
        partial(tab(app, hunter).put, f"/v1/workspaces/{org.ws_id}/plan/theory", json={"text": "One reading."}),
        partial(tab(app, org.lead).put, f"/v1/workspaces/{org.ws_id}/plan/theory", json={"text": "Another."}),
    ]

    with held_together(monkeypatch, [(service, "write_theory")], len(sends)):
        responses = at_once(sends)

    codes = sorted(status for status, _ in outcomes(responses))
    assert codes == [HTTPStatus.OK, HTTPStatus.CONFLICT]
    assert _plan(org.mgmt, org)["suggestion"] is not None
