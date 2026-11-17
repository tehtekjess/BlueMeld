"""IOC decisions on a value (SPEC 2.5 and 3.2): what a team member's flag, unflag, "yes" and
"unassessed" do in each IOC mode, the audit and note of each decision, untagging, and `common`."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg

ADDRESS = "198.51.100.71"
NOTE_LIMIT = 2000


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def review_cell(org: SmallOrg) -> SmallOrg:
    """The organization, with team flags counting as IOCs at once."""
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"ioc_mode": "review_cell"}})
    return org


def _address(org: SmallOrg) -> Any:
    """A board's tagged external address (its observable on the board)."""
    board = new_board(org.lead, org.ws_id, ip=ADDRESS)
    return next(o for o in org.lead.ok("get", f"/v1/investigations/{board['id']}/observables") if o["value"] == ADDRESS)


def _decide(c: UserClient, obs_id: str, action: str, **body: Any) -> Any:
    return c.post(f"/v1/observables/{obs_id}/ioc", json={"action": action, **body})


def _audited(org: SmallOrg, action: str, target_id: str) -> list[Any]:
    return list(org.admin.ok("get", "/v1/admin/audit", params={"action": action, "target_id": target_id}))


def test_in_review_cell_mode_a_team_yes_is_a_flag(review_cell):
    obs = _address(review_cell)

    out = _decide(review_cell.lead, obs["id"], "yes").json()

    assert (out["ioc"], out["ioc_by_role"]) == ("yes", "team")


def test_a_team_unassessed_is_an_unflag(org):
    obs = _address(org)
    _decide(org.lead, obs["id"], "flag")

    out = _decide(org.lead, obs["id"], "unassessed").json()

    assert out["ioc"] == "unassessed"


def test_in_fusion_mode_a_team_yes_is_refused_with_the_cells_label(org):
    obs = _address(org)

    r = _decide(org.lead, obs["id"], "yes")

    assert (r.status_code, r.json()["detail"]) == (403, "Only the Intel cell confirms or rejects IOCs")


def test_in_review_cell_mode_a_team_flag_after_intels_no_is_refused(review_cell):
    obs = _address(review_cell)
    _decide(review_cell.intel_lead, obs["id"], "no")

    r = _decide(review_cell.lead, obs["id"], "flag")

    assert (r.status_code, r.json()["detail"]) == (403, "The Intel cell set this IOC decision; ask them to change it")


def test_flagging_a_team_yes_again_changes_nothing(review_cell):
    obs = _address(review_cell)
    _decide(review_cell.lead, obs["id"], "flag")

    again = _decide(review_cell.lead, obs["id"], "flag").json()

    assert again["ioc"] == "yes" and len(_audited(review_cell, "observable.ioc", obs["id"])) == 1


def test_an_ioc_decision_is_audited_and_keeps_2000_characters_of_note(org):
    obs = _address(org)

    out = _decide(org.intel_lead, obs["id"], "yes", note="n" * (NOTE_LIMIT + 1)).json()

    assert (len(out["ioc_note"]), out["ioc_by_role"]) == (NOTE_LIMIT, "intel")
    assert [e["detail"] for e in _audited(org, "observable.ioc", obs["id"])] == [{"decision": "yes", "state": "yes"}]


def test_marking_common_is_audited(org):
    obs = _address(org)

    org.lead.ok("patch", f"/v1/observables/{obs['id']}", json={"common": True})

    assert [e["detail"] for e in _audited(org, "observable.common", obs["id"])] == [{"value": True}]


def _chip_values(org: SmallOrg, inv: str, card_id: str) -> set[str]:
    card = next(c for c in org.lead.ok("get", f"/v1/investigations/{inv}/cards") if c["id"] == card_id)
    return {chip["value"] for chip in card["chips"]}


def test_untagging_drops_the_manual_chips(org):
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})
    inv = board["investigation"]["id"]
    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "seen bad-thing here"})
    tag = org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/observables",
        json={"type": "file", "value": "bad-thing", "card_id": card["id"], "start": 5, "end": 14},
    )
    assert "bad-thing" in _chip_values(org, inv, card["id"])

    org.lead.ok("delete", f"/v1/investigations/{inv}/observables/{tag['id']}")

    assert "bad-thing" not in _chip_values(org, inv, card["id"])
