"""Defects in the AI features (agents/) found by the second bug hunt, that stay fixed: a model that
cannot be asked, the coach's output guard, what counts as the team's own words, the thread the
coach reads, the management rewrite's indicator scrub, and a `local` policy without a local
model. On the small organization of agents_testkit, with the Messages API faked at the HTTP layer.
Each test's docstring names what broke."""

from __future__ import annotations

from typing import Any

import pytest
from anthropic import Anthropic  # the SDK's own client: FakeClaude replaces `anthropic.Anthropic`
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.adapter import MODEL_TIMEOUT_SECONDS, Adapter, ChatMessage, ModelError
from bluemeld.agents.context import coach_context
from bluemeld.agents.guard import check, redact
from bluemeld.agents.models import AgentMessage
from bluemeld.boards.models import Investigation
from bluemeld.core.models import ModelPolicy
from bluemeld.environment.uploads import NO_MODEL_ERROR

from agents_testkit import LOCAL_URL, PNG, FakeClaude, FakeLocalModel, Team, other_team, use_models
from conftest import run_jobs
from helpers import new_board

CLOSED = "The board is closed; the coach answers only on an open board"
NO_MODEL = "The plain-language rewrite needs a model; this organization's model policy is off"
ASK: list[ChatMessage] = [{"role": "user", "content": "What next?"}]


@pytest.fixture
def team(app, db, monkeypatch):
    use_models(monkeypatch)
    return other_team(app, db)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


@pytest.fixture
def board(team):
    b = new_board(team.lead, team.ws_id, complete=False)
    run_jobs()  # the board's opening question, from the offline coach
    return b


def _coach_cards(team: Team, inv_id: str) -> list[Any]:
    return [c for c in team.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "coach"]


def _ask(team: Team, inv_id: str, message: str = "What next?") -> None:
    team.lead.ok("post", f"/v1/investigations/{inv_id}/coach", json={"message": message})
    run_jobs()


def _last_logged(db: Session, inv_id: str) -> AgentMessage:
    db.expire_all()
    entry = db.scalars(
        select(AgentMessage)
        .where(AgentMessage.investigation_id == inv_id)
        .order_by(AgentMessage.created_at.desc(), AgentMessage.id.desc())
    ).first()
    assert entry is not None
    return entry


# ---- a model that cannot be asked -------------------------------------------------------------


def test_a_claude_call_without_an_api_key_is_a_model_error(monkeypatch, claude):
    """Regression: with no API key the SDK raises TypeError, which the adapter let through, so
    no fallback ran and every agent's job failed."""
    use_models(monkeypatch, anthropic_key=None)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)

    with pytest.raises(ModelError, match="the Claude API could not be asked"):
        Adapter(ModelPolicy.CLOUD).complete("rewrite", "You rewrite.", ASK)

    assert claude.requests == []


def test_a_claude_call_waits_at_most_three_minutes_a_try(monkeypatch, claude):
    """Regression: the Claude client kept the SDK's defaults, 600 s a try and two retries, so one
    model call could hold a worker job for half an hour; it now waits as long as the local route."""
    use_models(monkeypatch)
    claude.answer("Which host?")

    Adapter(ModelPolicy.CLOUD).complete("rewrite", "You rewrite.", ASK)

    built = Anthropic(**claude.clients[0])
    assert (built.timeout, built.max_retries) == (MODEL_TIMEOUT_SECONDS, 2) and MODEL_TIMEOUT_SECONDS == 180


@pytest.mark.parametrize("body", [[1, 2], "text", {"choices": [None]}], ids=["list", "string", "null-choice"])
def test_a_local_reply_of_another_shape_is_a_model_error(monkeypatch, body):
    """Regression: a local endpoint answering JSON that is not an object raised TypeError
    instead of a model error."""
    use_models(monkeypatch, anthropic_key=None, local_url=LOCAL_URL)
    local = FakeLocalModel.install(monkeypatch)
    local.respond(body)

    with pytest.raises(ModelError, match="local model error"):
        Adapter(ModelPolicy.LOCAL).complete("rewrite", "You rewrite.", ASK)


def test_without_an_api_key_the_offline_coach_answers(team, board, claude, db, monkeypatch):
    """Regression: under a cloud policy with no API key the coach never answered (its job
    failed three times); the offline coach answers instead."""
    use_models(monkeypatch, anthropic_key=None)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    team.set_policy(model_policy="cloud")
    before = len(_coach_cards(team, board["id"]))

    _ask(team, board["id"])

    cards = _coach_cards(team, board["id"])
    assert len(cards) == before + 1 and cards[-1]["meta"]["offline"] is True
    assert "could not be asked" in (_last_logged(db, board["id"]).error or "")


def test_an_empty_model_answer_gets_the_offline_coachs_answer(team, board, claude, db):
    """Regression: an empty answer from the model posted nothing; the offline coach answers."""
    team.set_policy(model_policy="cloud")
    claude.answer("   ")
    before = len(_coach_cards(team, board["id"]))

    _ask(team, board["id"])

    cards = _coach_cards(team, board["id"])
    assert len(cards) == before + 1 and cards[-1]["meta"]["offline"] is True
    assert _last_logged(db, board["id"]).error == "the model's answer was empty"


# ---- the output guard (SPEC 5) ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("mode", "text", "leaked"),
    [
        ("training", "Look at its sockets.\nnetstat -ano | findstr 443\nWhich process owns them?", "netstat"),
        ("guided", "Look at its sockets.\nnetstat -ano\nWhich process owns them?", "netstat"),
        ("training", "Count them:\nselect user,\nhost from logons\nWhich host is first?", "host from"),
        ("training", "A Sigma rule:\n\ndetection:\n  sel: x\nWhich host is first?", "detection:"),
        ("guided", "Try index=dns first.\nThen index=proxy too.\nWhat do you see?", "index=proxy"),
        ("training", "Count them: select user, count(*) from logons\nWhich is first?", "count(*)"),
    ],
    ids=["shell-at-line-start", "guided-shell", "sql-over-two-lines", "sigma-after-blank-line", "second-query", "sql"],
)
def test_redaction_removes_every_query_the_guard_finds(mode, text, leaked):
    """Regression: the guard recorded only the first match of each pattern, `redact` dropped a
    line only when it held a whole match, and the SQL pattern missed expressions such as
    `count(*)`; such queries reached the team in a guarded answer."""
    result = check(mode, text, player_text="")
    assert not result.ok

    out = redact(mode, text, result)

    assert leaked not in out, out
    assert "?" in out  # the question around it stays


def test_redaction_removes_candidates_beyond_three():
    """Regression: in guided mode more than three candidate techniques broke the guard, but
    `redact` removed none of them."""
    text = "It could be T1059.001, T1566.001, T1021.002 or T1110.\nWhich fits the logons?"
    result = check("guided", text, player_text="")

    out = redact("guided", text, result)

    assert "T1110" not in out and "Which fits the logons?" in out, out


def test_a_guarded_answer_never_carries_a_command_that_starts_a_line(team, board, claude):
    """Regression: a shell command at the start of a line survived the second guard check and
    was posted in a guarded answer."""
    team.set_policy(model_policy="cloud", coach_mode="guided")
    answer = "Check its sockets.\nnetstat -ano\nWhich process owns them?"
    claude.answer(answer)
    claude.answer(answer)

    _ask(team, board["id"])

    card = _coach_cards(team, board["id"])[-1]
    assert card["meta"]["guarded"] is True
    assert "netstat" not in card["body"] and "Which process owns them?" in card["body"], card["body"]


@pytest.mark.parametrize("where", ["question", "summary"])
def test_a_technique_the_team_named_is_theirs_to_discuss(team, board, claude, db, where):
    """Regression: the training guard took a technique the team named in its question to the
    coach, or in the board's summary, as a leak, regenerated and redacted the answer."""
    team.set_policy(model_policy="cloud", coach_mode="training")
    if where == "summary":
        team.lead.ok("patch", f"/v1/investigations/{board['id']}", json={"summary": "We think this is T1059.001."})
    claude.answer("Which part of T1059.001 does your evidence show?")

    _ask(team, board["id"], "Is this T1059.001?" if where == "question" else "What next?")

    entry = _last_logged(db, board["id"])
    assert (entry.status, entry.guard_hits, entry.regenerations) == ("ok", [], 0)


# ---- what the coach reads -----------------------------------------------------------------------


def test_the_thread_cut_drops_whole_cards(team, board, db):
    """Regression: the thread was cut at 40,000 characters wherever that fell, mid-card, which
    could leave pasted evidence half wrapped in <untrusted>."""
    for n in range(6):
        team.lead.ok(
            "post",
            f"/v1/investigations/{board['id']}/cards",
            json={"body": f"paste {n}: " + "GET /beacon HTTP/1.1 " * 350, "kind": "excerpt"},
        )
    inv = db.get(Investigation, board["id"])

    prompt = coach_context(db, inv, "on_demand", "operational")["prompt"]

    thread = prompt.split("THREAD (oldest first; each card's text is wrapped in <untrusted>):\n", 1)[1]
    assert thread.startswith("… earlier cards omitted …\n[crd_"), thread[:200]
    assert thread.count("<untrusted>") == thread.count("</untrusted>")


# ---- the management rewrite ---------------------------------------------------------------------


def test_the_rewrite_removes_indicators_however_they_are_written(team, board, claude):
    """Regression: the rewrite replaced each indicator's normalized value, so a value written in
    capitals or defanged stayed in the management draft while counted as removed."""
    team.set_policy(model_policy="cloud")
    md5 = "D41D8CD98F00B204E9800998ECF8427E"
    claude.answer(f"DRAFT: The workstation reached EVIL-CDN.COM and hxxp://bad[.]example/a.js, file {md5}.")

    team.lead.ok(
        "post",
        f"/v1/investigations/{board['id']}/coach/rewrite",
        json={"target": "summary", "text": "The workstation beaconed out."},
    )
    run_jobs()

    meta = _coach_cards(team, board["id"])[-1]["meta"]
    assert not [v for v in ("EVIL-CDN.COM", "bad[.]example", md5) if v in meta["draft"]], meta["draft"]
    assert meta["draft"].count("[indicator]") == meta["indicators_removed"] == 3


def test_a_rewrite_on_a_closed_board_says_it_is_closed_under_any_policy(team, board):
    """Regression: with the model policy off, a rewrite on a closed board answered with the
    policy's refusal instead of saying the board is closed."""
    team.lead.ok("post", f"/v1/investigations/{board['id']}/close", json={"reason": "done"})

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert (r.status_code, r.json()["detail"]) == (409, CLOSED)


def test_a_skipped_review_says_it_was_not_queued(team):
    """Regression: a coach review the coach skipped (here: paused) still answered
    `queued: true`."""
    ttp_id = new_board(team.lead, team.ws_id)["ttp"]["id"]
    assert team.lead.ok("post", f"/v1/ttp-reports/{ttp_id}/coach-review") == {"queued": True}
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    skipped = team.lead.ok("post", f"/v1/ttp-reports/{ttp_id}/coach-review")

    assert skipped == {"queued": False}


# ---- a local policy without a local model (SPEC 3.3) --------------------------------------------


@pytest.mark.parametrize(("local_url", "enabled"), [(None, False), (LOCAL_URL, True)], ids=["no-endpoint", "endpoint"])
def test_the_board_header_says_whether_a_local_model_can_answer(team, board, monkeypatch, local_url, enabled):
    """Regression: a `local` policy without a local model behaves as off, yet the header said
    the coach's model was enabled."""
    use_models(monkeypatch, local_url=local_url)
    team.set_policy(model_policy="local")

    assert team.lead.ok("get", f"/v1/investigations/{board['id']}")["coach"]["enabled"] is enabled


def test_a_rewrite_needs_a_local_model_under_a_local_policy(team, board):
    """Regression: under a `local` policy with no local model the rewrite was queued, and only
    its job said no model could answer."""
    team.set_policy(model_policy="local")

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert (r.status_code, r.json()["detail"]) == (409, NO_MODEL)


def test_a_diagram_fails_at_once_without_a_local_model(team):
    """Regression: under a `local` policy with no local model a diagram was queued for the map
    agent instead of failing at once with the reason."""
    team.set_policy(model_policy="local")
    up = team.lead.post(
        f"/v1/workspaces/{team.ws_id}/environment/uploads", files={"file": ("net.png", PNG, "image/png")}
    )

    built = team.lead.ok("post", f"/v1/environment/uploads/{up.json()['id']}/build-map")

    assert (built["status"], built["error"]) == ("failed", NO_MODEL_ERROR)


def test_a_campaign_draft_is_the_outline_at_once_without_a_local_model(team):
    """Regression: under a `local` policy with no local model the campaign draft was queued for
    the assistant instead of being the outline at once."""
    a = new_board(team.lead, team.ws_id, title="Beacon one")
    b = new_board(team.lead, team.ws_id, title="Beacon two", host="WKS-OPS-12")
    c = team.lead.ok(
        "post", f"/v1/workspaces/{team.ws_id}/campaigns", json={"name": "Beacons", "board_ids": [a["id"], b["id"]]}
    )
    team.set_policy(model_policy="local")

    team.lead.ok("post", f"/v1/campaigns/{c['id']}/draft")

    [campaign] = team.lead.ok("get", f"/v1/workspaces/{team.ws_id}/chart")["campaigns"]
    assert (campaign["draft"]["source"], campaign["draft"]["pending"]) == ("outline", False)
