"""The cards that what came of a query or an action cites (SPEC 2.21): cards of the investigation that works its
technical question, which the team and the Intel cell choose. Which investigation that is is in
test_plan_worked_in.py."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan.row_models import PlanStepCard

from conftest import UserClient
from helpers import outcomes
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
    link,
    live_updates,
    only_row,
    post_card,
    record_step,
    remove_row,
    save_row,
    source,
    steps_of,
    told,
    work_in,
)
from small_org import SmallOrg

CARD_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The card was not found")
STEP_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The query or action was not found")
NO_BOARD = (HTTPStatus.CONFLICT, "Say which investigation works it first")
READS = (HTTPStatus.FORBIDDEN, "Only the team and the Intel cell work on an investigation plan")
BOTH_WAYS = (
    HTTPStatus.UNPROCESSABLE_ENTITY,
    "Choose whether to cite each card or to leave it out, and not both",
)


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def q(org: SmallOrg) -> str:
    """A question on the team's plan; its id."""
    return str(done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))["id"])


@pytest.fixture
def inv(org: SmallOrg, hunter: UserClient, q: str) -> str:
    """An investigation linked to `q`; its id."""
    made = board(hunter, org)
    done(link(hunter, org, q, [made]))
    return made


@pytest.fixture
def row(org: SmallOrg, hunter: UserClient, q: str, inv: str) -> dict[str, Any]:
    """A technical question of `q` that `inv` works, with two queries on one source, as the API returned it."""
    new = done(add_row(hunter, org, q, sources=[source("EDR", "file_open *.docm", "process *.docm")]))
    return done(work_in(hunter, org, new["id"], inv))


@pytest.fixture
def step(row: dict[str, Any]) -> str:
    """The first query of `row`; its id."""
    return str(steps_of(row)[0]["id"])


def _stored(db) -> set[tuple[str, str]]:
    """Every card that is cited: the query's id and the card's."""
    db.expire_all()
    return {(each.step_id, each.card_id) for each in db.scalars(select(PlanStepCard)).all()}


# ---- citing ----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("who", ["hunter", "lead", "intel_lead"])
def test_the_team_and_the_intel_cell_cite_the_investigations_cards(org, hunter, q, inv, step, who):
    c = hunter if who == "hunter" else getattr(org, who)
    first, second = post_card(hunter, inv, "Two people opened it."), post_card(hunter, inv, "j.moreno and h.ali")

    after = done(cite(c, org, step, [second, first]))

    assert steps_of(after)[0]["cards"] == [
        {"id": first, "label": "Two people opened it."},
        {"id": second, "label": "j.moreno and h.ali"},
    ]
    assert steps_of(after)[1]["cards"] == []
    assert only_row(hunter, org, q) == after


def test_management_cites_none(org, hunter, q, inv, step):
    card = post_card(hunter, inv)

    assert outcomes([cite(org.mgmt, org, step, [card])]) == [READS]
    assert cited(only_row(hunter, org, q)) == [[], []]


def test_what_is_not_named_stays_as_it_is(org, hunter, q, inv, step):
    first, second, third = (post_card(hunter, inv, text) for text in ("One", "Two", "Three"))
    done(cite(hunter, org, step, [first, second]))

    done(cite(org.intel_lead, org, step, [third], [first]))

    assert cited(only_row(hunter, org, q)) == [[second, third], []]


def test_a_card_that_is_already_so_is_left_as_it_is(org, hunter, q, inv, step):
    first, second = post_card(hunter, inv, "One"), post_card(hunter, inv, "Two")
    done(cite(hunter, org, step, [first]))

    done(cite(hunter, org, step, [first], [second]))

    assert cited(only_row(hunter, org, q)) == [[first], []]


def test_one_card_may_be_cited_by_several_results(org, hunter, q, inv, row):
    card = post_card(hunter, inv)

    for each in steps_of(row):
        done(cite(hunter, org, each["id"], [card]))

    assert cited(only_row(hunter, org, q)) == [[card], [card]]


def test_citing_leaves_an_open_editor_able_to_save(org, hunter, q, inv, row, step):
    card = post_card(hunter, inv)

    after = done(cite(org.lead, org, step, [card]))

    assert after["version"] == row["version"]
    done(save_row(hunter, org, row, text="In better words?"))


# ---- refused ---------------------------------------------------------------------------------------------


@pytest.mark.parametrize("which", ["unknown", "another investigation's", "deleted", "one good and one not"])
def test_a_card_that_is_not_on_the_investigation_is_not_found(org, hunter, q, inv, step, which):
    elsewhere = board(hunter, org, "Another one")
    done(link(hunter, org, q, [elsewhere]))
    gone = post_card(hunter, inv)
    done(delete_card(hunter, gone))
    cards = {
        "unknown": ["crd_x"],
        "another investigation's": [post_card(hunter, elsewhere)],
        "deleted": [gone],
        "one good and one not": [post_card(hunter, inv), "crd_x"],
    }[which]

    assert outcomes([cite(hunter, org, step, cards)]) == [CARD_NOT_FOUND]
    assert cited(only_row(hunter, org, q)) == [[], []]


def test_a_technical_question_that_no_investigation_works_cites_none(org, hunter, inv, row, step):
    card = post_card(hunter, inv)
    done(work_in(hunter, org, row["id"], None))

    assert outcomes([cite(hunter, org, step, [card])]) == [NO_BOARD]


def test_a_card_named_both_ways_is_refused(org, hunter, inv, step):
    card = post_card(hunter, inv)

    assert outcomes([cite(hunter, org, step, [card], [card])]) == [BOTH_WAYS]


def test_a_result_that_is_gone_cites_none(org, hunter, inv, row, step):
    card = post_card(hunter, inv)
    done(remove_row(hunter, org, row["id"]))

    assert outcomes([cite(hunter, org, step, [card])]) == [STEP_NOT_FOUND]


# ---- what it says ----------------------------------------------------------------------------------------


def test_a_card_is_named_by_a_few_of_its_words(org, hunter, q, inv, step):
    card = post_card(hunter, inv, "A first line\n\n  and " + "then a great deal more " * 20)

    done(cite(hunter, org, step, [card]))

    (shown,), _ = [each["cards"] for each in steps_of(only_row(hunter, org, q))]
    assert shown["label"].startswith("A first line and then a great deal more")
    assert shown["label"].endswith("…") and len(shown["label"]) <= 80


def test_a_card_that_is_one_long_word_is_named_by_the_start_of_it(org, hunter, q, inv, step):
    """Such as a line of a log, or an address."""
    card = post_card(hunter, inv, "x" * 200 + " and more")

    done(cite(hunter, org, step, [card]))

    (shown,), _ = [each["cards"] for each in steps_of(only_row(hunter, org, q))]
    assert shown["label"] == "x" * 79 + "…"


def test_a_card_that_is_evidence_is_named_by_its_caption(org, hunter, q, inv, step):
    """Not by the line of a log it is."""
    card = post_card(hunter, inv, "2026-09-20T10:00:00Z proxy src=WKS-OPS-11", kind="excerpt")
    hunter.ok("post", f"/v1/cards/{card}/promote-evidence", json={"caption": "Proxy log: the first call"})

    done(cite(hunter, org, step, [card]))

    assert steps_of(only_row(hunter, org, q))[0]["cards"] == [{"id": card, "label": "Proxy log: the first call"}]


def test_a_card_with_no_text_is_named_by_its_file(org, hunter, q, inv, step):
    """A screenshot or a file dropped on the investigation, with a caption or without."""
    for caption in ("", "What the mail looked like"):
        up = hunter.post(
            f"/v1/investigations/{inv}/evidence",
            files={"file": ("mail.eml", b"From: billing@invoices-portal.example", "message/rfc822")},
            data={"caption": caption},
        )
        assert up.status_code == HTTPStatus.CREATED, up.text
        done(cite(hunter, org, step, [up.json()["card"]["id"]]))

    (first, second), _ = [each["cards"] for each in steps_of(only_row(hunter, org, q))]
    assert (first["label"], second["label"]) == ("mail.eml", "What the mail looked like")


# ---- what clears it --------------------------------------------------------------------------------------


def test_a_card_deleted_from_the_investigation_is_no_longer_cited(org, db, hunter, q, inv, step):
    card, kept = post_card(hunter, inv), post_card(hunter, inv, "The other one")
    done(cite(hunter, org, step, [card, kept]))

    done(delete_card(hunter, card))

    assert cited(only_row(hunter, org, q)) == [[kept], []]
    assert _stored(db) == {(step, card), (step, kept)}  # the card keeps its row, and so does this


def test_a_card_deleted_meanwhile_can_be_left_out(org, db, hunter, q, inv, step):
    card = post_card(hunter, inv)
    done(cite(hunter, org, step, [card]))
    done(delete_card(hunter, card))

    done(cite(hunter, org, step, [], [card]))

    assert _stored(db) == set()


@pytest.mark.parametrize("to", ["another", "none"])
def test_a_technical_question_that_leaves_its_investigation_cites_its_cards_no_more(org, hunter, q, inv, row, to):
    second = board(hunter, org, "Seen again")
    done(link(hunter, org, q, [second]))
    done(cite(hunter, org, steps_of(row)[0]["id"], [post_card(hunter, inv)]))

    done(work_in(hunter, org, row["id"], second if to == "another" else None))
    assert cited(only_row(hunter, org, q)) == [[], []]

    done(work_in(hunter, org, row["id"], inv))  # and back: they don't come back
    assert cited(only_row(hunter, org, q)) == [[], []]


def test_unlinking_the_investigation_takes_its_cards_away(org, db, hunter, q, inv, step):
    done(cite(hunter, org, step, [post_card(hunter, inv)]))

    done(link(hunter, org, q, [], [inv]))

    assert cited(only_row(hunter, org, q)) == [[], []] and _stored(db) == set()


def test_closing_the_investigation_keeps_them(org, hunter, q, inv, step):
    first, second = post_card(hunter, inv), post_card(hunter, inv, "And more")
    done(cite(hunter, org, step, [first]))

    done(close(org.lead, inv))
    done(cite(hunter, org, step, [second]))

    assert cited(only_row(hunter, org, q)) == [[first, second], []]


# ---- saving the technical question -----------------------------------------------------------------------


def test_saving_the_technical_question_keeps_them_where_the_query_stays(org, hunter, q, inv, row, step):
    """Its words, its source and its place may all change."""
    card = post_card(hunter, inv)
    done(cite(hunter, org, step, [card]))
    sent = as_sent(only_row(hunter, org, q))
    (edr,) = sent["sources"]
    first, second = edr["steps"]
    sources = [{**edr, "steps": [second]}, {"name": "Mail gateway", "steps": [{**first, "what": "file_open *.doc"}]}]

    saved = done(save_row(hunter, org, row, sources=sources, text="In better words?"))

    assert saved["investigation"]["id"] == inv
    assert [(k["id"], [each["id"] for each in k["cards"]]) for k in steps_of(saved)] == [
        (second["id"], []),
        (step, [card]),
    ]


def test_a_query_that_is_left_out_takes_its_cards_with_it(org, db, hunter, inv, row):
    step, other = (k["id"] for k in steps_of(row))
    card = post_card(hunter, inv)
    for each in (step, other):
        done(cite(hunter, org, each, [card]))
    (edr,) = as_sent(row)["sources"]

    saved = done(save_row(hunter, org, row, sources=[{**edr, "steps": edr["steps"][1:]}]))

    assert cited(saved) == [[card]]
    assert _stored(db) == {(other, card)}


def test_a_result_recorded_again_keeps_them(org, hunter, q, inv, step):
    card = post_card(hunter, inv)
    done(cite(hunter, org, step, [card]))

    after = done(record_step(hunter, org, step, outcome="found", note="Two people"))

    assert cited(after) == [[card], []]


# ---- told and recorded -----------------------------------------------------------------------------------


def test_each_change_is_recorded_on_its_query(org, db, hunter, inv, row, step):
    first, second = post_card(hunter, inv, "One"), post_card(hunter, inv, "Two")

    done(cite(hunter, org, step, [first]))
    done(cite(hunter, org, step, [first, second], ["crd_x"]))
    done(cite(hunter, org, step, [], [first]))
    done(cite(hunter, org, step, [second], []))  # already so: nothing to record

    db.expire_all()
    entries = db.scalars(select(AuditLog).where(AuditLog.action == "plan.result_cited").order_by(AuditLog.id)).all()
    detail = {"workspace_id": org.ws_id, "row_id": row["id"], "investigation": inv}
    assert [(each.target_id, each.detail) for each in entries] == [
        (step, {**detail, "added": [first], "removed": []}),
        (step, {**detail, "added": [second], "removed": []}),
        (step, {**detail, "added": [], "removed": [first]}),
    ]


def test_the_plans_readers_are_told(org, hunter, inv, step, monkeypatch):
    card = post_card(hunter, inv)
    sent = live_updates(monkeypatch)

    done(cite(hunter, org, step, [card]))
    done(cite(hunter, org, step, [card]))  # already so: nothing to tell

    assert sent == told(org)


def test_it_leaves_the_investigation_alone(org, hunter, inv, step):
    """Nothing on it says that a card of its is cited, and it isn't shown as worked on."""
    card = post_card(hunter, inv)
    before = [org.lead.ok("get", f"/v1/investigations/{inv}{what}") for what in ("", "/cards")]

    done(cite(hunter, org, step, [card]))

    assert [org.lead.ok("get", f"/v1/investigations/{inv}{what}") for what in ("", "/cards")] == before
