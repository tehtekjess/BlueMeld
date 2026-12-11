"""The coach (SPEC 3.4, 5): the coach mode in force and what it changes, the Intel cell's pause,
the rate limit, who may ask and on which boards, what the coach reads (the cards and board context
in its prompt, the team's message, the review prompt; the checks are in test_coach_checks.py), the
regeneration after a guard hit, and the offline answer when the model fails. On a small organization;
model calls go through the real adapter with the Messages API faked."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.coach import RATE_LIMIT_PER_10_MIN
from bluemeld.agents.coach_runs import Answer, Exchange, log_exchange
from bluemeld.agents.context import coach_context
from bluemeld.agents.models import AgentMessage
from bluemeld.boards.cards import post_card
from bluemeld.boards.models import Investigation
from bluemeld.core.principal import system_principal
from bluemeld.db import utcnow
from bluemeld.integrations.models import Job

from agents_testkit import FakeClaude, Team, claude_message, other_team, text_block, use_models
from conftest import run_jobs
from helpers import Board, new_board

RATE_LIMITED = "The coach is rate limited on this board; try again in a few minutes"
PAUSED = "The coach is paused by the Fusion cell"
CLOSED = "The board is closed; the coach answers only on an open board"


@pytest.fixture
def team(app, db, monkeypatch):
    use_models(monkeypatch)
    return other_team(app, db)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


@pytest.fixture
def board(team) -> Board:
    """A complete board of the team; the offline coach has already asked its opening question."""
    opened = new_board(team.lead, team.ws_id)
    run_jobs()
    return opened


def _new_board(team: Team) -> str:
    return str(
        team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "x"})["investigation"]["id"]
    )


def _mode(team: Team, inv_id: str) -> Any:
    return team.lead.ok("get", f"/v1/investigations/{inv_id}")["coach"]["mode"]


def _coach_cards(team: Team, inv_id: str) -> list[Any]:
    return [c for c in team.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "coach"]


def _logged(db: Session, inv_id: str) -> list[AgentMessage]:
    db.expire_all()
    return list(db.scalars(select(AgentMessage).where(AgentMessage.investigation_id == inv_id)).all())


def _coach_jobs(db: Session, inv_id: str, trigger: str) -> list[Job]:
    db.expire_all()
    jobs = db.scalars(select(Job).where(Job.kind == "coach")).all()
    return [j for j in jobs if j.payload["investigation_id"] == inv_id and j.payload["trigger"] == trigger]


def _log_runs(db: Session, board: Board, runs: int, ago: timedelta = timedelta(0)) -> None:
    """Make the board's coach log hold `runs` runs in all, the new ones `ago` in the past."""
    inv = db.get(Investigation, board["id"])
    assert inv is not None
    logged = db.scalars(select(AgentMessage).where(AgentMessage.investigation_id == inv.id)).all()
    for _ in range(runs - len(logged)):
        log_exchange(db, inv, Exchange("on_demand", "operational", "prompt", Answer("answer", "ok")))
    db.flush()
    for m in db.scalars(select(AgentMessage).where(AgentMessage.investigation_id == inv.id)):
        m.created_at = utcnow() - ago
    db.commit()


# ---- the coach mode (SPEC 3.4) --------------------------------------------------------------


def test_a_locked_organization_ignores_the_workspaces_coach_mode(team):
    team.set_policy(coach_mode="guided", coach_mode_locked=True)
    team.admin.ok("patch", f"/v1/admin/workspaces/{team.ws_id}", json={"coach_mode": "training"})

    inv = _new_board(team)

    assert _mode(team, inv) == "guided"


def test_an_unlocked_organization_uses_the_workspaces_coach_mode(team):
    team.set_policy(coach_mode="guided", coach_mode_locked=False)
    team.admin.ok("patch", f"/v1/admin/workspaces/{team.ws_id}", json={"coach_mode": "training"})

    inv = _new_board(team)

    assert _mode(team, inv) == "training"
    assert team.lead.ok("get", f"/v1/investigations/{inv}/technique-hints") == []  # training gives no hints


def test_an_unlocked_workspace_without_a_mode_uses_the_organizations(team):
    team.set_policy(coach_mode="guided", coach_mode_locked=False)

    inv = _new_board(team)

    assert _mode(team, inv) == "guided"


@pytest.mark.parametrize(
    ("mode", "model"),
    [("training", "claude-haiku-5-5"), ("guided", "claude-haiku-5-5"), ("operational", "claude-sonnet-5-5")],
)
def test_the_coach_mode_picks_the_model(team, claude, mode, model):
    team.set_policy(model_policy="cloud", coach_mode=mode)
    claude.answer("Which host made the first connection?")
    _new_board(team)

    run_jobs()  # the opening question

    assert [body["model"] for body in claude.bodies] == [model]


@pytest.mark.parametrize(
    ("mode", "read", "not_read"),
    [
        ("training", "INTRUSION PHASES", "TECHNIQUE CATALOG"),
        ("guided", "TECHNIQUE CATALOG", "INTRUSION PHASES"),
        ("operational", "TECHNIQUE CATALOG", "INTRUSION PHASES"),
    ],
)
def test_the_coach_mode_decides_what_the_coach_reads_of_attack(team, claude, mode, read, not_read):
    team.set_policy(model_policy="cloud", coach_mode=mode)
    claude.answer("Which host made the first connection?")
    _new_board(team)

    run_jobs()

    sent = str(claude.bodies[0]["system"]) + str(claude.bodies[0]["messages"])
    assert (read in sent, not_read in sent) == (True, False)


# ---- the Intel cell's pause (SPEC 3, coach_paused) ------------------------------------------


def test_a_paused_coach_refuses_a_rewrite(team, board):
    team.set_policy(model_policy="cloud", labels={"intel_cell": "Fusion cell"})
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert (r.status_code, r.json()["detail"]) == (409, PAUSED)


def test_a_paused_coach_skips_the_opening_question_silently(team, db):
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    r = team.lead.post(f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "x"})

    assert r.status_code == 201
    assert _coach_jobs(db, r.json()["investigation"]["id"], "open") == []


def test_a_paused_coach_skips_a_review_silently(team, board, db):
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    r = team.lead.post(f"/v1/ttp-reports/{board['ttp']['id']}/coach-review")

    assert r.status_code == 202
    assert _coach_jobs(db, board["id"], "review") == []


# ---- the rate limit (SPEC 5, 6.3) -----------------------------------------------------------


def test_the_twelfth_run_in_ten_minutes_is_still_allowed(team, board, db):
    _log_runs(db, board, RATE_LIMIT_PER_10_MIN - 1)

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach", json={})

    assert r.status_code == 202


@pytest.mark.parametrize(
    ("path", "body"),
    [("coach", {}), ("coach/rewrite", {"target": "summary"})],
    ids=["ask", "rewrite"],
)
def test_after_twelve_runs_the_coach_is_rate_limited(team, board, db, path, body):
    team.set_policy(model_policy="cloud")
    _log_runs(db, board, RATE_LIMIT_PER_10_MIN)

    r = team.lead.post(f"/v1/investigations/{board['id']}/{path}", json=body)

    assert (r.status_code, r.json()["detail"]) == (429, RATE_LIMITED)


def test_runs_older_than_ten_minutes_do_not_count(team, board, db):
    _log_runs(db, board, RATE_LIMIT_PER_10_MIN, ago=timedelta(minutes=10, seconds=1))

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach", json={})

    assert r.status_code == 202


def test_a_rate_limited_review_is_skipped_quietly(team, board, db):
    _log_runs(db, board, RATE_LIMIT_PER_10_MIN)

    r = team.lead.post(f"/v1/ttp-reports/{board['ttp']['id']}/coach-review")

    assert r.status_code == 202
    assert _coach_jobs(db, board["id"], "review") == []


# ---- who asks, and closed boards (SPEC 5) ---------------------------------------------------


def test_an_intel_card_mentioning_the_coach_asks_nothing(team, board, db):
    team.intel.ok("post", f"/v1/intel/investigations/{board['id']}/cards", json={"body": "@coach anything?"})

    jobs = _coach_jobs(db, board["id"], "on_demand")

    assert jobs == []


def test_a_rewrite_on_a_closed_board_is_refused(team, board):
    team.set_policy(model_policy="cloud")
    team.lead.ok("post", f"/v1/investigations/{board['id']}/close", json={"reason": "done"})

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert (r.status_code, r.json()["detail"]) == (409, CLOSED)


def test_a_review_on_a_closed_board_is_skipped(team, board, db):
    team.lead.ok("post", f"/v1/investigations/{board['id']}/close", json={"reason": "done"})

    r = team.lead.post(f"/v1/ttp-reports/{board['ttp']['id']}/coach-review")

    assert r.status_code == 202
    assert _coach_jobs(db, board["id"], "review") == []


def test_a_queued_coach_run_is_dropped_once_the_board_closes(team, board, db):
    cards = len(_coach_cards(team, board["id"]))
    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach", json={})
    team.lead.ok("post", f"/v1/investigations/{board['id']}/close", json={"reason": "done"})

    run_jobs()

    assert len(_coach_cards(team, board["id"])) == cards
    dropped = _logged(db, board["id"])[-1]
    assert (dropped.status, dropped.assisted) == ("dropped", False)


# ---- what the coach reads, and how it answers (SPEC 5) ---------------------------------------


def _inv(db: Session, board: Board) -> Investigation:
    inv = db.get(Investigation, board["id"])
    assert inv is not None
    return inv


def _prompt(db: Session, board: Board) -> str:
    db.expire_all()
    return coach_context(db, _inv(db, board), "on_demand", "operational")["prompt"]


def _ask(team: Team, inv_id: str, message: str = "What next?") -> None:
    team.lead.ok("post", f"/v1/investigations/{inv_id}/coach", json={"message": message})
    run_jobs()


@pytest.mark.parametrize("role", ["gold", "coach", "system"])
def test_coach_context_keeps_gold_coach_and_system_cards(team, board, db, role):
    inv = _inv(db, board)
    post_card(db, system_principal(inv.org_id), inv, f"CARD-OF-{role}", kind=role, role=role)
    db.commit()

    prompt = _prompt(db, board)

    assert f"CARD-OF-{role}" in prompt


@pytest.mark.parametrize(
    ("kind", "role", "meta"),
    [
        ("management", "management", None),
        ("note", "integration", None),
        ("system", "system", {"type": "returned"}),
        ("system", "system", {"type": "status"}),
    ],
    ids=["management", "integration", "return", "status"],
)
def test_coach_context_leaves_out_review_traffic(team, board, db, kind, role, meta):
    inv = _inv(db, board)
    post_card(db, system_principal(inv.org_id), inv, "OUT-OF-SCOPE", kind=kind, role=role, meta=meta)
    db.commit()

    prompt = _prompt(db, board)

    assert "OUT-OF-SCOPE" not in prompt


def test_coach_context_lists_only_enabled_library_rows(team, board, db):
    questions = [
        {"trigger_kind": "host", "question": "Q-ON"},
        {"trigger_kind": "host", "question": "Q-OFF", "enabled": False},
    ]
    sources = [
        {"platform": "DS-ON", "data_category": "net"},
        {"platform": "DS-OFF", "data_category": "net", "enabled": False},
    ]
    team.intel.ok("put", "/v1/intel/question-bank", json={"items": questions})
    team.intel.ok("put", "/v1/intel/data-sources", json={"items": sources})

    prompt = _prompt(db, board)

    assert [w in prompt for w in ("Q-ON", "DS-ON", "Q-OFF", "DS-OFF")] == [True, True, False, False]


def test_coach_context_lists_blue_systems_subnets_and_baselines(team, board, db):
    ws = team.ws_id
    team.lead.ok("post", f"/v1/workspaces/{ws}/systems", json={"label": "BLUE-SRV-01", "band": "blue"})
    team.lead.ok("post", f"/v1/workspaces/{ws}/systems", json={"label": "RED-BOX-01", "band": "red"})
    team.lead.ok("post", f"/v1/workspaces/{ws}/environment/subnets", json={"cidr": "10.77.0.0/24", "name": "dmz"})
    team.lead.ok("post", f"/v1/workspaces/{ws}/environment/baselines", json={"text": "BASELINE-NOTE"})

    prompt = _prompt(db, board)

    environment = prompt.split("ENVIRONMENT", 1)[1].split("INVESTIGATION #", 1)[0]
    assert [w in environment for w in ("BLUE-SRV-01", "RED-BOX-01", "10.77.0.0/24", "BASELINE-NOTE")] == [
        True,
        False,
        True,
        True,
    ]


def test_coach_context_names_each_subnets_space(team, board, db):
    for cidr, band in (("10.77.0.0/24", "blue"), ("198.51.100.0/24", "grey"), ("203.0.113.0/24", "red")):
        team.lead.ok(
            "post", f"/v1/workspaces/{team.ws_id}/environment/subnets", json={"cidr": cidr, "name": "net", "band": band}
        )

    prompt = _prompt(db, board)

    environment = prompt.split("ENVIRONMENT", 1)[1].split("INVESTIGATION #", 1)[0]
    assert sorted(line for line in environment.splitlines() if "space subnet" in line) == [
        "- blue space subnet 10.77.0.0/24 net (the customer's own network)",
        "- grey space subnet 198.51.100.0/24 net (outside the customer's network)",
        "- red space subnet 203.0.113.0/24 net (the attacker's)",
    ]


def test_coach_context_names_boards_sharing_an_observable(team, board, db):
    new_board(team.lead, team.ws_id, title="Same beacon elsewhere", host="WKS-OPS-12")

    prompt = _prompt(db, board)

    assert "Same beacon elsewhere (shared: 198.51.100.99)" in prompt


def test_coach_question_is_cut_to_4000_characters(team, board, claude):
    team.set_policy(model_policy="cloud")
    claude.answer("Which host made the first connection?")

    _ask(team, board["id"], "x" * 4000 + "TAIL")

    sent = claude.bodies[-1]["messages"][0]["content"]
    assert ("x" * 4000 in sent, "TAIL" in sent) == (True, False)


def test_review_prompt_carries_the_rubric_and_the_draft(team, board, claude):
    team.set_policy(model_policy="cloud")
    claude.answer("Which event shows the beacon interval?")

    team.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/coach-review")
    run_jobs()

    sent = claude.bodies[-1]["messages"][0]["content"]
    assert [w in sent for w in ("TRIGGER: REVIEW", "RUBRIC:", "TTP REPORT DRAFT:", board["ttp"]["key"])] == [True] * 4


def test_regeneration_names_the_broken_rules(team, board, claude):
    team.set_policy(model_policy="cloud", coach_mode="guided")
    claude.answer("Search index=main for it.")
    claude.answer("Which account ran it?")

    _ask(team, board["id"])

    retry = claude.bodies[-1]["messages"]
    assert [m["role"] for m in retry] == ["user", "assistant", "user"]
    assert retry[1]["content"] == "Search index=main for it."
    assert retry[2]["content"].startswith("Your previous answer broke these rules: query_fingerprint (index=m")


def test_regeneration_names_the_broken_rules_with_personal_data_redacted(team, board, claude):
    """Regression: the guard reads the answer with personal data put back, and the rules named for the second answer
    quoted what it caught as it read it, so the retry sent the model the personal data redaction kept from it."""
    team.set_policy(model_policy="cloud", coach_mode="operational", pii_redaction=True)
    claude.answer("- The attacker used <EMAIL_1> to send the lure.")
    claude.answer("- Which account ran it?")

    _ask(team, board["id"], "Did h.ali@corp.example send it?")

    retry = claude.bodies[-1]["messages"]
    assert "unevidenced_finding (- The attacker used <EMAIL_1> to send the lure.)" in retry[2]["content"]
    assert "h.ali@corp.example" not in str(claude.bodies[-1])


def test_model_failure_answers_from_the_question_bank(team, board, claude, db):
    team.set_policy(model_policy="cloud")
    claude.fail(500)

    _ask(team, board["id"])

    card = _coach_cards(team, board["id"])[-1]
    db.expire_all()
    entry = db.scalars(
        select(AgentMessage).where(AgentMessage.investigation_id == board["id"]).order_by(AgentMessage.id)
    ).all()[-1]
    assert (card["meta"]["offline"], card["body"][:2]) == (True, "- ")
    assert (entry.status, "API error 500" in entry.error) == ("offline", True)


def test_an_answer_anthropics_fallback_gave_names_the_fallback_model(team, board, claude, db):
    team.set_policy(model_policy="cloud", coach_mode="operational")
    served = claude_message([text_block("Which host ran it first?")])
    tokens = {"input_tokens": 9, "output_tokens": 9, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}
    served["usage"]["iterations"] = [{"type": "fallback_message", "model": "claude-opus-4-8", **tokens}]
    claude.respond(served)

    _ask(team, board["id"])

    assert claude.bodies[-1]["model"] == "claude-sonnet-5-5"
    assert _coach_cards(team, board["id"])[-1]["meta"]["model"] == "anthropic/claude-opus-4-8"
    assert max(_logged(db, board["id"]), key=lambda m: m.id).model == "anthropic/claude-opus-4-8"
