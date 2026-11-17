"""What the link chart holds (SPEC 4.8): which boards and observables are drawn, a suggested link and
what accepting it does, and which campaign a connected group is attached to."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

from bluemeld.linkchart.groups import assign_campaigns
from bluemeld.linkchart.models import Campaign
from bluemeld.linkchart.shapes import ChartGroup

from small_org import SmallOrg

HASH = "d41d8cd98f00b204e9800998ecf8427e"


def _board(org: SmallOrg, title: str) -> Any:
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})["investigation"]


def _tag(org: SmallOrg, inv_id: str, type_: str, value: str) -> Any:
    return org.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": type_, "value": value})


def _chart(org: SmallOrg) -> Any:
    return org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/chart")


def _group(name: str, *boards: str) -> ChartGroup:
    """A connected group of these boards, not yet attached to a campaign."""
    return ChartGroup(
        id=name,
        board_ids=list(boards),
        observable_ids=[],
        campaign_id=None,
        also=[],
        closed=False,
        new_since_closed=[],
    )


def test_draft_boards_are_not_on_the_chart(app, db):
    org = SmallOrg(app, db)
    board = _board(org, "Beacon")
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/intake", json={"payload": {"title": "Alert: rare domain"}})

    chart = _chart(org)

    assert [b["id"] for b in chart["boards"]] == [board["id"]]


def test_a_value_a_question_is_about_is_drawn(app, db):
    org = SmallOrg(app, db)
    board = _board(org, "Beacon")
    o = _tag(org, board["id"], "ip", "198.51.100.7")
    question = {"anchor_kind": "observable", "anchor_id": o["id"], "text": "Who owns it?", "for_kind": "team"}
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/questions", json=question)

    chart = _chart(org)

    assert "198.51.100.7" in {x["value"] for x in chart["observables"]}


def test_accepting_a_suggested_link_announces_the_overlap(app, db):
    org = SmallOrg(app, db)
    tagged, mentioned = _board(org, "Beacon A"), _board(org, "Beacon B")
    _tag(org, tagged["id"], "hash", HASH)
    org.lead.ok("post", f"/v1/investigations/{mentioned['id']}/cards", json={"body": f"Seen {HASH} on the share"})
    s = next(s for s in _chart(org)["suggestions"] if s["investigation_id"] == mentioned["id"])

    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/chart/suggestions/accept", json=s)

    cards = org.lead.ok("get", f"/v1/investigations/{mentioned['id']}/cards")
    overlaps = [c["body"] for c in cards if c["meta"].get("type") == "deconfliction"]
    assert overlaps == [f"This board overlaps #{tagged['number']} Beacon A (shared: {HASH})."]


def test_a_value_only_a_check_names_is_not_suggested_for_tagging(app, db):
    org = SmallOrg(app, db)
    tagged, checked = _board(org, "Beacon A"), _board(org, "Beacon B")
    _tag(org, tagged["id"], "hash", HASH)
    check = {"what": f"Looked for {HASH} on the share", "platform": "CrowdStrike", "outcome": "nothing_found"}
    org.lead.ok("post", f"/v1/investigations/{checked['id']}/checks", json=check)

    chart = _chart(org)

    assert [s for s in chart["suggestions"] if s["investigation_id"] == checked["id"]] == []


@pytest.mark.unit
def test_a_group_goes_to_the_oldest_of_two_campaigns_sharing_as_many_boards():
    t = datetime(2026, 9, 1, tzinfo=timezone.utc)
    newer = Campaign(id="cmp_new", board_ids=["a", "b"], created_at=t + timedelta(days=1))
    older = Campaign(id="cmp_old", board_ids=["a", "b"], created_at=t)
    more = Campaign(id="cmp_more", board_ids=["c", "d", "e"], created_at=t + timedelta(days=2))
    groups = [_group("g1", "a", "b", "c"), _group("g2", "c", "d", "e")]

    assign_campaigns(groups, [newer, older, more])

    assert [(g["campaign_id"], g["also"]) for g in groups] == [("cmp_old", ["cmp_new"]), ("cmp_more", [])]
