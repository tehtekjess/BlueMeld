"""The agents' routes: rewrite requests, the Intel cell's libraries (question bank, data sources,
canned questions), coach controls and the exchange log, on a small organization. Coach runs that
need a model go through the real adapter with the Messages API faked at the HTTP layer."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.models import AgentMessage
from bluemeld.agents.rewrite import REWRITE_NEEDS_A_MODEL
from bluemeld.seed.defaults import CANNED, DATA_SOURCES
from bluemeld.seed.question_bank import QUESTION_BANK

from agents_testkit import FakeClaude, Team, other_team, use_models
from conftest import run_jobs
from helpers import Board, new_board

LONG_ANSWER = "Which host made the connection first? " * 60  # 2,280 characters


@pytest.fixture
def team(app, db, monkeypatch):
    use_models(monkeypatch)
    return other_team(app, db)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


@pytest.fixture
def board(team):
    b = new_board(team.lead, team.ws_id)
    run_jobs()  # the board's opening question, from the offline coach
    return b


def _ask(team: Team, inv_id: str, message: str) -> None:
    team.lead.ok("post", f"/v1/investigations/{inv_id}/coach", json={"message": message})
    run_jobs()


def _last_coach_card(team: Team, inv_id: str) -> Any:
    return [c for c in team.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "coach"][-1]


def _logged(db: Session, inv_id: str) -> list[AgentMessage]:
    """The board's exchanges with the model, oldest first."""
    db.expire_all()
    stmt = select(AgentMessage).where(AgentMessage.investigation_id == inv_id).order_by(AgentMessage.id)
    return list(db.scalars(stmt).all())


# ---- rewrite requests -----------------------------------------------------------------------

BAD_TARGETS: list[tuple[Callable[[Board], dict[str, Any]], str]] = [
    (
        lambda other: {"target": "headline"},
        "The rewrite target must be one of management_summary, summary, assessment, event, ttp_management_text",
    ),
    (lambda other: {"target": "event"}, "That event is not on this board"),
    (lambda other: {"target": "event", "event_id": other["event"]["id"]}, "That event is not on this board"),
    (lambda other: {"target": "ttp_management_text"}, "That TTP report is not on this board"),
    (
        lambda other: {"target": "ttp_management_text", "ttp_report_id": other["ttp"]["id"]},
        "That TTP report is not on this board",
    ),
]


@pytest.mark.parametrize(
    ("body", "detail"),
    BAD_TARGETS,
    ids=["unknown-target", "no-event", "event-of-another-board", "no-ttp-report", "ttp-report-of-another-board"],
)
def test_rewrite_of_something_not_on_the_board_is_refused(team, board, body, detail):
    other = new_board(team.lead, team.ws_id, title="Another beacon", host="WKS-OPS-12")
    team.set_policy(model_policy="cloud")

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json=body(other))

    assert (r.status_code, r.json()["detail"]) == (422, detail)


@pytest.mark.parametrize(
    ("body", "target"),
    [
        (lambda b: {"target": "event", "event_id": b["event"]["id"]}, "event"),
        (lambda b: {"target": "ttp_management_text", "ttp_report_id": b["ttp"]["id"]}, "ttp_management_text"),
    ],
    ids=["event", "ttp-report"],
)
def test_rewrite_of_the_boards_own_text_is_drafted(team, board, claude, body, target):
    team.set_policy(model_policy="cloud")
    claude.answer("DRAFT: A workstation kept contacting an outside server; it has been isolated.")

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json=body(board))
    run_jobs()

    assert (r.status_code, r.json()) == (202, {"queued": True})
    card = _last_coach_card(team, board["id"])
    assert card["meta"]["target"] == target
    assert card["meta"]["draft"] == "A workstation kept contacting an outside server; it has been isolated."


def test_rewrite_needs_a_model_message(team, board):
    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert (r.status_code, r.json()["detail"]) == (
        409,
        "The plain-language rewrite needs a model; this organization's model policy is off",
    )


@pytest.mark.parametrize(
    ("target", "reads_summary", "reads_assessment"),
    [("management_summary", True, True), ("summary", True, False), ("assessment", False, True)],
)
def test_rewrite_reads_the_targets_own_text(team, board, claude, target, reads_summary, reads_assessment):
    team.set_policy(model_policy="cloud")
    claude.answer("DRAFT: Plain words.")

    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": target})
    run_jobs()

    sent = claude.bodies[-1]["messages"][0]["content"]
    assert ("beacons to" in sent, "Likely C2." in sent) == (reads_summary, reads_assessment)


def test_rewrite_prompt_lists_the_boards_hosts_and_accounts_and_cuts_the_text(team, board, claude):
    team.set_policy(model_policy="cloud")
    team.lead.ok(
        "post", f"/v1/investigations/{board['id']}/observables", json={"type": "user", "value": "CORP\\d.ortiz"}
    )
    claude.answer("DRAFT: Plain words.")

    team.lead.ok(
        "post",
        f"/v1/investigations/{board['id']}/coach/rewrite",
        json={"target": "summary", "text": "y" * 8000 + "TAIL"},
    )
    run_jobs()

    sent = claude.bodies[-1]["messages"][0]["content"]
    assert [w in sent for w in ("Hosts and accounts on this board: ", "WKS-OPS-11", "d.ortiz")] == [True] * 3
    assert ("y" * 8000 in sent, "TAIL" in sent) == (True, False)


@pytest.mark.parametrize(
    "value",
    ["203.0.113.80", "d41d8cd98f00b204e9800998ecf8427e", "https://bad.example/a.js", "bad.example", "x@bad.example"],
    ids=["ip", "hash", "url", "domain", "email"],
)
def test_rewrite_replaces_indicator_values(team, board, claude, value):
    team.set_policy(model_policy="cloud")
    claude.answer(f"DRAFT: The workstation contacted {value} after lunch.")

    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})
    run_jobs()

    meta = _last_coach_card(team, board["id"])["meta"]
    assert (meta["draft"], meta["indicators_removed"]) == ("The workstation contacted [indicator] after lunch.", 1)


def test_rewrite_model_failure_posts_a_card_saying_so(team, board, claude, db):
    team.set_policy(model_policy="cloud")
    claude.fail(500)

    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})
    run_jobs()

    card = _last_coach_card(team, board["id"])
    assert (card["body"], card["meta"]["error"]) == (REWRITE_NEEDS_A_MODEL, True)
    assert [(e.trigger, e.status) for e in _logged(db, board["id"])][-1] == ("rewrite", "error")


def test_rewrite_is_logged_with_who_asked(team, board, claude, db):
    team.set_policy(model_policy="cloud")
    claude.answer("DRAFT: Plain words.")

    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})
    run_jobs()

    entry = _logged(db, board["id"])[-1]
    assert (entry.agent, entry.trigger, entry.status) == ("coach", "rewrite", "ok")
    assert entry.user_id == team.lead.me["user"]["id"]


# ---- the Intel cell's libraries -------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "defaults"),
    [("/v1/intel/question-bank", QUESTION_BANK), ("/v1/intel/data-sources", DATA_SOURCES)],
    ids=["question-bank", "data-sources"],
)
@pytest.mark.parametrize("who", ["intel", "admin"])
def test_intel_and_admins_read_the_coach_libraries(team, path, defaults, who):
    rows = getattr(team, who).ok("get", path)

    assert len(rows) == len(defaults)


@pytest.mark.parametrize("path", ["/v1/intel/question-bank", "/v1/intel/data-sources", "/v1/intel/canned-questions"])
def test_the_team_cannot_read_the_intel_libraries(team, path):
    assert team.lead.get(path).status_code == 403


def test_canned_questions_are_the_intel_cells_own(team):
    assert len(team.intel.ok("get", "/v1/intel/canned-questions")) == len(CANNED)
    assert team.admin.get("/v1/intel/canned-questions").status_code == 403


@pytest.mark.parametrize("path", ["/v1/intel/question-bank", "/v1/intel/data-sources", "/v1/intel/canned-questions"])
@pytest.mark.parametrize("who", ["admin", "lead"])
def test_only_the_intel_cell_replaces_a_library(team, path, who):
    assert getattr(team, who).put(path, json={"items": []}).status_code == 403


def test_intel_replaces_the_question_bank_dropping_incomplete_rows(team):
    items = [
        {"trigger_kind": "ip (external)", "question": "Who registered the domain?", "enabled": False},
        {"trigger_kind": " host ", "question": " Which account was logged on? ", "tags": ["host"]},
        {"trigger_kind": "host", "question": "   "},
        {"question": "A question with no kind"},
        {"trigger_kind": "host"},
    ]

    rows = team.intel.ok("put", "/v1/intel/question-bank", json={"items": items})

    assert [{k: r[k] for k in ("trigger_kind", "question", "tags", "enabled")} for r in rows] == [
        {"trigger_kind": "host", "question": "Which account was logged on?", "tags": ["host"], "enabled": True},
        {"trigger_kind": "ip (external)", "question": "Who registered the domain?", "tags": [], "enabled": False},
    ]
    assert team.admin.ok("get", "/v1/intel/question-bank") == rows


def test_intel_replaces_the_data_sources_dropping_incomplete_rows(team):
    items = [
        {"platform": " Zeek ", "data_category": " network ", "notes": "conn.log only"},
        {"platform": "Elastic", "data_category": "endpoint", "description": "Sysmon via Winlogbeat", "enabled": False},
        {"platform": "Splunk"},
        {"data_category": "identity"},
    ]

    rows = team.intel.ok("put", "/v1/intel/data-sources", json={"items": items})

    assert [{k: v for k, v in r.items() if k != "id"} for r in rows] == [
        {
            "platform": "Elastic",
            "data_category": "endpoint",
            "description": "Sysmon via Winlogbeat",
            "notes": "",
            "enabled": False,
        },
        {"platform": "Zeek", "data_category": "network", "description": "", "notes": "conn.log only", "enabled": True},
    ]


def test_intel_replaces_the_canned_questions_dropping_empty_ones(team):
    items = [{"text": " Is the host still talking out? ", "tags": ["c2"]}, {"text": "Who owns it?"}, {"text": " "}]

    rows = team.intel.ok("put", "/v1/intel/canned-questions", json={"items": items})

    assert [(r["text"], r["tags"]) for r in rows] == [("Is the host still talking out?", ["c2"]), ("Who owns it?", [])]


# ---- coach controls -------------------------------------------------------------------------


def test_pausing_the_coach_stops_it_for_the_whole_organization(team, board):
    paused = team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach", json={"message": "what next?"})

    assert paused == {"paused": True}
    assert r.status_code == 409 and "paused" in r.json()["detail"]
    assert team.intel.ok("get", "/v1/intel/coach-controls")["paused"] is True


def test_resuming_the_coach_lets_the_team_ask_again(team, board):
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    resumed = team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": False})

    assert resumed == {"paused": False}
    assert team.lead.post(f"/v1/investigations/{board['id']}/coach", json={"message": "next?"}).status_code == 202


@pytest.mark.parametrize("who", ["lead", "admin"])
def test_only_the_intel_cell_controls_the_coach(team, who):
    client = getattr(team, who)

    assert client.post("/v1/intel/coach-controls/pause", json={"paused": True}).status_code == 403
    assert client.get("/v1/intel/coach-controls").status_code == 403


def test_controls_count_runs_by_status(team, board):
    _ask(team, board["id"], "what next?")

    controls = team.intel.ok("get", "/v1/intel/coach-controls")

    assert controls == {
        "paused": False,
        "mode": "operational",
        "model_policy": "off",
        "by_status": {"offline": 2},  # the opening question and the answer
        "guard_hits": [],
    }


def test_controls_list_the_answers_the_output_guard_caught(team, board, claude):
    team.set_policy(model_policy="cloud")
    claude.answer("The attacker moved laterally to FS-01. Which account did they use?")
    claude.answer("Which account logged on to FS-01, and from where?")

    _ask(team, board["id"], "where did they go next?")

    [caught] = team.intel.ok("get", "/v1/intel/coach-controls")["guard_hits"]
    assert (caught["investigation_id"], caught["trigger"], caught["mode"], caught["status"]) == (
        board["id"],
        "on_demand",
        "operational",
        "ok",
    )
    assert [h["rule"] for h in caught["hits"]] == ["unevidenced_finding"]
    assert _last_coach_card(team, board["id"])["body"] == "Which account logged on to FS-01, and from where?"


# ---- the exchange log -----------------------------------------------------------------------


def test_exchange_log_shows_the_latest_runs_with_long_answers_cut(team, board, claude):
    team.set_policy(model_policy="cloud")
    claude.answer(LONG_ANSWER)
    _ask(team, board["id"], "what next?")

    newest, opening = team.admin.ok("get", "/v1/admin/agent-log", params={"agent": "coach"})

    assert (newest["status"], newest["model"], newest["trigger"]) == ("ok", "anthropic/claude-sonnet-5-5", "on_demand")
    assert newest["response"] == LONG_ANSWER[:2000]
    assert (opening["status"], opening["trigger"]) == ("offline", "open")


def test_exchange_log_returns_at_most_limit_rows(team, board):
    _ask(team, board["id"], "what next?")

    rows = team.admin.ok("get", "/v1/admin/agent-log", params={"limit": 1})

    assert [r["trigger"] for r in rows] == ["on_demand"]


def test_exchange_log_of_another_agent_leaves_the_coach_out(team, board):
    assert team.admin.ok("get", "/v1/admin/agent-log", params={"agent": "map"}) == []


def test_exchange_log_is_for_admins_only(team):
    assert team.intel.get("/v1/admin/agent-log").status_code == 403


# ---- personal data and the model ------------------------------------------------------------


def test_personal_data_is_redacted_on_the_way_to_the_model_and_restored_after(team, board, claude):
    team.set_policy(model_policy="cloud", pii_redaction=True)
    claude.answer("Did <EMAIL_1> see a pop-up when the task was created?")

    _ask(team, board["id"], "Should I call h.ali@corp.example about this?")

    sent = claude.bodies[0]["messages"][0]["content"]
    assert "h.ali@corp.example" not in sent and "<EMAIL_1>" in sent
    assert (
        _last_coach_card(team, board["id"])["body"] == "Did h.ali@corp.example see a pop-up when the task was created?"
    )
