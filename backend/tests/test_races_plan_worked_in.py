"""Two requests at the same instant about the investigation that works a technical question, or the cards its results
cite (SPEC 4.22), as test_races_plan_links.py tests the links. Whatever comes first, a technical question ends on an
investigation that is linked to its question, or on none; its results cite the cards of that one; and neither request
waits for the other for ever, which PostgreSQL shows and SQLite, with one lock for all writes, can't."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.boards import service as board_service
from bluemeld.boards.models import Card, Investigation
from bluemeld.plan import links, questions, row_boards, row_cards, row_results, row_work, rows
from bluemeld.plan.row_models import PlanRow, PlanStepCard

from conftest import UserClient
from helpers import at_once, held_together, new_board, outcomes, tab, to_management
from plan_kit import (
    add_row,
    added,
    as_sent,
    ask,
    board,
    cite,
    cited,
    close,
    delete_card,
    done,
    during,
    just_before_the_lock,
    link,
    merge,
    only_row,
    past_retention,
    post_card,
    record_step,
    remove_question,
    remove_row,
    save_row,
    source,
    steps_of,
    stored_links,
    work_in,
)
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
NOT_LINKED = (HTTPStatus.CONFLICT, "Link the investigation to the question first")
NO_BOARD = (HTTPStatus.CONFLICT, "Say which investigation works it first")
SAVED = (HTTPStatus.CONFLICT, "Somebody saved this technical question meanwhile. See what changed, then save yours")
NOT_FOUND = (HTTPStatus.NOT_FOUND, "The technical question was not found")
STEP_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The query or action was not found")
BOARD_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The investigation was not found")
CARD_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The card was not found")
MERGED = (HTTPStatus.CONFLICT, "Investigation #1 was merged into another one, which has its links now")

WORKING = (row_work, "work_in")
CITING = (row_cards, "cite")
LINKING = (links, "change_for_question")
MERGING = (board_service, "merge_into")
SWEEPING = (worker, "_sweep")

Request = Callable[[], Any]
Target = tuple[Any, str]


@dataclass(frozen=True)
class Team:
    """A team with a question on its plan, a technical question under it with two queries, and an investigation linked
    to it (`inv`), which nothing is worked in yet. Each request sent at the same instant has a tab of its own."""

    patch: pytest.MonkeyPatch
    db: Session
    app: FastAPI
    q: str
    row: dict[str, Any]
    inv: str
    hunter: UserClient
    org: SmallOrg

    @property
    def step(self) -> str:
        """The first query; its id."""
        return str(steps_of(self.row)[0]["id"])

    def tab(self, c: UserClient) -> UserClient:
        """Another tab of someone's."""
        return tab(self.app, c)

    def race(self, targets: Sequence[Target], sends: Sequence[Request]) -> list[tuple[int, Any]]:
        """What comes of `sends`, which all reach the functions in `targets` at the same instant."""
        with held_together(self.patch, targets, len(sends)):
            return outcomes(at_once(sends))

    def now(self) -> dict[str, Any]:
        """The technical question as it is."""
        return only_row(self.hunter, self.org, self.q)

    def works(self) -> str | None:
        """The investigation that works it, by id."""
        works = self.now()["investigation"]
        return works["id"] if works else None

    def check(self) -> None:
        """What holds whatever came first: it is on an investigation linked to its question, or on none, and every
        card cited is on that one."""
        self.db.expire_all()
        row = self.db.get(PlanRow, self.row["id"])
        if row is None:
            return
        if row.investigation_id is not None:
            assert (row.question_id, row.investigation_id) in stored_links(self.db)
        cards = self.db.scalars(select(Card).join(PlanStepCard, PlanStepCard.card_id == Card.id)).all()
        assert {card.investigation_id for card in cards} <= {row.investigation_id}

    def working(self, inv_id: str | None) -> Request:
        """The investigator's request to say which investigation works it."""
        return partial(work_in, self.tab(self.hunter), self.org, self.row["id"], inv_id)

    def citing(self, *cards: str, remove: Sequence[str] = (), who: UserClient | None = None) -> Request:
        """The Intel cell's (or `who`'s) request to cite cards as what came of the first query."""
        return partial(cite, self.tab(who or self.org.intel_lead), self.org, self.step, cards, remove)

    def unlinking(self) -> Request:
        """The Intel cell's request to unlink the investigation from the question."""
        return partial(link, self.tab(self.org.intel_lead), self.org, self.q, [], [self.inv])

    def merging(self, survivor: str) -> Request:
        """The lead's request to merge the investigation into another."""
        return partial(merge, self.tab(self.org.lead), self.inv, survivor)


@pytest.fixture
def team(app, db, monkeypatch):
    org = SmallOrg(app, db)
    hunter = org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    for c in (org.lead, org.intel_lead):  # signed in before anything is held
        c.ok("get", "/v1/me")
    q = str(done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))["id"])
    row = done(add_row(hunter, org, q, sources=[source("EDR", "file_open *.docm", "process *.docm")]))
    inv = board(hunter, org)
    done(link(hunter, org, q, [inv]))
    return Team(monkeypatch, db, app, q, row, inv, hunter, org)


# ---- which investigation works it ------------------------------------------------------------------------


def test_set_to_an_investigation_as_that_is_unlinked_it_ends_on_none(team):
    came, unlinked = team.race([WORKING, LINKING], [team.working(team.inv), team.unlinking()])

    assert unlinked == OK and came in (OK, NOT_LINKED)
    assert team.works() is None
    team.check()


def test_set_to_an_investigation_as_that_is_merged_it_ends_on_the_survivor_or_is_refused(team):
    survivor = board(team.hunter, team.org, "The same beacon")

    came, merged = team.race([WORKING, MERGING], [team.working(team.inv), team.merging(survivor)])

    assert merged == OK and came in (OK, NOT_LINKED)
    assert team.works() == (survivor if came == OK else None)
    team.check()


def test_set_to_an_investigation_that_was_merged_while_it_waited_is_refused(team):
    """What was read before the rows were held is read again: the link went to the survivor in between."""
    survivor = board(team.hunter, team.org, "The same beacon")
    done(team.merging(survivor)())
    just_before_the_lock(team.patch, Investigation, team.inv, status="merged", merged_into_id=survivor)

    assert outcomes([team.working(team.inv)()]) == [NOT_LINKED]


def test_taken_to_another_investigation_as_the_first_is_merged_it_goes_there(team):
    survivor, other = board(team.hunter, team.org, "The same beacon"), board(team.hunter, team.org, "Another")
    done(link(team.hunter, team.org, team.q, [other]))
    done(team.working(team.inv)())

    came = team.race([WORKING, MERGING], [team.working(other), team.merging(survivor)])

    assert came == [OK, OK]
    assert team.works() == other
    team.check()


def test_unlinked_as_it_is_merged_the_technical_question_goes_with_the_link(team):
    survivor = board(team.hunter, team.org, "The same beacon")
    done(team.working(team.inv)())

    unlinked, merged = team.race([LINKING, MERGING], [team.unlinking(), team.merging(survivor)])

    assert merged == OK and unlinked in (OK, MERGED)
    assert team.works() == (None if unlinked == OK else survivor)
    team.check()


@pytest.mark.parametrize("what", ["worked in", "cited", "started from"])
def test_as_its_question_is_removed_neither_waits_for_the_other(team, what):
    done(team.working(team.inv)())
    second = board(team.hunter, team.org, "Another")
    done(link(team.hunter, team.org, team.q, [second]))
    url = f"/v1/workspaces/{team.org.ws_id}/investigations"
    start = {"title": "Beacon", "plan_row_id": team.row["id"]}
    change, target = {
        "worked in": (team.working(second), WORKING),
        "cited": (team.citing(post_card(team.hunter, team.inv)), CITING),
        "started from": (partial(team.tab(team.hunter).post, url, json=start), (row_work, "start_from")),
    }[what]
    sends = [change, partial(remove_question, team.tab(team.org.mgmt), team.org, team.q)]

    changed, removed = team.race([target, (questions, "remove")], sends)

    assert removed == OK
    assert changed in (OK, CREATED, NOT_FOUND, STEP_NOT_FOUND)
    boards = team.hunter.ok("get", url)
    assert len(boards) == (3 if changed == CREATED else 2)  # one that was refused was not started


def test_an_investigation_started_from_a_technical_question_as_that_is_removed(team):
    url = f"/v1/workspaces/{team.org.ws_id}/investigations"
    start = {"title": "Beacon", "plan_row_id": team.row["id"]}
    sends = [
        partial(team.tab(team.hunter).post, url, json=start),
        partial(remove_row, team.tab(team.org.lead), team.org, team.row["id"]),
    ]

    started, removed = team.race([(row_work, "start_from"), (rows, "remove")], sends)

    assert removed == OK and started in (CREATED, NOT_FOUND)
    assert len(team.hunter.ok("get", url)) == (2 if started == CREATED else 1)


def test_two_people_setting_it_at_once_leave_it_on_one_of_the_two(team):
    second = board(team.hunter, team.org, "Another")
    done(link(team.hunter, team.org, team.q, [second]))
    theirs = partial(work_in, team.tab(team.org.intel_lead), team.org, team.row["id"], second)

    came = team.race([WORKING], [team.working(team.inv), theirs])

    assert came == [OK, OK]
    assert team.works() in (team.inv, second)


def test_set_as_the_technical_question_is_saved_keeps_both(team):
    saving = partial(save_row, team.tab(team.org.lead), team.org, team.row, text="In better words?")

    came = team.race([WORKING, (rows, "save")], [team.working(team.inv), saving])

    assert came == [OK, OK]
    assert (team.works(), team.now()["text"]) == (team.inv, "In better words?")


# ---- retention -------------------------------------------------------------------------------------------


def _past_retention(team: Team, *, kept: bool) -> str:
    """A closed investigation linked to the question and past its retention, which the sweep empties (`kept`) or
    removes; its id."""
    made = new_board(team.org.lead, team.org.ws_id)
    if kept:
        version = to_management(team.org.lead, team.org.intel_lead, made["ttp"]["id"])
        team.org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    done(link(team.hunter, team.org, team.q, [made["id"]]))
    done(close(team.org.lead, made["id"]))
    return made["id"]


@pytest.mark.parametrize("kept", [True, False], ids=["emptied", "removed"])
def test_set_to_an_investigation_as_retention_takes_it_it_ends_on_none(team, kept):
    inv = _past_retention(team, kept=kept)
    past_retention(team.org, team.patch)
    swept: list[int] = []

    with held_together(team.patch, [WORKING, SWEEPING], 2):
        came, _ = at_once([team.working(inv), lambda: swept.append(worker.retention_sweep())])

    assert swept == [1] and outcomes([came])[0] in (OK, NOT_LINKED, BOARD_NOT_FOUND)
    now = team.now()
    assert (now["id"], now["text"], now["investigation"]) == (team.row["id"], team.row["text"], None)
    assert [k["id"] for k in steps_of(now)] == [k["id"] for k in steps_of(team.row)]
    team.check()


@pytest.mark.parametrize("forwards", [True, False], ids=["to the later", "to the earlier"])
def test_taken_from_one_investigation_to_another_as_retention_takes_both_it_ends_on_none(team, forwards):
    """The sweep holds one investigation after another, and the technical questions each works: a request that takes
    one between the two waits for both of them first."""
    boards = sorted(_past_retention(team, kept=kept) for kept in (True, False))
    first, second = boards if forwards else reversed(boards)
    done(team.working(first)())
    past_retention(team.org, team.patch)
    swept: list[int] = []

    with held_together(team.patch, [WORKING, SWEEPING], 2):
        came, _ = at_once([team.working(second), lambda: swept.append(worker.retention_sweep())])

    assert swept == [2] and outcomes([came])[0] in (OK, NOT_LINKED, BOARD_NOT_FOUND)
    assert team.works() is None
    team.check()


def test_a_card_cited_as_retention_takes_its_investigation_is_cited_no_more(team):
    inv = _past_retention(team, kept=True)
    done(team.working(inv)())
    cards = team.hunter.ok("get", f"/v1/investigations/{inv}/cards")
    past_retention(team.org, team.patch)
    swept: list[int] = []

    with held_together(team.patch, [CITING, SWEEPING], 2):
        came, _ = at_once([team.citing(cards[0]["id"]), lambda: swept.append(worker.retention_sweep())])

    assert swept == [1] and outcomes([came])[0] in (OK, NO_BOARD)
    assert (team.works(), cited(team.now())) == (None, [[], []])
    team.check()


# ---- the cards -------------------------------------------------------------------------------------------


def test_a_card_cited_as_it_is_deleted_is_cited_no_more(team):
    done(team.working(team.inv)())
    card = post_card(team.hunter, team.inv)
    deleting = partial(delete_card, team.tab(team.hunter), card)

    came, deleted = team.race([CITING, (board_service, "delete_card")], [team.citing(card), deleting])

    assert deleted == OK and came in (OK, CARD_NOT_FOUND)
    assert cited(team.now()) == [[], []]


@pytest.mark.parametrize("to", ["another", "none"])
def test_a_card_cited_as_its_technical_question_leaves_the_investigation_is_cited_no_more(team, to):
    done(team.working(team.inv)())
    card = post_card(team.hunter, team.inv)
    other = board(team.hunter, team.org, "Another")
    done(link(team.hunter, team.org, team.q, [other]))

    came, moved = team.race([CITING, WORKING], [team.citing(card), team.working(other if to == "another" else None)])

    assert moved == OK and came in (OK, NO_BOARD, CARD_NOT_FOUND)
    assert cited(team.now()) == [[], []]
    team.check()


def test_a_technical_question_taken_out_while_a_card_is_being_cited_waits_for_it(team):
    """The card is cited and not yet saved: taken out then, the technical question would not see it, and would be left
    citing a card of an investigation that it has left."""
    done(team.working(team.inv)())
    card = post_card(team.hunter, team.inv)
    other = board(team.hunter, team.org, "Another")
    done(link(team.hunter, team.org, team.q, [other]))
    calls = (row_boards, "hold_with_board")

    came = during(team.patch, team.citing(card), team.working(other), calls=calls)

    assert outcomes(came) == [OK, OK]
    assert (team.works(), cited(team.now())) == (other, [[], []])
    team.check()


def test_a_card_cited_as_its_investigation_is_merged_goes_with_it(team):
    done(team.working(team.inv)())
    survivor = board(team.hunter, team.org, "The same beacon")
    card = post_card(team.hunter, team.inv)

    came = team.race([CITING, MERGING], [team.citing(card), team.merging(survivor)])

    assert came == [OK, OK]
    assert (team.works(), cited(team.now())) == (survivor, [[card], []])
    team.check()


def test_a_card_cited_as_a_result_is_recorded_keeps_both(team):
    done(team.working(team.inv)())
    card = post_card(team.hunter, team.inv)
    recording = partial(record_step, team.tab(team.org.lead), team.org, team.step, outcome="found", note="Two")

    came = team.race([CITING, (row_results, "record")], [team.citing(card), recording])

    assert came == [OK, OK]
    now = team.now()
    assert (cited(now), steps_of(now)[0]["note"]) == ([[card], []], "Two")


def test_a_card_cited_as_its_query_is_taken_out_goes_with_it(team):
    done(team.working(team.inv)())
    card = post_card(team.hunter, team.inv)
    (edr,) = as_sent(team.row)["sources"]
    without = {**edr, "steps": edr["steps"][1:]}
    saving = partial(save_row, team.tab(team.org.lead), team.org, team.row, sources=[without])

    came, saved = team.race([CITING, (rows, "save")], [team.citing(card), saving])

    assert saved == OK and came in (OK, STEP_NOT_FOUND)
    assert cited(team.now()) == [[]]
    assert team.db.scalars(select(PlanStepCard)).all() == []


def test_two_people_citing_at_once_keep_both_changes(team):
    done(team.working(team.inv)())
    first, second, third = (post_card(team.hunter, team.inv, text) for text in ("One", "Two", "Three"))
    done(team.citing(first)())

    came = team.race([CITING], [team.citing(second, remove=[first]), team.citing(third, who=team.hunter)])

    assert came == [OK, OK]
    assert cited(team.now()) == [[second, third], []]


def test_one_card_cited_twice_at_once_is_cited_once(team):
    done(team.working(team.inv)())
    card = post_card(team.hunter, team.inv)

    came = team.race([CITING], [team.citing(card), team.citing(card, who=team.hunter)])

    assert came == [OK, OK]
    assert cited(team.now()) == [[card], []]
