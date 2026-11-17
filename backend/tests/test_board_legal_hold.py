"""A board's own legal hold (SPEC 3.6, 2.1): a lead of the team or an admin places and lifts it,
audited; while it is on, the board's evidence can't be tombstoned (retention keeping it is in
`test_worker_housekeeping.py`), and a merge carries it to the board that survives."""

from __future__ import annotations

from typing import Any

import pytest

from bluemeld.boards.holds import MERGED_BOARD_HELD

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg

HOLD_REFUSES_TOMBSTONE = "Legal hold is in effect; evidence cannot be tombstoned"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _hold(c: UserClient, inv_id: str, on: bool = True) -> Any:
    return c.request("PUT", f"/v1/investigations/{inv_id}/legal-hold", json={"legal_hold": on})


def _audited(org: SmallOrg, inv_id: str) -> list[Any]:
    rows = org.admin.ok("get", "/v1/admin/audit", params={"action": "investigation.legal_hold", "target_id": inv_id})
    return [r["detail"]["value"] for r in reversed(rows)]


def test_a_lead_places_a_board_on_legal_hold_and_it_is_audited(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]

    out = _hold(org.lead, inv).json()

    header = org.lead.ok("get", f"/v1/investigations/{inv}")
    assert (out["legal_hold"], out["legal_hold_by_name"]) == (True, "Other Investigator")
    assert header["investigation"]["legal_hold"] is True
    assert header["legal_hold_placed"] == {"by_name": "Other Investigator", "at": out["legal_hold_at"]}
    assert _audited(org, inv) == [True]


def test_a_lead_lifts_the_hold(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    _hold(org.lead, inv)

    out = _hold(org.lead, inv, on=False).json()

    assert (out["legal_hold"], out["legal_hold_by_name"], out["legal_hold_at"]) == (False, None, None)
    assert org.lead.ok("get", f"/v1/investigations/{inv}")["legal_hold_placed"] is None
    assert _audited(org, inv) == [True, False]


def test_an_admin_outside_the_team_places_and_lifts_the_hold(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]

    placed = _hold(org.admin, inv)
    lifted = _hold(org.admin, inv, on=False)

    assert (placed.status_code, placed.json()["legal_hold"]) == (200, True)
    assert (lifted.status_code, lifted.json()["legal_hold"]) == (200, False)
    assert org.admin.get(f"/v1/investigations/{inv}").status_code == 404  # the admin still reads no board


def test_placing_a_hold_twice_changes_nothing_the_second_time(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    first = _hold(org.lead, inv).json()

    second = _hold(org.admin, inv).json()

    assert second == first
    assert _audited(org, inv) == [True]


def test_a_closed_board_is_put_on_hold(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    org.lead.ok("post", f"/v1/investigations/{inv}/close")

    assert _hold(org.lead, inv).json()["legal_hold"] is True


@pytest.mark.parametrize(
    ("who", "status", "detail"),
    [
        ("investigator", 403, "Only a lead can do this"),
        ("intel_lead", 403, "Only a lead can do this"),
        ("other_lead", 404, "The investigation was not found"),
    ],
)
def test_only_a_lead_or_an_admin_holds_a_board(org, who, status, detail):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    callers = {
        "investigator": lambda: org.person("ann@other.test", [{"role": "investigator", "workspace_id": org.ws_id}]),
        "intel_lead": lambda: org.intel_lead,
        "other_lead": lambda: org.person("lee2@other.test", [{"role": "lead", "workspace_id": org.workspace("Red")}]),
    }

    r = _hold(callers[who](), inv)

    assert (r.status_code, r.json()["detail"]) == (status, detail)
    assert org.lead.ok("get", f"/v1/investigations/{inv}")["investigation"]["legal_hold"] is False


def test_the_board_page_offers_the_hold_to_a_lead_only(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    ann = org.person("ann@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])

    lead_may = org.lead.ok("get", f"/v1/investigations/{inv}")["permissions"]["can_legal_hold"]
    ann_may = ann.ok("get", f"/v1/investigations/{inv}")["permissions"]["can_legal_hold"]

    assert (lead_may, ann_may) == (True, False)


def test_a_held_boards_evidence_is_not_tombstoned_until_the_hold_is_lifted(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    _hold(org.lead, board["id"])

    refused = org.lead.post(f"/v1/evidence/{board['evidence']['id']}/tombstone", json={"reason": "wrong host"})
    _hold(org.lead, board["id"], on=False)
    done = org.lead.post(f"/v1/evidence/{board['evidence']['id']}/tombstone", json={"reason": "wrong host"})

    assert (refused.status_code, refused.json()["detail"]) == (409, HOLD_REFUSES_TOMBSTONE)
    assert done.status_code == 200


def test_a_merge_carries_the_hold_to_the_board_that_survives(org):
    dup = new_board(org.lead, org.ws_id, title="First sighting", complete=False)
    survivor = new_board(org.lead, org.ws_id, title="Second sighting", complete=False)["id"]
    _hold(org.lead, dup["id"])

    org.lead.ok("post", f"/v1/investigations/{dup['id']}/merge", json={"into_id": survivor})

    header = org.lead.ok("get", f"/v1/investigations/{survivor}")
    assert header["investigation"]["legal_hold"] is True
    assert header["legal_hold_placed"]["by_name"] == "Other Investigator"
    r = org.lead.post(f"/v1/evidence/{dup['evidence']['id']}/tombstone", json={"reason": "wrong host"})
    assert (r.status_code, r.json()["detail"]) == (409, HOLD_REFUSES_TOMBSTONE)


def test_a_merged_board_is_not_put_on_hold(org):
    dup = new_board(org.lead, org.ws_id, title="First sighting", complete=False)["id"]
    survivor = new_board(org.lead, org.ws_id, title="Second sighting", complete=False)["id"]
    org.lead.ok("post", f"/v1/investigations/{dup}/merge", json={"into_id": survivor})

    r = _hold(org.lead, dup)

    assert (r.status_code, r.json()["detail"]) == (409, MERGED_BOARD_HELD)
