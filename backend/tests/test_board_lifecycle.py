"""The board itself (SPEC 2, Investigation): opening one, editing it, a draft's opening, closing
and reopening it, and who works on it."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.boards import service as board_service
from bluemeld.integrations.models import Job

from conftest import UserClient
from helpers import RivalFirst, outbox
from small_org import SmallOrg

TITLE_LIMIT = 300
TEXT_LIMIT = 20_000


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def alice(org: SmallOrg) -> UserClient:
    """An investigator (not a lead) of the team."""
    return org.person("alice@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _open(org: SmallOrg, **body: Any) -> Any:
    return org.lead.post(f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon", **body})


def _board(org: SmallOrg, **body: Any) -> str:
    r = _open(org, **body)
    assert r.status_code == 201, r.text
    return str(r.json()["investigation"]["id"])


def _inv(org: SmallOrg, inv_id: str) -> Any:
    return org.lead.ok("get", f"/v1/investigations/{inv_id}")["investigation"]


def _cards(org: SmallOrg, inv_id: str) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/investigations/{inv_id}/cards"))


def _closed(org: SmallOrg) -> str:
    inv = _board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": "hunt finished"})
    return inv


# ---- opening a board ----------------------------------------------------------------------


def test_opening_a_board_announces_it(db, org):
    inv = _board(org)

    created = outbox(db, "investigation.created")
    assert [o.payload["investigation"]["id"] for o in created] == [inv]
    assert org.admin.ok("get", "/v1/admin/audit?action=investigation.created")[0]["target_id"] == inv


@pytest.mark.parametrize("title", ["", "   "], ids=["empty", "blank"])
def test_a_board_needs_a_title(org, title):
    r = _open(org, title=title)

    assert r.status_code == 422 and r.json()["detail"] == "A title is the only required field"


@pytest.mark.parametrize(("length", "kept"), [(TITLE_LIMIT, TITLE_LIMIT), (TITLE_LIMIT + 1, TITLE_LIMIT)])
def test_a_title_is_kept_to_300_characters(org, length, kept):
    inv = _board(org, title="T" * length)

    assert len(_inv(org, inv)["title"]) == kept


def test_an_unknown_origin_opens_an_observation(org):
    inv = _board(org, origin="rumour")

    assert _inv(org, inv)["origin"] == "observation"


def test_a_board_opened_with_a_hypothesis_shows_it(org):
    inv = _board(org, origin="hypothesis", hypothesis="  The actor reuses the VPN account  ")

    header = org.lead.ok("get", f"/v1/investigations/{inv}")

    assert header["hypothesis"]["text"] == "The actor reuses the VPN account"
    assert [c["kind"] for c in _cards(org, inv)] == ["hypothesis"]


@pytest.mark.parametrize(
    ("note", "kind"),
    [("Seen on the proxy", "note"), ("2026-09-24 10:00 proxy deny\n2026-09-24 10:01 proxy deny", "excerpt")],
    ids=["one line", "several lines"],
)
def test_a_first_note_is_posted_as_a_note_or_an_excerpt(org, note, kind):
    inv = _board(org, first_note=note)

    assert [(c["kind"], c["body"]) for c in _cards(org, inv)] == [(kind, note)]


def test_the_creator_becomes_a_board_member(org):
    inv = _board(org)

    members = org.lead.ok("get", f"/v1/investigations/{inv}/members")

    assert [m["user_id"] for m in members] == [org.lead.me["user"]["id"]]


def test_a_board_started_from_a_bulletin_does_not_ask_the_coach(db, org):
    bulletin = org.intel_lead.ok("post", "/v1/intel/bulletins", json={"title": "Beacon", "workspace_ids": [org.ws_id]})
    org.intel_lead.ok("post", f"/v1/intel/bulletins/{bulletin['id']}/publish")

    started = org.lead.ok(
        "post", f"/v1/bulletins/{bulletin['id']}/start-investigation", json={"workspace_id": org.ws_id}
    )

    jobs = db.scalars(select(Job).where(Job.kind == "coach")).all()
    assert [j for j in jobs if j.payload["investigation_id"] == started["investigation"]["id"]] == []


# ---- editing it ---------------------------------------------------------------------------


def test_an_edit_trims_the_title_and_keeps_the_rest(org):
    inv = _board(org, summary="Seen on the proxy")

    header = org.lead.ok("patch", f"/v1/investigations/{inv}", json={"title": "  Beacon to C2  "})

    assert header["investigation"]["title"] == "Beacon to C2"
    assert header["investigation"]["summary"] == "Seen on the proxy"


@pytest.mark.parametrize("title", ["", "  "], ids=["empty", "blank"])
def test_a_title_cannot_be_emptied(org, title):
    inv = _board(org)

    r = org.lead.patch(f"/v1/investigations/{inv}", json={"title": title})

    assert r.status_code == 422 and r.json()["detail"] == "The title cannot be empty"
    assert _inv(org, inv)["title"] == "Beacon"


@pytest.mark.parametrize(("origin", "stored"), [("hypothesis", "hypothesis"), ("rumour", "observation")])
def test_the_origin_changes_only_to_a_known_one(org, origin, stored):
    inv = _board(org)

    assert (
        org.lead.ok("patch", f"/v1/investigations/{inv}", json={"origin": origin})["investigation"]["origin"] == stored
    )


@pytest.mark.parametrize("field", ["summary", "management_summary", "assessment"])
@pytest.mark.parametrize(("length", "kept"), [(TEXT_LIMIT, TEXT_LIMIT), (TEXT_LIMIT + 1, TEXT_LIMIT)])
def test_a_text_is_kept_to_20000_characters(org, field, length, kept):
    inv = _board(org)

    header = org.lead.ok("patch", f"/v1/investigations/{inv}", json={field: "x" * length})

    assert len(header["investigation"][field]) == kept


@pytest.mark.parametrize(("sent", "stored"), [("high", "high"), ("certain", None), (None, None)])
def test_the_confidence_is_one_of_the_levels_or_cleared(org, sent, stored):
    inv = _board(org)
    org.lead.ok("patch", f"/v1/investigations/{inv}", json={"assessment_confidence": "medium"})

    header = org.lead.ok("patch", f"/v1/investigations/{inv}", json={"assessment_confidence": sent})

    assert header["investigation"]["assessment_confidence"] == stored


@pytest.mark.parametrize(
    "change",
    [{"title": "Renamed"}, {"summary": "More"}, {"assessment": "Likely C2"}, {"assessment_confidence": None}],
    ids=["title", "summary", "assessment", "confidence"],
)
def test_a_closed_boards_title_and_texts_are_read_only(org, change):
    inv = _closed(org)

    r = org.lead.patch(f"/v1/investigations/{inv}", json=change)

    assert r.status_code == 409 and r.json()["detail"] == "The board is closed"


def test_a_closed_boards_origin_may_still_change(org):
    inv = _closed(org)

    assert (
        org.lead.ok("patch", f"/v1/investigations/{inv}", json={"origin": "hypothesis"})["investigation"]["origin"]
        == "hypothesis"
    )


def test_opening_a_draft_makes_it_an_open_board_and_is_audited(org):
    inv = org.draft_board()

    header = org.lead.ok("patch", f"/v1/investigations/{inv}", json={"status": "open"})

    assert header["investigation"]["raw_status"] == "open"
    assert org.admin.ok("get", "/v1/admin/audit?action=investigation.opened_from_draft")[0]["target_id"] == inv


@pytest.mark.parametrize("status", ["closed", "merged", "draft"])
def test_an_edit_changes_no_other_status(org, status):
    inv = _board(org)

    header = org.lead.ok("patch", f"/v1/investigations/{inv}", json={"status": status})

    assert header["investigation"]["raw_status"] == "open"


# ---- closing and reopening ----------------------------------------------------------------


def test_a_lead_closes_a_board_with_a_reason_on_its_stream(org):
    inv = _board(org)

    header = org.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": "hunt finished"})

    assert header["investigation"]["raw_status"] == "closed" and header["investigation"]["closed_at"]
    assert _cards(org, inv)[-1]["body"] == "Closed. hunt finished"


def test_a_board_closed_without_a_reason_says_only_closed(org):
    inv = _board(org)

    org.lead.ok("post", f"/v1/investigations/{inv}/close")

    assert _cards(org, inv)[-1]["body"] == "Closed."


def test_a_draft_can_be_closed(org):
    inv = org.draft_board()

    assert org.lead.ok("post", f"/v1/investigations/{inv}/close")["investigation"]["raw_status"] == "closed"


def test_a_draft_refuses_an_action_request_with_its_reason(org):
    inv = org.draft_board()

    r = org.lead.post(
        f"/v1/investigations/{inv}/action-requests", json={"action_key": "block_ip_firewall", "target": "203.0.113.9"}
    )

    assert r.status_code == 409 and r.json()["detail"] == "Action requests are raised from an open investigation"


def test_a_closed_board_cannot_be_closed_again(org):
    inv = _closed(org)

    r = org.lead.post(f"/v1/investigations/{inv}/close", json={})

    assert r.status_code == 409 and r.json()["detail"] == "Only an open board can be closed"


def test_a_lead_reopens_a_closed_board(org):
    inv = _closed(org)

    header = org.lead.ok("post", f"/v1/investigations/{inv}/reopen")

    assert header["investigation"]["raw_status"] == "open" and header["investigation"]["closed_at"] is None
    assert _cards(org, inv)[-1]["body"] == "Reopened."
    assert org.admin.ok("get", "/v1/admin/audit?action=investigation.reopened")[0]["target_id"] == inv


def test_an_open_board_cannot_be_reopened(org):
    inv = _board(org)

    r = org.lead.post(f"/v1/investigations/{inv}/reopen")

    assert r.status_code == 409 and r.json()["detail"] == "Only a closed board can be reopened"


def test_an_investigator_who_is_not_a_lead_may_not_close_a_board(org, alice):
    inv = _board(org)

    r = alice.post(f"/v1/investigations/{inv}/close", json={})

    assert r.status_code == 403 and r.json()["detail"] == "Only a lead can do this"
    assert _inv(org, inv)["raw_status"] == "open"


def test_an_investigator_who_is_not_a_lead_may_not_reopen_a_board(org, alice):
    inv = _closed(org)

    r = alice.post(f"/v1/investigations/{inv}/reopen")

    assert r.status_code == 403 and r.json()["detail"] == "Only a lead can do this"
    assert _inv(org, inv)["raw_status"] == "closed"


# ---- members ------------------------------------------------------------------------------


def _members(org: SmallOrg, inv: str) -> set[str]:
    return {m["name"] for m in org.lead.ok("get", f"/v1/investigations/{inv}/members")}


def test_a_lead_adds_someone_from_the_team_once(org, alice):
    inv = _board(org)
    alice_id = alice.me["user"]["id"]

    org.lead.ok("post", f"/v1/investigations/{inv}/members", json={"user_id": alice_id})
    org.lead.ok("post", f"/v1/investigations/{inv}/members", json={"user_id": alice_id})

    assert org.lead.ok("get", f"/v1/investigations/{inv}/members").count({"user_id": alice_id, "name": "Alice"}) == 1


def test_someone_outside_the_team_cannot_be_added(org):
    inv = _board(org)
    outsider = org.intel_lead.me["user"]["id"]

    r = org.lead.post(f"/v1/investigations/{inv}/members", json={"user_id": outsider})

    assert r.status_code == 422 and r.json()["detail"] == "That person is not in this workspace"
    assert "Other Intel" not in _members(org, inv)


def test_a_lead_takes_someone_off_the_board(org, alice):
    inv = _board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/members", json={"user_id": alice.me["user"]["id"]})

    org.lead.ok("delete", f"/v1/investigations/{inv}/members/{alice.me['user']['id']}")

    assert "Alice" not in _members(org, inv)


def test_taking_off_someone_who_is_not_on_the_board_changes_nothing(org, alice):
    inv = _board(org)
    before = _members(org, inv)

    r = org.lead.delete(f"/v1/investigations/{inv}/members/{alice.me['user']['id']}")

    assert r.status_code == 200 and _members(org, inv) == before


@pytest.mark.parametrize(("method", "path"), [("post", "/members"), ("delete", "/members/{me}")])
def test_an_investigator_who_is_not_a_lead_may_not_change_the_members(org, alice, method, path):
    inv = _board(org)
    me = alice.me["user"]["id"]

    r = alice.request(method.upper(), f"/v1/investigations/{inv}" + path.format(me=me), json={"user_id": me})

    assert r.status_code == 403 and r.json()["detail"] == "Only a lead can do this"


def test_a_closed_board_still_takes_members(org, alice):
    inv = _closed(org)

    org.lead.ok("post", f"/v1/investigations/{inv}/members", json={"user_id": alice.me["user"]["id"]})

    assert "Alice" in _members(org, inv)


# ---- numbering ------------------------------------------------------------------------------


@pytest.mark.regression
def test_two_boards_opened_at_the_same_instant_get_their_own_numbers(org, alice, monkeypatch):
    """Regression (found while fixing SPEC A.1 #1): two boards opened in one workspace at the same
    instant took the same number, and the second failed with a 500 on the unique number."""
    rival = RivalFirst(
        board_service.create_investigation,
        lambda: alice.post(f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Rival"}),
    )
    monkeypatch.setattr(board_service, "create_investigation", rival)

    mine = _open(org, title="Mine")

    theirs = rival.rival_response
    assert (mine.status_code, theirs.status_code) == (201, 201)
    assert (theirs.json()["investigation"]["number"], mine.json()["investigation"]["number"]) == (1, 2)
    listed = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations")
    assert sorted((i["number"], i["title"]) for i in listed) == [(1, "Rival"), (2, "Mine")]


def test_numbers_count_up_per_workspace(org):
    second = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": second}])

    mine = [_open(org, title=t).json()["investigation"]["number"] for t in ("One", "Two")]
    theirs = lead2.ok("post", f"/v1/workspaces/{second}/investigations", json={"title": "Elsewhere"})

    assert (mine, theirs["investigation"]["number"]) == ([1, 2], 1)
