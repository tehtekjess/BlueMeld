"""Which investigations a team's plan names to each of its readers (SPEC 2.21, 3.12): the ones the reader may open.
Management, whose view setting may keep some from it, is never told that there are others."""

from __future__ import annotations

import json
from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board, prepare_version, to_management
from plan_kit import (
    added,
    answer,
    ask,
    board,
    done,
    link,
    link_board,
    listed_question,
    plan_list,
    set_level,
    set_owner,
    unlinked,
    worked_in,
)
from small_org import SmallOrg

VIEWS = ("reviewed", "live")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def mgmt(org: SmallOrg) -> UserClient:
    """Someone in Management and nothing else, cleared for AMBER."""
    return org.person("chief@other.test", [{"role": "management"}])


@pytest.fixture
def q(org: SmallOrg) -> str:
    """A question on the team's plan; its id."""
    return str(done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))["id"])


def _view(org: SmallOrg, view: str) -> None:
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"management_view": view}})


def _reported(org: SmallOrg, tlp: str = "AMBER") -> str:
    """An investigation of the team's with a TTP report sent to Management, marked `tlp`; its id."""
    made = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, made["ttp"]["id"], tlp)
    return made["id"]


def _opens(c: UserClient, inv_id: str) -> bool:
    """Whether `c` can open an investigation, in their own area."""
    urls = (f"/v1/investigations/{inv_id}", f"/v1/management/investigations/{inv_id}")
    return any(c.get(url).status_code == 200 for url in urls)


# ---- Management's view setting ----------------------------------------------------------------------------


def test_by_default_management_is_shown_only_the_investigations_a_report_relies_on(org, mgmt, q):
    reported, working = _reported(org), board(org.lead, org)
    done(link(org.lead, org, q, [reported, working]))

    assert worked_in(org.lead, org, q) == worked_in(org.intel_lead, org, q) == [reported, working]
    assert worked_in(mgmt, org, q) == [reported]


def test_reading_live_management_is_shown_every_investigation(org, mgmt, q):
    reported, working, loose = _reported(org), board(org.lead, org), board(org.lead, org, "Nothing yet")
    done(link(org.lead, org, q, [reported, working]))

    _view(org, "live")

    assert worked_in(mgmt, org, q) == [reported, working]
    assert unlinked(mgmt, org) == unlinked(org.lead, org) == [loose]


def test_by_default_management_is_told_only_of_the_unlinked_investigations_it_can_open(org, mgmt):
    reported, working = _reported(org), board(org.lead, org)

    assert unlinked(org.lead, org) == [reported, working]
    assert unlinked(mgmt, org) == [reported]


def test_management_is_not_shown_an_investigation_whose_reports_are_above_its_clearance(org, mgmt, q):
    secret = _reported(org, tlp="RED")
    done(link(org.lead, org, q, [secret]))

    assert worked_in(mgmt, org, q) == []
    assert worked_in(org.mgmt, org, q) == [secret]  # cleared for RED


def test_an_investigation_comes_to_be_shown_once_a_report_on_it_is_sent(org, mgmt, q):
    made = new_board(org.lead, org.ws_id)
    done(link(org.lead, org, q, [made["id"]]))
    tid = made["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/submit")
    prepare_version(org.intel_lead, tid)
    assert worked_in(mgmt, org, q) == []

    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")

    assert worked_in(mgmt, org, q) == [made["id"]]


@pytest.mark.parametrize("view", VIEWS)
def test_the_plan_names_the_investigations_each_reader_can_open_and_no_others(org, mgmt, q, view):
    """The plan's rule and the rule of the investigation's own page are the same one, whoever reads it."""
    boards = [_reported(org), _reported(org, tlp="RED"), board(org.lead, org), org.draft_board()]
    for inv in boards[:3]:
        done(link(org.lead, org, q, [inv]))
    _view(org, view)
    also_gold = org.person("both@other.test", [{"role": "management"}, {"role": "gold"}])

    for c in (org.lead, org.intel_lead, org.mgmt, mgmt, also_gold):
        listed = plan_list(c, org)
        named = [inv["id"] for each in listed["questions"] for inv in each["investigations"]]
        named += [inv["id"] for inv in listed["unlinked"]]
        assert sorted(named) == sorted(inv for inv in boards if _opens(c, inv)), c.me["user"]["name"]


@pytest.mark.parametrize("view", VIEWS)
def test_nothing_the_plan_sends_management_says_that_there_is_another_investigation(org, mgmt, q, view):
    """Not in the list, and not in what comes back when it changes a question."""
    hidden, loose = board(org.lead, org, "Beacon from WKS-OPS-11"), board(org.lead, org, "Nobody's yet")
    before = plan_list(mgmt, org)
    _view(org, view)
    done(link(org.lead, org, q, [hidden]))

    said = [plan_list(mgmt, org), done(answer(mgmt, org, q)), done(set_level(mgmt, org, q, "high"))]
    said.append(done(set_owner(mgmt, org, q, org.lead.me["user"]["id"])))

    mentions = [inv in json.dumps(each) for each in said for inv in (hidden, loose)]
    if view == "live":
        assert mentions == [True, True] + [True, False] * 3
    else:
        assert not any(mentions)
        assert _shape(said[0]) == _shape(before)  # no count, no flag and no gap


def _shape(listed: dict[str, Any]) -> list[Any]:
    """What a plan's list says about investigations: those of each question, the unlinked, and who may link them."""
    return [[each["investigations"] for each in listed["questions"]], listed["unlinked"], listed["links"]]


def test_a_question_from_gold_shows_management_no_more_of_the_plan(org, q):
    """Someone in Management who is in Gold too opens an investigation for a question, but not as Management, and the
    plan is read as Management."""
    inv = board(org.lead, org)
    done(link(org.lead, org, q, [inv]))
    org.lead.ok("post", f"/v1/investigations/{inv}/assistance-requests", json={"question": "Which EDR?"})

    assert org.mgmt.get(f"/v1/investigations/{inv}").status_code == 200  # through Gold
    assert worked_in(org.mgmt, org, q) == []


# ---- the team and the Intel cell --------------------------------------------------------------------------


def test_someone_in_management_who_is_on_the_team_reads_the_plan_as_the_team(org, q):
    both = org.person("both@other.test", [{"role": "management"}, {"role": "investigator", "workspace_id": org.ws_id}])
    inv = board(org.lead, org)

    done(link_board(both, inv, [q]))

    assert worked_in(both, org, q) == [inv] and plan_list(both, org)["links"] is True


def test_the_plan_names_no_other_teams_investigations(org, q):
    other_ws = org.workspace("Another team")
    other = org.person("other@other.test", [{"role": "lead", "workspace_id": other_ws}])
    other.ok("post", f"/v1/workspaces/{other_ws}/investigations", json={"title": "Theirs"})
    _view(org, "live")

    for c in (org.lead, org.intel_lead, org.mgmt):
        assert (unlinked(c, org), listed_question(c, org, q)["investigations"]) == ([], [])
