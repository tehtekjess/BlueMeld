"""What a question's investigation plan tells each of its readers about the investigations its technical questions are
worked in, and the cards their results cite (SPEC 2.21, 3.12). Management, whose view setting may keep an investigation
from it, is never told that there is one, and reads of a card what its own view of the investigation shows it."""

from __future__ import annotations

import json
from typing import Any

import pytest

from bluemeld.boards.models import Card, CardKind

from conftest import UserClient
from helpers import new_board, to_management
from plan_kit import (
    add_row,
    added,
    answer,
    ask,
    board,
    cite,
    done,
    link,
    only_row,
    plan_list,
    post_card,
    source,
    steps_of,
    work_in,
)
from small_org import SmallOrg

VIEWS = ("reviewed", "live")
RAW = "2026-09-20T10:00:00Z proxy src=WKS-OPS-11"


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


def _worked(org: SmallOrg, q: str, inv: str, cards: list[str]) -> dict[str, Any]:
    """A technical question of `q` worked in an investigation, whose result cites these cards of it."""
    done(link(org.lead, org, q, [inv]))
    new = done(add_row(org.lead, org, q, sources=[source("EDR", "file_open *.docm")]))
    done(work_in(org.lead, org, new["id"], inv))
    return done(cite(org.lead, org, steps_of(new)[0]["id"], cards))


def _labels(row: dict[str, Any]) -> list[str]:
    ((step),) = steps_of(row)
    return [card["label"] for card in step["cards"]]


@pytest.mark.parametrize("view", VIEWS)
def test_management_is_told_of_an_investigation_it_may_open_and_of_no_other(org, mgmt, q, view):
    """A technical question worked in one it can't reads as one that none works: not that there is one, nor that its
    result cites anything."""
    inv = board(org.lead, org)
    row = _worked(org, q, inv, [post_card(org.lead, inv)])
    _view(org, view)

    seen = only_row(mgmt, org, q)

    assert only_row(org.intel_lead, org, q) == only_row(org.lead, org, q) == row
    if view == "live":
        assert seen == row
    else:
        hidden = [{**s, "steps": [{**k, "cards": []} for k in s["steps"]]} for s in row["sources"]]
        assert seen == {**row, "investigation": None, "sources": hidden}


@pytest.mark.parametrize("view", VIEWS)
def test_nothing_the_plan_sends_management_names_one_it_cant_open(org, mgmt, q, view):
    inv = board(org.lead, org, "Beacon from WKS-OPS-11")
    card = post_card(org.lead, inv, "Two of the directors")
    _worked(org, q, inv, [card])
    _view(org, view)

    said = [only_row(mgmt, org, q), plan_list(mgmt, org), done(answer(mgmt, org, q))]

    mentions = [[each in json.dumps(one) for each in (inv, card)] for one in said]
    if view == "live":
        assert mentions == [[True, True], [True, False], [True, False]]
    else:
        assert not any(any(each) for each in mentions)


def test_an_investigation_comes_to_be_shown_once_a_report_on_it_is_sent(org, mgmt, q):
    made = new_board(org.lead, org.ws_id)
    _worked(org, q, made["id"], [])
    assert only_row(mgmt, org, q)["investigation"] is None

    to_management(org.lead, org.intel_lead, made["ttp"]["id"], "AMBER")

    assert only_row(mgmt, org, q)["investigation"]["id"] == made["id"]


def test_management_reads_no_raw_evidence_in_the_name_of_a_card(org, mgmt, q):
    """Its own view of the investigation shows the card without its text, and so does this."""
    made = new_board(org.lead, org.ws_id)
    note = post_card(org.lead, made["id"], "Looks like a beacon")
    _worked(org, q, made["id"], [made["card"]["id"], note])
    _view(org, "live")
    assert _labels(only_row(mgmt, org, q)) == ["proxy log", "Looks like a beacon"]

    org.lead.ok("patch", f"/v1/evidence/{made['evidence']['id']}", json={"caption": ""})

    assert _labels(only_row(mgmt, org, q)) == ["Evidence", "Looks like a beacon"]
    assert _labels(only_row(org.lead, org, q))[0].startswith(RAW)
    live = mgmt.ok("get", f"/v1/management/investigations/{made['id']}")
    assert RAW not in json.dumps(live)  # the rule it follows


def test_management_is_not_told_of_the_coachs_cards(org, db, mgmt, q):
    """Its own view of the investigation doesn't list them."""
    inv = board(org.lead, org)
    note = post_card(org.lead, inv, "Looks like a beacon")
    _worked(org, q, inv, [note])
    db.get(Card, note).kind = CardKind.COACH
    db.commit()
    _view(org, "live")

    assert _labels(only_row(mgmt, org, q)) == []
    assert _labels(only_row(org.lead, org, q)) == ["Looks like a beacon"]


def test_someone_in_management_who_is_on_the_team_reads_it_as_the_team(org, q):
    both = org.person("both@other.test", [{"role": "management"}, {"role": "investigator", "workspace_id": org.ws_id}])
    made = new_board(org.lead, org.ws_id)
    org.lead.ok("patch", f"/v1/evidence/{made['evidence']['id']}", json={"caption": ""})
    row = _worked(org, q, made["id"], [made["card"]["id"]])

    assert only_row(both, org, q) == row
    assert _labels(row)[0].startswith(RAW)
