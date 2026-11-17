"""The Intel cell produces as well as reviews (SPEC 2.12, 2.14, 4.8): it asks several teams, or all of
them, the same question at once; it names campaigns and writes their theories on a team's mind map,
which says who wrote what; and teams read its published actor briefs, without anything that names
another team."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import User

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


# ---- asking several teams --------------------------------------------------------------------------


def _ask(org: SmallOrg, **body: Any) -> Any:
    return org.intel_lead.post("/v1/intel/questions", json={"text": "Seen beaconing to 203.0.113.7?", **body})


def test_the_intel_cell_asks_every_team_at_once(org):
    second = org.workspace("Second team")

    asked = _ask(org, all_teams=True).json()

    assert sorted(q["workspace"]["id"] for q in asked) == sorted([org.ws_id, second])
    assert len({q["batch_id"] for q in asked}) == 1 and asked[0]["batch_id"].startswith("qbt_")
    first = next(q for q in asked if q["workspace"]["id"] == org.ws_id)
    assert first["anchor"] == {"kind": "workspace", "id": org.ws_id, "label": "Other WS"}
    assert first["for"]["kind"] == "team" and first["asked_by"]["cell"] == "intel"


def test_a_team_answers_its_question_and_the_intel_cell_sees_the_batch(org):
    second = org.workspace("Second team")
    asked = _ask(org, workspace_ids=[org.ws_id, second]).json()
    mine = next(q for q in asked if q["workspace"]["id"] == org.ws_id)

    listed = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/questions")
    org.lead.ok("post", f"/v1/questions/{mine['id']}/answer", json={"answer": "No, nothing in the proxy logs."})
    seen = org.intel_lead.ok("get", "/v1/intel/questions?status=")

    assert [q["id"] for q in listed] == [mine["id"]]  # a team sees only its own
    batch = [q for q in seen if q["batch_id"] == mine["batch_id"]]
    assert sorted(q["status"] for q in batch) == ["answered", "open"]


def test_asking_teams_needs_a_question_and_teams_the_intel_cell_can_name(org):
    assert _ask(org, text=" ", all_teams=True).json()["detail"] == "Write the question"
    assert _ask(org, workspace_ids=[]).json()["detail"] == "Pick the teams to ask"
    assert _ask(org, workspace_ids=["ws_nowhere"]).status_code == 404
    assert org.lead.post("/v1/intel/questions", json={"text": "?", "all_teams": True}).status_code == 403


# ---- campaigns on a team's mind map ------------------------------------------------------------------


def _two_boards(org: SmallOrg) -> list[str]:
    return [new_board(org.lead, org.ws_id, title=f"Board {n}")["id"] for n in (1, 2)]


def _campaign(c: UserClient, org: SmallOrg, boards: list[str]) -> Any:
    return c.ok("post", f"/v1/workspaces/{org.ws_id}/campaigns", json={"name": "Port loader", "board_ids": boards})


def _chart_campaign(org: SmallOrg) -> Any:
    return org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/chart")["campaigns"][0]


def test_the_intel_cell_names_a_campaign_on_a_teams_mind_map_and_the_team_sees_who(org):
    boards = _two_boards(org)

    made = _campaign(org.intel_lead, org, boards)

    assert made["created_by"] == {"name": org.intel_lead.me["user"]["name"], "cell": "intel"}
    assert _chart_campaign(org)["created_by"]["cell"] == "intel"


def test_the_intel_cell_writes_a_teams_campaign_theory_and_the_team_writes_its_own(org):
    c = _campaign(org.lead, org, _two_boards(org))
    assert c["created_by"]["cell"] == "team" and c["theory_by"] is None

    by_intel = org.intel_lead.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_text": "One loader, two hosts."})
    by_team = org.lead.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_text": "Agreed."})

    assert by_intel["theory_by"] == {"name": org.intel_lead.me["user"]["name"], "cell": "intel"}
    assert by_team["theory_by"]["cell"] == "team"


def test_the_intel_cell_forgets_a_campaign_but_arranges_nothing_on_the_chart(org):
    c = _campaign(org.lead, org, _two_boards(org))

    assert org.intel_lead.delete(f"/v1/campaigns/{c['id']}").status_code == 200
    moved = org.intel_lead.put(f"/v1/workspaces/{org.ws_id}/chart/positions", json={"positions": []})
    assert moved.status_code in {403, 404}  # positions and suggestions stay the team's


# ---- teams read actor briefs ---------------------------------------------------------------------------


def _published_brief(org: SmallOrg, tlp: str = "AMBER", shared: bool = True) -> dict[str, Any]:
    actor = org.intel_lead.ok("post", "/v1/threat-actors", json={"name": f"HARBOR GULL {tlp}", "kind": "cluster"})
    org.intel_lead.ok("put", f"/v1/intel/threat-actors/{actor['id']}/brief", json={"brief_text": "Phishing, then WMI."})
    org.intel_lead.ok(
        "post",
        f"/v1/intel/threat-actors/{actor['id']}/brief/publish",
        json={"change_note": "First", "tlp": tlp, "share_with_teams": shared},
    )
    return dict(actor)


def test_a_team_reads_the_latest_brief_without_what_names_other_teams(org):
    actor = _published_brief(org)

    briefs = org.lead.ok("get", "/v1/actor-briefs")

    b = next(x for x in briefs if x["threat_actor"]["id"] == actor["id"])
    assert b["brief_text"] == "Phishing, then WMI." and b["tlp"] == "AMBER" and b["number"] == 1
    assert set(b) == {"id", "threat_actor", "number", "tlp", "change_note", "published_at", "brief_text", "techniques"}


def test_a_team_reads_no_brief_above_its_clearance(org, db):
    actor = _published_brief(org, tlp="RED")
    db.scalar(select(User).where(User.email == "inv@other.test")).tlp_clearance = "AMBER"
    db.commit()

    assert actor["id"] not in [b["threat_actor"]["id"] for b in org.lead.ok("get", "/v1/actor-briefs")]


def test_only_a_team_member_reads_briefs_here(org):
    assert org.mgmt.get("/v1/actor-briefs").status_code == 403


def test_a_brief_written_for_management_alone_stays_with_management(org):
    """Regression: every published brief reached the teams, though one written for Management may name a team."""
    actor = _published_brief(org, shared=False)

    assert actor["id"] not in [b["threat_actor"]["id"] for b in org.lead.ok("get", "/v1/actor-briefs")]


def test_a_batch_says_how_many_teams_it_asked_whatever_the_list_shows(org):
    second = org.workspace("Second team")
    asked = _ask(org, workspace_ids=[org.ws_id, second]).json()
    mine = next(q for q in asked if q["workspace"]["id"] == org.ws_id)
    org.lead.ok("post", f"/v1/questions/{mine['id']}/answer", json={"answer": "No."})

    still_open = org.intel_lead.ok("get", "/v1/intel/questions?status=open")

    assert [q["batch_size"] for q in still_open if q["batch_id"] == mine["batch_id"]] == [2]


def test_a_campaign_named_with_a_theory_has_it_from_the_start(org):
    made = org.intel_lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/campaigns",
        json={"name": "Port loader", "board_ids": _two_boards(org), "theory_text": "One loader."},
    )

    assert made["theory_mode"] == "own" and made["theory_text"] == "One loader."
    assert made["theory_by"]["cell"] == "intel"


def test_boards_already_named_are_not_named_again(org):
    """Regression: the team and the Intel cell naming one group at once made a campaign no group showed."""
    boards = _two_boards(org)
    _campaign(org.lead, org, boards)

    r = org.intel_lead.post(f"/v1/workspaces/{org.ws_id}/campaigns", json={"name": "Again", "board_ids": boards})

    assert r.status_code == 409
    assert r.json()["detail"] == "Those boards are already the campaign Port loader"


def test_the_assistants_draft_has_no_author(org):
    """Regression: a hand-written theory's author stayed on the campaign after it went back to the draft."""
    c = _campaign(org.lead, org, _two_boards(org))
    org.intel_lead.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_text": "One loader."})

    back = org.lead.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_mode": "ai"})
    own_again = org.lead.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_mode": "own"})

    assert back["theory_by"] is None
    assert own_again["theory_by"]["cell"] == "team"  # whoever makes it their own is its author
