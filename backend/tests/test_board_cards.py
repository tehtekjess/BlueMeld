"""Cards on a board (SPEC 2.2, 4.10, and 1.3 note 2): who posts, edits and deletes which cards
(only its author changes a card's text; a lead also deletes any card a team member wrote), what a team may post,
the edit lock, pins and tags, anchoring a card to a report, and presence."""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from bluemeld import realtime
from bluemeld.boards import cards, presence
from bluemeld.boards.routes import cards as card_routes
from bluemeld.db import utcnow

from conftest import UserClient
from helpers import new_board, to_management
from small_org import SmallOrg

HOLDER = "Other Investigator"  # the lead's name in the small organization


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def ann(org: SmallOrg) -> UserClient:
    """An investigator (not a lead) of the team."""
    return org.person("ann@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """The time the card routes see; move it with `clock.at += ...`."""
    held = SimpleNamespace(at=utcnow())
    for module in (cards, card_routes):
        monkeypatch.setattr(module, "utcnow", lambda: held.at)
    return held


def _board(org: SmallOrg) -> str:
    return str(new_board(org.lead, org.ws_id, complete=False)["id"])


def _post(c: UserClient, inv: str, **body: Any) -> Any:
    return c.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "note", **body})


def _listed(org: SmallOrg, inv: str) -> dict[str, Any]:
    return {c["id"]: c for c in org.lead.ok("get", f"/v1/investigations/{inv}/cards")}


def _management_comment(org: SmallOrg) -> tuple[str, Any]:
    """A board Management reads through a version of its report, and Management's comment on it."""
    board = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    comment = org.mgmt.ok(
        "post", f"/v1/management/investigations/{board['id']}/comments", json={"body": "Is this contained?"}
    )
    return board["id"], comment


def _system_card(org: SmallOrg, inv: str) -> Any:
    """A system card on the board: closing and reopening it posts two."""
    org.lead.ok("post", f"/v1/investigations/{inv}/close")
    org.lead.ok("post", f"/v1/investigations/{inv}/reopen")
    return [c for c in _listed(org, inv).values() if c["kind"] == "system"][-1]


# ---- posting --------------------------------------------------------------------------------


def test_posting_a_card_makes_the_author_a_board_member(org, ann):
    inv = _board(org)

    _post(ann, inv)

    assert ann.me["user"]["id"] in [m["user_id"] for m in org.lead.ok("get", f"/v1/investigations/{inv}/members")]


@pytest.mark.parametrize(
    ("asked", "kind"),
    [("note", "note"), ("excerpt", "excerpt"), ("query", "query"), ("intel", "note"), ("system", "note")],
)
def test_the_team_posts_notes_excerpts_and_queries_only(org, asked, kind):
    inv = _board(org)

    card = _post(org.lead, inv, kind=asked)

    assert card["kind"] == kind


def test_a_query_cards_platform_is_kept_to_120_characters(org):
    inv = _board(org)

    card = _post(org.lead, inv, kind="query", meta={"platform": "S" * 121})

    assert card["meta"] == {"platform": "S" * 120}


def test_a_card_anchors_to_a_report_of_its_workspace(org):
    board = new_board(org.lead, org.ws_id)

    card = _post(org.lead, board["id"], ttp_report_id=board["ttp"]["id"])

    assert card["ttp_report_id"] == board["ttp"]["id"]


def test_a_card_does_not_anchor_to_another_workspaces_report(org):
    second = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": second}])
    theirs = new_board(lead2, second)["ttp"]["id"]
    inv = _board(org)

    r = org.lead.post(f"/v1/investigations/{inv}/cards", json={"body": "x", "ttp_report_id": theirs})

    assert (r.status_code, r.json()["detail"]) == (422, "That TTP report is not in this workspace")


def test_gold_reading_a_board_cannot_post_to_it(org):
    inv = _board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/assistance-requests", json={"question": "Which query?"})

    r = org.mgmt.post(f"/v1/investigations/{inv}/cards", json={"body": "Try this"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the team and the Intel cell post to a board")


# ---- editing and the lock -------------------------------------------------------------------


def test_a_team_member_does_not_edit_another_members_note(org, ann):
    """Only a card's author changes its text (SPEC 2.2), even with the author's lock let go."""
    inv = _board(org)
    card = _post(org.lead, inv, body="the lead's note")
    org.lead.ok("delete", f"/v1/cards/{card['id']}/lock")

    r = ann.patch(f"/v1/cards/{card['id']}", json={"body": "Ann's edit"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the author can edit this card")
    assert _listed(org, inv)[card["id"]]["body"] == "the lead's note"


def test_the_team_does_not_edit_a_management_comment(org):
    inv, comment = _management_comment(org)

    r = org.lead.patch(f"/v1/cards/{comment['id']}", json={"body": "x"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the author can edit this card")
    assert _listed(org, inv)[comment["id"]]["body"] == "Is this contained?"


def test_the_author_edits_their_own_note(org, ann):
    card = _post(ann, _board(org), body="first draft")

    edited = ann.ok("patch", f"/v1/cards/{card['id']}", json={"body": "second draft"})

    assert edited["body"] == "second draft"


def test_the_team_cannot_edit_an_intel_card(org):
    inv = _board(org)
    card = org.intel_lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Seen elsewhere"})

    r = org.lead.patch(f"/v1/cards/{card['id']}", json={"body": "x"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the author can edit this card")


def test_only_the_author_edits_a_system_card(org, ann):
    inv = _board(org)
    system = _system_card(org, inv)

    r = ann.patch(f"/v1/cards/{system['id']}", json={"body": "x"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the author can edit this card")


def test_an_evidence_cards_text_cannot_change(org):
    board = new_board(org.lead, org.ws_id, complete=False)

    r = org.lead.patch(f"/v1/cards/{board['card']['id']}", json={"body": "x"})

    assert (r.status_code, r.json()["detail"]) == (
        409,
        "This card is evidence; its content is immutable (edit the caption instead)",
    )


def test_an_edit_renews_the_editors_lock(org, ann, clock):
    card = _post(org.lead, _board(org), body="typing")
    clock.at += timedelta(seconds=20)
    org.lead.ok("patch", f"/v1/cards/{card['id']}", json={"body": "still typing"})
    clock.at += timedelta(seconds=20)

    r = ann.post(f"/v1/cards/{card['id']}/lock")

    assert (r.status_code, r.json()["detail"]) == (409, f"{HOLDER} is editing this card")


def test_a_lock_call_renews_the_lock(org, ann, clock):
    card = _post(org.lead, _board(org), body="typing")
    clock.at += timedelta(seconds=20)
    org.lead.ok("post", f"/v1/cards/{card['id']}/lock")
    clock.at += timedelta(seconds=20)

    r = ann.post(f"/v1/cards/{card['id']}/lock")

    assert (r.status_code, r.json()["detail"]) == (409, f"{HOLDER} is editing this card")


@pytest.mark.parametrize(
    ("change", "field", "value"), [({"pinned": True}, "pinned", True), ({"tags": ["c2"]}, "tags", ["c2"])]
)
def test_pins_and_tags_need_no_lock(org, ann, change, field, value):
    card = _post(org.lead, _board(org), body="typing")  # the lead holds the lock

    out = ann.ok("patch", f"/v1/cards/{card['id']}", json=change)

    assert (out[field], out["body"]) == (value, "typing")


def test_tags_are_kept_to_20_of_40_characters(org):
    card = _post(org.lead, _board(org))

    out = org.lead.ok("patch", f"/v1/cards/{card['id']}", json={"tags": ["t" * 41] + [f"t{n}" for n in range(25)]})

    assert (len(out["tags"]), out["tags"][0]) == (20, "t" * 40)


def test_intel_author_unlocks_its_own_intel_card(org):
    inv = _board(org)
    card = org.intel_lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Seen elsewhere"})
    org.intel_lead.ok("post", f"/v1/cards/{card['id']}/lock")

    org.intel_lead.ok("delete", f"/v1/cards/{card['id']}/lock")

    assert _listed(org, inv)[card["id"]]["locked_by"] is None


# ---- deleting --------------------------------------------------------------------------------


def test_an_evidence_card_cannot_be_deleted(org):
    board = new_board(org.lead, org.ws_id, complete=False)

    r = org.lead.delete(f"/v1/cards/{board['card']['id']}")

    assert (r.status_code, r.json()["detail"]) == (
        409,
        "Evidence cards cannot be deleted; tombstone the evidence instead",
    )


def test_an_investigator_does_not_delete_someone_elses_card(org, ann):
    card = _post(org.lead, _board(org))

    r = ann.delete(f"/v1/cards/{card['id']}")

    assert (r.status_code, r.json()["detail"]) == (403, "Only the author or a lead can delete a card")


@pytest.mark.parametrize("kind", ["note", "excerpt", "query"])
def test_a_lead_deletes_a_team_card_someone_else_wrote(org, ann, kind):
    inv = _board(org)
    card = _post(ann, inv, kind=kind)

    org.lead.ok("delete", f"/v1/cards/{card['id']}")

    assert card["id"] not in _listed(org, inv)


@pytest.mark.parametrize(
    ("kind", "path", "body"),
    [
        ("hypothesis", "hypotheses", {"text": "A USB drive"}),
        ("event", "events", {"kind": "other", "description_analyst": "Ann saw a logon"}),
    ],
)
def test_a_lead_deletes_a_hypothesis_or_event_card_another_member_wrote(org, ann, kind, path, body):
    inv = _board(org)
    ann.ok("post", f"/v1/investigations/{inv}/{path}", json=body)
    [card] = [c for c in _listed(org, inv).values() if c["kind"] == kind]

    org.lead.ok("delete", f"/v1/cards/{card['id']}")

    assert card["id"] not in _listed(org, inv)


def test_a_lead_does_not_delete_the_event_card_of_a_containment_gold_recorded(org):
    inv = _board(org)
    ar = org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/action-requests",
        json={"action_key": "block_ip_firewall", "target": "203.0.113.7"},
    )
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    org.mgmt.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={})
    org.mgmt.ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "Blocked."})
    [card] = [c for c in _listed(org, inv).values() if c["kind"] == "event"]

    r = org.lead.delete(f"/v1/cards/{card['id']}")

    assert (r.status_code, r.json()["detail"]) == (403, cards.A_LEAD_DELETES_TEAM_CARDS)


def test_a_lead_does_not_delete_an_intel_card(org):
    inv = _board(org)
    card = org.intel_lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Seen elsewhere"})

    r = org.lead.delete(f"/v1/cards/{card['id']}")

    assert (r.status_code, r.json()["detail"]) == (403, cards.A_LEAD_DELETES_TEAM_CARDS)
    assert card["id"] in _listed(org, inv)


def test_a_lead_does_not_delete_a_management_comment(org):
    inv, comment = _management_comment(org)

    r = org.lead.delete(f"/v1/cards/{comment['id']}")

    assert (r.status_code, r.json()["detail"]) == (403, cards.A_LEAD_DELETES_TEAM_CARDS)
    assert comment["id"] in _listed(org, inv)


def test_a_lead_does_not_delete_a_system_card(org):
    inv = _board(org)
    system = _system_card(org, inv)  # posted as the lead closed and reopened the board: theirs

    r = org.person("lead2@other.test", [{"role": "lead", "workspace_id": org.ws_id}]).delete(
        f"/v1/cards/{system['id']}"
    )

    assert (r.status_code, r.json()["detail"]) == (403, cards.A_LEAD_DELETES_TEAM_CARDS)


def test_a_lead_deletes_a_team_members_card_and_it_is_audited(org, ann):
    inv = _board(org)
    card = _post(ann, inv, body="dst=198.51.100.12")

    org.lead.ok("delete", f"/v1/cards/{card['id']}")

    audited = org.admin.ok("get", "/v1/admin/audit", params={"action": "card.deleted", "target_id": card["id"]})
    assert card["id"] not in _listed(org, inv) and len(audited) == 1


# ---- presence -------------------------------------------------------------------------------


def test_presence_is_announced_to_the_boards_viewers(org, monkeypatch):
    inv = _board(org)
    sent: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: sent.append((topic, dict(payload))))

    org.lead.ok("post", f"/v1/investigations/{inv}/presence", json={"card_id": None})

    assert [t for t, p in sent if p.get("type") == "presence"] == [f"inv:{inv}"]


@pytest.mark.parametrize(
    ("later", "present"), [(presence.PRESENCE_TTL_SECONDS, True), (presence.PRESENCE_TTL_SECONDS + 0.001, False)]
)
def test_presence_lapses_after_25_seconds(org, ann, monkeypatch, later, present):
    inv = _board(org)
    clock = SimpleNamespace(now=1_000_000.0)
    monkeypatch.setattr(presence, "time", SimpleNamespace(time=lambda: clock.now))
    org.lead.ok("post", f"/v1/investigations/{inv}/presence", json={})
    clock.now += later

    people = ann.ok("get", f"/v1/investigations/{inv}/presence")

    assert (HOLDER in {p["name"] for p in people}) is present
