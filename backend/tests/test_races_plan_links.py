"""Two requests at the same instant about the links between a team's questions and its investigations (SPEC 4.22), as
test_races_plan.py tests its hypotheses. A link made as its investigation is merged goes to the one that survives, one
made as retention takes the investigation goes with it, and neither request waits for the other for ever: PostgreSQL
shows it when two take their rows in opposite orders, and SQLite, which has one lock for all writes, can't."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from fastapi import FastAPI
from sqlalchemy.orm import Session

from bluemeld import retention, worker
from bluemeld.boards import service as board_service
from bluemeld.boards.models import Investigation
from bluemeld.core import locks
from bluemeld.plan import links, questions

from conftest import UserClient
from helpers import at_once, held_together, new_board, outcomes, tab, to_management
from plan_kit import (
    MEANWHILE_SECONDS,
    added,
    another_question,
    ask,
    board,
    close,
    done,
    just_before_the_lock,
    link,
    link_board,
    merge,
    past_retention,
    plan_list,
    remove_question,
    served_by,
    stored_links,
    unlinked,
    worked_in,
)
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
MERGED = (HTTPStatus.CONFLICT, "Investigation #1 was merged into another one, which has its links now")
EMPTIED = (
    HTTPStatus.CONFLICT,
    "Investigation #1 is past its retention and was emptied, so it can't be linked to a question",
)
QUESTION_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
BOARD_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The investigation was not found")
MERGED_MEANWHILE = (
    HTTPStatus.CONFLICT,
    "Someone else merged one of these boards at the same moment; reload them and try again",
)
FROM_QUESTION = (links, "change_for_question")
FROM_BOARD = (links, "change_for_board")
MERGING = (board_service, "merge_into")
CLOSING = (board_service, "close_investigation")

Request = Callable[[], Any]


@dataclass(frozen=True)
class Team:
    """A team with a hypothesis and a question on its plan, its lead (`org.lead`) and an investigator who isn't, each
    with a tab of their own for every request that is sent at the same instant."""

    app: FastAPI
    org: SmallOrg
    hunter: UserClient
    hyp: str
    q: str
    db: Session
    patch: pytest.MonkeyPatch

    def tab(self, c: UserClient) -> UserClient:
        """Another tab of someone's."""
        return tab(self.app, c)

    def race(self, targets: Sequence[tuple[Any, str]], sends: Sequence[Request]) -> list[tuple[int, Any]]:
        """What comes of `sends`, which all reach the functions in `targets` at the same instant."""
        with held_together(self.patch, targets, len(sends)):
            return outcomes(at_once(sends))

    def stored(self) -> set[tuple[str, str]]:
        """Every link that is stored: its question and its investigation."""
        return stored_links(self.db)

    def linking(self, add: Sequence[str], remove: Sequence[str] = ()) -> Request:
        """The investigator's request to link the question to investigations, and to unlink it from others."""
        return partial(link, self.tab(self.hunter), self.org, self.q, add, remove)

    def board_linking(self, inv_id: str, add: Sequence[str]) -> Request:
        """The Intel cell's request to link an investigation to questions."""
        return partial(link_board, self.tab(self.org.intel_lead), inv_id, add)

    def merging(self, dup: str, survivor: str) -> Request:
        """The lead's request to merge an investigation into another."""
        return partial(merge, self.tab(self.org.lead), dup, survivor)

    def closing(self, inv_id: str, **fields: Any) -> Request:
        """The lead's request to close an investigation."""
        return partial(close, self.tab(self.org.lead), inv_id, **fields)


@pytest.fixture
def team(app, db, monkeypatch):
    org = SmallOrg(app, db)
    hunter = org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    for c in (org.lead, org.intel_lead):  # signed in before anything is held
        c.ok("get", "/v1/me")
    hyp = str(added(org.mgmt, org)["id"])
    q = str(done(ask(org.mgmt, org, hypothesis_id=hyp))["id"])
    return Team(app, org, hunter, hyp, q, db, monkeypatch)


@pytest.fixture
def two(team: Team) -> tuple[str, str]:
    """Two investigations of the team's, by id: the second is the one to keep."""
    return board(team.hunter, team.org), board(team.hunter, team.org, "The same beacon")


# ---- a merge ----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("side", ["question", "investigation"])
def test_a_link_made_as_its_investigation_is_merged_goes_to_the_survivor(team, two, side):
    dup, survivor = two
    from_question = side == "question"
    send = team.linking([dup]) if from_question else team.board_linking(dup, [team.q])

    linked, merged = team.race(
        [FROM_QUESTION if from_question else FROM_BOARD, MERGING], [send, team.merging(dup, survivor)]
    )

    assert merged == OK and linked in (OK, MERGED)
    assert team.stored() == ({(team.q, survivor)} if linked == OK else set())


def test_a_link_to_the_survivor_made_as_the_duplicates_come_to_it_is_one_link(team, two):
    dup, survivor = two
    done(team.linking([dup])())

    came = team.race([FROM_BOARD, MERGING], [team.board_linking(survivor, [team.q]), team.merging(dup, survivor)])

    assert came == [OK, OK]
    assert team.stored() == {(team.q, survivor)}


def test_a_link_taken_back_as_its_investigation_is_merged_is_taken_back_or_moved(team, two):
    dup, survivor = two
    done(team.linking([dup])())

    unlinking, merged = team.race([FROM_QUESTION, MERGING], [team.linking([], [dup]), team.merging(dup, survivor)])

    assert merged == OK and unlinking in (OK, MERGED)
    assert team.stored() == (set() if unlinking == OK else {(team.q, survivor)})


def test_links_changed_on_every_side_as_two_investigations_are_merged_end_in_one_place(team, two):
    """Nobody is refused for having waited on somebody else: each takes its rows in the same order."""
    dup, survivor = two
    other = another_question(team.org, team.hyp)
    sends = [
        team.linking([survivor, dup]),
        team.board_linking(survivor, [other, team.q]),
        team.merging(dup, survivor),
    ]

    from_question, from_board, merged = team.race([FROM_QUESTION, FROM_BOARD, MERGING], sends)

    assert (from_board, merged) == (OK, OK) and from_question in (OK, MERGED)
    assert team.stored() == {(team.q, survivor), (other, survivor)}


def test_a_link_is_refused_by_a_merge_made_while_it_waited(team, two):
    """What was read before the rows were held is read again: the investigation was merged in between."""
    dup, survivor = two
    just_before_the_lock(team.patch, Investigation, dup, status="merged", merged_into_id=survivor)

    assert outcomes([team.linking([dup])()]) == [MERGED]
    assert team.stored() == set()


# ---- closing ----------------------------------------------------------------------------------------------


def test_a_link_made_as_its_investigation_closes_stays(team, two):
    inv, _ = two

    came = team.race([FROM_QUESTION, CLOSING], [team.linking([inv]), team.closing(inv)])

    assert came == [OK, OK]
    assert team.stored() == {(team.q, inv)}


def test_links_made_while_closing_and_from_the_plan_at_once_are_all_kept(team, two):
    inv, other_inv = two
    other = another_question(team.org, team.hyp)

    came = team.race(
        [FROM_BOARD, FROM_QUESTION],
        [team.closing(inv, plan_questions={"add": [other]}), team.linking([other_inv, inv])],
    )

    assert came == [OK, OK]
    assert team.stored() == {(team.q, inv), (team.q, other_inv), (other, inv)}


def test_what_an_investigation_closed_as_it_is_merged_served_goes_to_the_survivor(team, two):
    dup, survivor = two
    closing = team.closing(dup, plan_questions={"add": [team.q]})

    closed, merged = team.race([FROM_BOARD, MERGING], [closing, team.merging(dup, survivor)])

    assert closed in (OK, MERGED) and merged in (OK, MERGED_MEANWHILE)
    where = survivor if merged == OK else dup
    assert team.stored() == ({(team.q, where)} if closed == OK else set())


# ---- removing the question --------------------------------------------------------------------------------


def _sends(team: Team, inv: str) -> dict[str, tuple[Request, tuple[Any, str]]]:
    """Every way to link a question, with the function it reaches."""
    start = {"title": "Beacon", "plan_question_id": team.q}
    post = partial(team.tab(team.hunter).post, f"/v1/workspaces/{team.org.ws_id}/investigations", json=start)
    return {
        "from the question": (team.linking([inv]), FROM_QUESTION),
        "from the investigation": (team.board_linking(inv, [team.q]), FROM_BOARD),
        "as one is started": (post, FROM_BOARD),
    }


@pytest.mark.parametrize("how", ["from the question", "from the investigation", "as one is started"])
def test_a_link_made_as_its_question_is_taken_off_the_plan_shows_nowhere(team, two, how):
    inv, loose = two
    send, target = _sends(team, inv)[how]
    removing = partial(remove_question, team.tab(team.org.mgmt), team.org, team.q)

    linked, removed = team.race([target, (questions, "remove")], [send, removing])

    assert removed == OK and linked in (OK, CREATED, QUESTION_NOT_FOUND)
    assert plan_list(team.hunter, team.org)["questions"] == [] and served_by(team.hunter, inv) == []
    on_the_plan = unlinked(team.hunter, team.org)
    assert on_the_plan[:2] == [inv, loose]
    assert len(on_the_plan) == (3 if linked == CREATED else 2)  # one refused was not started


# ---- retention --------------------------------------------------------------------------------------------


def _past_retention(team: Team, *, kept: bool) -> str:
    """A closed investigation past its retention, which the sweep empties (`kept`) or removes; its id."""
    made = new_board(team.org.lead, team.org.ws_id)
    if kept:
        version = to_management(team.org.lead, team.org.intel_lead, made["ttp"]["id"])
        team.org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    done(close(team.org.lead, made["id"]))
    past_retention(team.org, team.patch)
    return made["id"]


@pytest.mark.parametrize(("kept", "refusal"), [(True, EMPTIED), (False, BOARD_NOT_FOUND)], ids=["emptied", "removed"])
def test_a_link_made_as_retention_takes_its_investigation_goes_with_it(team, kept, refusal):
    inv = _past_retention(team, kept=kept)
    swept: list[int] = []

    with held_together(team.patch, [FROM_QUESTION, (worker, "_sweep")], 2):
        linked, _ = at_once([team.linking([inv]), lambda: swept.append(worker.retention_sweep())])

    assert swept == [1] and outcomes([linked])[0] in (OK, refusal)
    assert (team.stored(), worked_in(team.hunter, team.org, team.q)) == (set(), [])


def test_a_link_asked_for_while_retention_empties_its_investigation_waits_and_is_refused(team):
    """The sweep has taken the investigation's rows away and not yet committed: a link made then would be left on an
    investigation that has nothing in it."""
    inv = _past_retention(team, kept=True)
    rivals: list[Any] = []
    delete_unlinked = retention.delete_unlinked

    with ThreadPoolExecutor(max_workers=1) as pool:

        def meanwhile(db: Session, inv_id: str) -> int:
            """Goes on once the rival is done, or has waited for what the sweep holds."""
            rivals.append(pool.submit(team.linking([inv])))
            wait(rivals, timeout=MEANWHILE_SECONDS)
            return delete_unlinked(db, inv_id)

        team.patch.setattr(retention, "delete_unlinked", meanwhile)
        assert worker.retention_sweep() == 1

    assert outcomes([rival.result() for rival in rivals]) == [EMPTIED]
    assert team.stored() == set()


def test_an_investigation_reopened_as_retention_comes_to_it_is_kept(team):
    """The sweep reads what is past its retention, and only then takes the investigation's row: one that was reopened
    in between is not past anything."""
    inv = _past_retention(team, kept=False)

    def reopened_first(db: Session, row: Any) -> None:
        team.org.lead.ok("post", f"/v1/investigations/{inv}/reopen")
        locks.lock(db, row)

    team.patch.setattr(worker, "lock", reopened_first)

    assert worker.retention_sweep() == 0
    header = team.hunter.ok("get", f"/v1/investigations/{inv}")["investigation"]
    assert header["raw_status"] == "open"


# ---- two people -------------------------------------------------------------------------------------------


def test_two_people_linking_and_unlinking_one_pair_leave_it_one_way(team, two):
    inv, _ = two
    unlinking = partial(link, team.tab(team.org.intel_lead), team.org, team.q, [], [inv])

    came = team.race([FROM_QUESTION], [team.linking([inv]), unlinking])

    assert came == [OK, OK]
    assert team.stored() in (set(), {(team.q, inv)})


def test_one_pair_linked_from_both_sides_at_once_is_linked_once(team, two):
    inv, _ = two

    came = team.race([FROM_QUESTION, FROM_BOARD], [team.linking([inv]), team.board_linking(inv, [team.q])])

    assert came == [OK, OK]
    assert team.stored() == {(team.q, inv)}


def test_two_people_changing_one_questions_links_at_once_keep_both_changes(team, two):
    first, second = two
    third = board(team.hunter, team.org, "A third one")
    done(team.linking([first])())
    adding = partial(link, team.tab(team.org.intel_lead), team.org, team.q, [third])

    came = team.race([FROM_QUESTION], [team.linking([second], [first]), adding])

    assert came == [OK, OK]
    assert team.stored() == {(team.q, second), (team.q, third)}
