"""A campaign's theory draft from the model (SPEC 2.15, 5, 4.13): what the prompt holds, personal
data redacted on the way and restored after, and the outline when the model fails. On a small
organization; model calls go through the real adapter with the Messages API faked."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.agents.models import AgentMessage
from bluemeld.linkchart.models import Campaign
from bluemeld.linkchart.theory import MAX_PROMPT_CHARS, draft_prompt

from agents_testkit import FakeClaude, Team, other_team, use_models
from conftest import run_jobs
from helpers import new_board


@pytest.fixture
def team(app, db, monkeypatch):
    use_models(monkeypatch)
    return other_team(app, db)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


def _campaign(team: Team, first_title: str = "Beacon one") -> Any:
    """A campaign of two of the team's boards (their opening questions already answered offline)."""
    a = new_board(team.lead, team.ws_id, title=first_title)
    b = new_board(team.lead, team.ws_id, title="Beacon two", host="WKS-OPS-12")
    run_jobs()
    body = {"name": "Beacons", "board_ids": [a["id"], b["id"]]}
    return team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/campaigns", json=body)


def _draft(team: Team) -> Any:
    [campaign] = team.lead.ok("get", f"/v1/workspaces/{team.ws_id}/chart")["campaigns"]
    return campaign["draft"]


def test_campaign_draft_falls_back_to_the_outline_when_the_model_fails(team, claude, db):
    c = _campaign(team)
    team.set_policy(model_policy="cloud")
    claude.fail(500)

    team.lead.ok("post", f"/v1/campaigns/{c['id']}/draft")
    run_jobs()

    assert (_draft(team)["source"], _draft(team)["pending"]) == ("outline", False)
    entry = db.scalars(select(AgentMessage).where(AgentMessage.agent == "campaign")).one()
    assert (entry.trigger, entry.status, "API error 500" in entry.error) == ("draft", "error", True)


def test_campaign_draft_redacts_personal_data(team, claude):
    c = _campaign(team, first_title="Mail from h.ali@corp.example")
    team.set_policy(model_policy="cloud", pii_redaction=True)
    claude.answer("<EMAIL_1> was targeted twice.")

    team.lead.ok("post", f"/v1/campaigns/{c['id']}/draft")
    run_jobs()

    sent = claude.bodies[-1]["messages"][0]["content"]
    assert ("h.ali@corp.example" in sent, "<EMAIL_1>" in sent) == (False, True)
    assert _draft(team)["text"] == "h.ali@corp.example was targeted twice."


def test_campaign_prompt_is_cut_to_24000_characters(team, db):
    c = _campaign(team)
    for inv_id in c["board_ids"]:
        team.lead.ok("patch", f"/v1/investigations/{inv_id}", json={"assessment": "n" * 15000})
        team.lead.ok("post", f"/v1/investigations/{inv_id}/hypotheses", json={"text": "h" * 15000})
    campaign = db.get(Campaign, c["id"])
    assert campaign is not None

    prompt = draft_prompt(db, campaign)

    inside = prompt.split("<untrusted>", 1)[1].rsplit("</untrusted>", 1)[0]
    assert len(inside.strip("\n")) == MAX_PROMPT_CHARS
