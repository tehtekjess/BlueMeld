"""A team's hypotheses (SPEC 2.21): Management and the Intel cell add, change and remove them, each under an ATT&CK
tactic, and tie them to the requirements they support; `GET /plan/list` shows them beside the tactics. What anyone else
suggests is in test_plan_hypothesis_suggestions.py, and what happens at the same instant in test_races_plan.py."""

from __future__ import annotations

from collections.abc import Callable
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import delete, select

from bluemeld.boards.models import Tactic, Technique
from bluemeld.core.models import AuditLog
from bluemeld.db import new_session
from bluemeld.plan import hypotheses
from bluemeld.plan import suggested as suggesting
from bluemeld.plan.models import PlanHypothesis
from bluemeld.requirements.models import Requirement, RequirementStatus
from bluemeld.seed.attack_bundled import TACTICS
from bluemeld.ttp.models import TTPReport

from conftest import UserClient
from helpers import new_board, outcomes
from plan_kit import (
    TACTIC,
    TEXT,
    add,
    added,
    close_requirement,
    edit,
    edited,
    listed,
    plan_list,
    plan_url,
    remove,
    requirement,
    set_supporting,
)
from small_org import PASSWORD, SmallOrg, another_org


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


# ---- the list --------------------------------------------------------------------------------------------


def test_a_new_plan_lists_no_hypotheses_and_every_tactic_in_the_matrixs_order(org):
    lists = plan_list(org.lead, org)

    assert lists["hypotheses"] == [] and lists["decides"] is False
    assert [t["id"] for t in lists["tactics"]] == [short for _, short, _, _ in TACTICS]
    assert lists["tactics"][2] == {"id": "initial-access", "name": "Initial Access", "ttp_reports": 0}


def test_management_and_the_intel_cell_add_a_hypothesis_to_the_plan(org):
    by_mgmt = added(org.mgmt, org, why="WINWORD.EXE started PowerShell.")
    by_intel = added(org.intel_lead, org, "The actor keeps a way back in", tactic="persistence")

    assert [h["id"] for h in plan_list(org.lead, org)["hypotheses"]] == [by_mgmt["id"], by_intel["id"]]
    assert by_mgmt | {"id": "", "at": "", "updated_at": ""} == {
        "id": "",
        "tactic": TACTIC,
        "text": TEXT,
        "why": "WINWORD.EXE started PowerShell.",
        "verdict": "testing",
        "state": "current",
        "requirement_ids": [],
        "by": {"id": org.mgmt.me["user"]["id"], "name": org.mgmt.me["user"]["name"]},
        "at": "",
        "updated_at": "",
        "decided_by": None,
        "decided_at": None,
        "change": None,
    }
    assert (by_intel["tactic"], by_intel["state"]) == ("persistence", "current")
    assert plan_list(org.intel_lead, org)["decides"] is True


def test_the_list_shows_those_on_the_plan_then_those_suggested_each_oldest_first(org, hunter):
    ids = [added(c, org, f"Hypothesis {n}")["id"] for n, c in enumerate((hunter, org.mgmt, hunter, org.mgmt))]

    shown = plan_list(org.lead, org)["hypotheses"]

    assert [h["id"] for h in shown] == [ids[1], ids[3], ids[0], ids[2]]
    assert [h["state"] for h in shown] == ["current", "current", "suggested", "suggested"]


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"tactic": "phishing"}, "Choose a tactic from the ATT&CK matrix"),
        ({"tactic": ""}, "Choose a tactic from the ATT&CK matrix"),
        ({"text": "  "}, "Write the hypothesis"),
        (
            {"text": "x" * (hypotheses.MAX_TEXT_CHARS + 1)},
            f"Keep the hypothesis to {hypotheses.MAX_TEXT_CHARS} characters",
        ),
        (
            {"why": "x" * (hypotheses.MAX_WHY_CHARS + 1)},
            f"Keep why you think so to {hypotheses.MAX_WHY_CHARS} characters",
        ),
    ],
    ids=["unknown-tactic", "no-tactic", "no-words", "long-words", "long-why"],
)
def test_a_hypothesis_is_checked_as_it_is_added_and_as_it_is_changed(org, fields, message):
    h = added(org.mgmt, org)

    refused = [add(org.mgmt, org, **fields), edit(org.mgmt, org, h["id"], **fields)]

    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)


def test_a_hypothesis_takes_as_many_characters_as_its_limits(org):
    words, why = "x" * hypotheses.MAX_TEXT_CHARS, "y" * hypotheses.MAX_WHY_CHARS

    h = added(org.mgmt, org, f"  {words} ", why=f" {why}  ")

    assert (h["text"], h["why"]) == (words, why)


# ---- changing and removing one ----------------------------------------------------------------------------


def test_management_and_the_intel_cell_change_a_hypothesis(org):
    h = added(org.mgmt, org, why="A first guess")

    after = edited(org.intel_lead, org, h["id"], tactic="execution", text="They ran PowerShell", why="")
    said = edited(org.mgmt, org, h["id"], verdict="refuted")

    assert (after["tactic"], after["text"], after["why"]) == ("execution", "They ran PowerShell", "")
    assert after["updated_at"] > h["updated_at"] and after["by"] == h["by"]
    assert said["verdict"] == "refuted" and said["text"] == "They ran PowerShell"
    assert listed(org.lead, org, h["id"]) == said  # a refuted one stays on the plan


def test_a_change_that_changes_nothing_is_refused(org):
    req_id = requirement(org)
    h = added(org.mgmt, org, why="A first guess", requirement_ids=[req_id])
    same = {key: h[key] for key in ("tactic", "why", "verdict", "requirement_ids")}

    refused = [edit(org.mgmt, org, h["id"], **sent) for sent in ({}, {"text": f" {TEXT} "}, same)]

    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, "The hypothesis already says that")] * len(refused)


def test_a_verdict_is_one_of_three(org):
    h = added(org.mgmt, org)

    r = edit(org.mgmt, org, h["id"], verdict="confirmed")

    assert outcomes([r]) == [
        (HTTPStatus.UNPROCESSABLE_ENTITY, "Choose whether the hypothesis is being tested, supported or refuted")
    ]


def test_only_management_and_the_intel_cell_say_whether_a_hypothesis_holds(org, hunter):
    h = added(org.mgmt, org)

    r = edit(hunter, org, h["id"], verdict="supported", text="Something else")

    assert outcomes([r]) == [
        (HTTPStatus.FORBIDDEN, "Only Management and the Intel cell say whether a hypothesis holds")
    ]
    assert listed(hunter, org, h["id"]) == h


def test_a_removed_hypothesis_leaves_the_plan(org):
    h = added(org.mgmt, org)

    r = remove(org.intel_lead, org, h["id"])

    assert r.json() == {"ok": True} and plan_list(org.lead, org)["hypotheses"] == []
    again = [remove(org.mgmt, org, h["id"]), edit(org.mgmt, org, h["id"], text="Back again")]
    assert outcomes(again) == [(HTTPStatus.NOT_FOUND, "The hypothesis was not found")] * len(again)


def test_only_management_and_the_intel_cell_remove_a_hypothesis(org, hunter):
    h = added(org.mgmt, org)

    refused = [remove(c, org, h["id"]) for c in (hunter, org.lead)]

    message = "Only Management and the Intel cell take a hypothesis off the plan"
    assert outcomes(refused) == [(HTTPStatus.FORBIDDEN, message)] * len(refused)


def test_another_teams_hypothesis_is_not_found_on_this_plan(org):
    h = added(org.mgmt, org)
    other = f"/v1/workspaces/{org.workspace('Second team')}/plan/hypotheses/{h['id']}"

    refused = [
        org.mgmt.patch(other, json={"text": "x"}),
        org.mgmt.delete(other),
        *(org.mgmt.post(f"{other}/{what}") for what in ("approve", "decline", "withdraw")),
    ]

    assert outcomes(refused) == [(HTTPStatus.NOT_FOUND, "The hypothesis was not found")] * len(refused)


def test_another_team_does_not_see_the_hypotheses(org):
    h = added(org.mgmt, org)
    outsider = org.person("outsider@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    refused = [outsider.get(plan_url(org, "/list")), add(outsider, org), edit(outsider, org, h["id"], text="x")]

    assert outcomes(refused) == [(HTTPStatus.NOT_FOUND, "The workspace was not found")] * len(refused)


def test_a_plan_holds_at_most_a_hundred_hypotheses(org, hunter, db):
    waiting = added(hunter, org, "One more")
    db.add_all(
        PlanHypothesis(org_id=org.org_id, workspace_id=org.ws_id, tactic=TACTIC, text=f"Hypothesis {n}")
        for n in range(hypotheses.MAX_CURRENT - 1)
    )
    db.commit()
    last = added(org.mgmt, org, "The hundredth")

    refused = [add(org.mgmt, org, "Too many"), org.mgmt.post(plan_url(org, f"/hypotheses/{waiting['id']}/approve"))]

    assert outcomes(refused) == [(HTTPStatus.CONFLICT, "Keep to 100 hypotheses: remove one first")] * len(refused)
    remove(org.mgmt, org, last["id"])
    assert added(org.mgmt, org, "Room again")["state"] == "current"


# ---- tactics ----------------------------------------------------------------------------------------------


def test_a_hypothesis_whose_tactic_left_the_catalog_still_shows_its_tactic_listed_last(org, db):
    h = added(org.mgmt, org, tactic="defense-evasion")
    db.execute(delete(Tactic).where(Tactic.shortname == "defense-evasion"))
    db.commit()

    lists = plan_list(org.lead, org)

    assert lists["tactics"][-1] == {"id": "defense-evasion", "name": "Defense evasion", "ttp_reports": 0}
    assert len(lists["tactics"]) == len(TACTICS) and lists["hypotheses"] == [h]
    # its words still change, sent with the tactic it already has; no other comes to sit under it
    assert edited(org.mgmt, org, h["id"], tactic="defense-evasion", text="It clears logs")["text"] == "It clears logs"
    assert add(org.mgmt, org, tactic="defense-evasion").status_code == HTTPStatus.UNPROCESSABLE_ENTITY


def _report(c: UserClient, db: Any, inv_id: str, **fields: Any) -> None:
    """A TTP report on the board, then set to `fields` as older data might hold it."""
    made = c.ok("post", f"/v1/investigations/{inv_id}/ttp-reports", json={"attack_id": "T1071.001"})
    report = db.get(TTPReport, made["id"])
    for name, value in fields.items():
        setattr(report, name, value)
    db.commit()


def test_a_tactic_counts_the_teams_ttp_reports_under_it(org, db):
    technique = {t.attack_id: t.tactics for t in db.scalars(select(Technique)).all()}
    one, several = "T1071.001", next(a for a, tactics in technique.items() if len(tactics) > 1)
    assert technique[one] == ["command-and-control"]
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    _report(org.lead, db, inv, tactic="exfiltration")  # under its own tactic, whatever its technique's
    _report(org.lead, db, inv, attack_id=one, tactic=None)  # under its technique's only one
    _report(org.lead, db, inv, attack_id=several, tactic=None)  # its technique has several: under none
    _report(org.lead, db, inv, attack_id=None, tactic=None)  # no technique: under none
    _report(org.lead, db, inv, tactic="exfiltration", status="withdrawn")
    other_ws = org.workspace("Second team")
    other = org.person("other-team@other.test", [{"role": "lead", "workspace_id": other_ws}])
    _report(other, db, new_board(other, other_ws, complete=False)["id"], tactic="exfiltration")

    for reader in (org.lead, org.mgmt, org.intel_lead):
        counts = {t["id"]: t["ttp_reports"] for t in plan_list(reader, org)["tactics"] if t["ttp_reports"]}
        assert counts == {"exfiltration": 1, "command-and-control": 1}


# ---- the requirements a hypothesis supports ----------------------------------------------------------------


def _another_organizations_requirement(db) -> str:
    """A requirement on another organization's list; its id."""
    r = Requirement(org_id=another_org(db, "elsewhere", "root@elsewhere.test", PASSWORD).id, text="Theirs?")
    db.add(r)
    db.commit()
    return r.id


def test_a_hypothesis_supports_requirements_on_the_list_in_its_order(org):
    first, second, third = (requirement(org, t) for t in ("A?", "B?", "C?"))
    org.mgmt.ok("put", "/v1/requirements/order", json={"ids": [third, first, second]})

    h = added(org.mgmt, org, requirement_ids=[second, third, third])
    after = edited(org.mgmt, org, h["id"], requirement_ids=[first, third])

    assert h["requirement_ids"] == [third, second]
    assert after["requirement_ids"] == [third, first]
    assert edited(org.mgmt, org, h["id"], requirement_ids=[])["requirement_ids"] == []


def test_a_requirement_that_is_not_on_the_list_is_not_supported(org, hunter, db):
    closed = requirement(org, "Closed?")
    close_requirement(org, closed)
    suggested = hunter.ok("post", "/v1/requirements", json={"text": "Suggested?"})["id"]
    elsewhere = _another_organizations_requirement(db)
    h = added(org.mgmt, org)
    refusals = {
        "req_none": "That requirement was not found",
        closed: "That requirement is closed",
        suggested: "That requirement is waiting for approval",
        elsewhere: "That requirement was not found",
    }

    for req_id, message in refusals.items():
        refused = [
            add(org.mgmt, org, requirement_ids=[req_id]),
            edit(org.mgmt, org, h["id"], requirement_ids=[req_id]),
            edit(hunter, org, h["id"], requirement_ids=[req_id]),
        ]
        assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)
    assert add(org.mgmt, org, requirement_ids=[""]).status_code == HTTPStatus.UNPROCESSABLE_ENTITY


def test_a_requirement_closed_as_its_hypotheses_are_saved_is_refused(org, monkeypatch):
    req_id, h = requirement(org), added(org.mgmt, org)
    hold = suggesting.hold

    def closed_meanwhile(db, ws, *rows):
        """Someone closes it after the route has read it, and before it takes the team's row."""
        with new_session() as other:
            other.get_one(Requirement, req_id).status = RequirementStatus.CLOSED
            other.commit()
        hold(db, ws, *rows)

    monkeypatch.setattr(suggesting, "hold", closed_meanwhile)

    r = set_supporting(org.mgmt, org, req_id, [h["id"]])

    assert outcomes([r]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement is closed")]


def test_a_requirement_closed_later_stays_tied_and_is_not_shown(org):
    kept, closed, new = (requirement(org, t) for t in ("A?", "B?", "C?"))
    h = added(org.mgmt, org, requirement_ids=[kept, closed])
    close_requirement(org, closed)
    assert listed(org.lead, org, h["id"])["requirement_ids"] == [kept]

    # someone who sees only what is on the list changes which it supports
    after = edited(org.mgmt, org, h["id"], requirement_ids=[new])

    assert after["requirement_ids"] == [new]
    org.mgmt.ok("patch", f"/v1/requirements/{closed}", json={"status": "open"})
    assert listed(org.lead, org, h["id"])["requirement_ids"] == [new, closed]


def test_a_requirements_hypotheses_are_chosen_from_its_side(org):
    req_id, other_req = requirement(org, "A?"), requirement(org, "B?")
    first = added(org.mgmt, org, "First", requirement_ids=[req_id, other_req])
    second, third = added(org.mgmt, org, "Second"), added(org.mgmt, org, "Third")

    r = set_supporting(org.intel_lead, org, req_id, [second["id"], third["id"], third["id"]])

    assert r.json() == {"ok": True}
    shown = {h["text"]: h["requirement_ids"] for h in plan_list(org.lead, org)["hypotheses"]}
    assert shown == {"First": [other_req], "Second": [req_id], "Third": [req_id]}
    assert listed(org.lead, org, first["id"])["updated_at"] > first["updated_at"]
    set_supporting(org.mgmt, org, req_id, [])
    assert listed(org.lead, org, second["id"])["requirement_ids"] == []


def test_only_hypotheses_on_this_plan_are_chosen_for_a_requirement(org, hunter):
    req_id = requirement(org)
    h, suggested = added(org.mgmt, org), added(hunter, org, "Suggested")
    change = edited(hunter, org, h["id"], text="Other words")["change"]["id"]
    other_team = f"/v1/workspaces/{org.workspace('Second team')}/plan/hypotheses"
    elsewhere = org.mgmt.ok("post", other_team, json={"tactic": TACTIC, "text": "Elsewhere"})["id"]

    refused = [set_supporting(org.mgmt, org, req_id, [h["id"], i]) for i in (suggested["id"], change, elsewhere)]

    assert outcomes(refused) == [
        (HTTPStatus.CONFLICT, "Approve the suggested hypothesis first"),
        (HTTPStatus.NOT_FOUND, "The hypothesis was not found"),
        (HTTPStatus.NOT_FOUND, "The hypothesis was not found"),
    ]
    assert listed(org.lead, org, h["id"])["requirement_ids"] == []  # nothing half-done


def test_only_a_requirement_on_the_list_has_hypotheses_chosen_for_it(org, hunter):
    closed = requirement(org)
    close_requirement(org, closed)
    h = added(org.mgmt, org)

    refused = [
        set_supporting(org.mgmt, org, "req_none", [h["id"]]),
        set_supporting(org.mgmt, org, closed, [h["id"]]),
        set_supporting(hunter, org, requirement(org), [h["id"]]),
    ]

    assert outcomes(refused) == [
        (HTTPStatus.NOT_FOUND, "The requirement was not found"),
        (HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement is closed"),
        (HTTPStatus.FORBIDDEN, "Only Management and the Intel cell choose which hypotheses support a requirement"),
    ]


# ---- audit and live updates -------------------------------------------------------------------------------


def test_each_change_to_the_hypotheses_is_audited(org, db):
    req_id = requirement(org)
    h = added(org.mgmt, org)
    edited(org.mgmt, org, h["id"], verdict="supported", requirement_ids=[req_id])
    set_supporting(org.mgmt, org, req_id, [])
    set_supporting(org.mgmt, org, req_id, [])  # changes nothing
    remove(org.mgmt, org, h["id"])

    rows = db.scalars(select(AuditLog).where(AuditLog.action.like("plan.%")).order_by(AuditLog.id)).all()

    assert [(a.action, a.target_id) for a in rows] == [
        ("plan.hypothesis_added", h["id"]),
        ("plan.hypothesis_changed", h["id"]),
        ("plan.requirement_hypotheses_set", req_id),
        ("plan.hypothesis_removed", h["id"]),
    ]
    assert rows[1].detail == {"workspace_id": org.ws_id, "fields": ["verdict", "requirement_ids"]}


def test_every_change_reaches_the_team_the_intel_cell_and_management(org, hunter, monkeypatch):
    req_id, h, waiting = requirement(org), added(org.mgmt, org), added(hunter, org, "Suggested")
    sent: list[tuple[str, str, Any]] = []
    monkeypatch.setattr(
        "bluemeld.plan.service.publish", lambda _db, topic, kind, **data: sent.append((topic, kind, data))
    )
    told = [
        (f"ws:{org.ws_id}", "plan", {}),
        ("intel", "plan", {"workspace_id": org.ws_id}),
        ("mgmt", "plan", {"workspace_id": org.ws_id}),
    ]

    changes: list[Callable[[], Any]] = [
        partial(added, org.mgmt, org, "Another"),
        partial(edited, org.mgmt, org, h["id"], why="Because"),
        partial(edited, hunter, org, h["id"], why="Because of this"),
        partial(edited, hunter, org, waiting["id"], why="In other words"),
        partial(set_supporting, org.mgmt, org, req_id, [h["id"]]),
        partial(remove, org.mgmt, org, h["id"]),
    ]
    for change in changes:
        sent.clear()
        change()
        assert sent == told
