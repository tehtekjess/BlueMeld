"""The coach on a team's plan, asked at the same instant (SPEC 5, 4.22): one person's two requests, and two people's at
the plan's rate limit. A request holds the team's row, then the person's, while it reads what it decides on
(`plan_coach._hold`), so the second request reads what the first wrote.

Each test holds the requests together at that hold (`helpers.held_together`), then lets them run at once in threads of
their own: without it, both read before either wrote."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus

import pytest
from plan_coach_kit import QUESTION, RATE_LIMITED, allow_models, coach_url, logged

from bluemeld.agents import plan_coach
from bluemeld.agents.coach import RATE_LIMIT_PER_10_MIN
from bluemeld.agents.coach_status import BUSY

from agents_testkit import FakeClaude
from conftest import run_jobs
from helpers import at_once, held_together, outcomes, tab
from small_org import SmallOrg

pytestmark = pytest.mark.regression


@pytest.fixture
def org(app, db, monkeypatch):
    made = SmallOrg(app, db)
    FakeClaude.install(monkeypatch).read_with(lambda body: ("- Which host?", "end_turn"))
    return made


def test_one_persons_two_questions_at_the_same_instant_one_waits(app, org, monkeypatch, db):
    allow_models(org, monkeypatch)
    url = coach_url(org, "/ask")
    sends = [partial(tab(app, org.lead).post, url, json={"question": QUESTION}) for _ in range(2)]

    with held_together(monkeypatch, [(plan_coach, "_hold")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [(HTTPStatus.CREATED, None), (HTTPStatus.CONFLICT, BUSY)]
    assert len(logged(db, org.ws_id)) == 1


def test_a_review_and_a_question_of_one_person_at_the_same_instant_one_waits(app, org, monkeypatch, db):
    allow_models(org, monkeypatch)
    lead = tab(app, org.lead)
    sends = [
        partial(lead.post, coach_url(org, "/review")),
        partial(lead.post, coach_url(org, "/ask"), json={"question": QUESTION}),
    ]

    with held_together(monkeypatch, [(plan_coach, "_hold")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [(HTTPStatus.CREATED, None), (HTTPStatus.CONFLICT, BUSY)]


def test_two_people_at_the_same_instant_never_pass_the_plans_rate_limit(app, org, monkeypatch, db):
    allow_models(org, monkeypatch)
    for _ in range(RATE_LIMIT_PER_10_MIN - 1):
        org.mgmt.ok("post", coach_url(org, "/ask"), json={"question": QUESTION})
        run_jobs()  # answered, so it holds nobody
    sends = [partial(tab(app, c).post, coach_url(org, "/review")) for c in (org.lead, org.intel_lead)]

    with held_together(monkeypatch, [(plan_coach, "_hold")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [(HTTPStatus.CREATED, None), (HTTPStatus.TOO_MANY_REQUESTS, RATE_LIMITED)]
    assert len(logged(db, org.ws_id)) == RATE_LIMIT_PER_10_MIN
