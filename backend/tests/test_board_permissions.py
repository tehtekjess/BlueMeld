"""The `permissions` a board reports to its caller (SPEC Part 9, "Permission terms"): each flag for
each kind of viewer in each of the board's states. The board page shows or hides every control by
these flags, so a wrong flag shows a control the server then refuses, or hides one it would allow."""

from __future__ import annotations

from collections.abc import Callable

import pytest

from conftest import UserClient
from small_org import SmallOrg

FLAGS = {
    "team",
    "lead",
    "intel",
    "intel_lead",
    "gold",
    "can_link",
    "can_post",
    "can_edit",
    "can_report_ttp",
    "can_reopen",
    "can_close",
    "can_merge",
    "can_raise_action",
    "can_tombstone",
    "can_mark_management_visible",
    "can_legal_hold",
}
# The team and the Intel cell link a board to another, open or closed.
TEAM = {"team", "can_link"}
INTEL = {"intel", "can_link"}
WRITER = TEAM | {"can_post", "can_edit", "can_report_ttp"}
LEAD = TEAM | {"lead", "can_tombstone"}


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _viewers(org: SmallOrg) -> dict[str, Callable[[], UserClient]]:
    """Who looks at the board: a member and the lead of its team, an analyst and the Intel lead."""
    return {
        "investigator": lambda: org.person("alice@other.test", [{"role": "investigator", "workspace_id": org.ws_id}]),
        "lead": lambda: org.lead,
        "intel": lambda: org.person("ivy@other.test", [{"role": "intel"}]),
        "intel_lead": lambda: org.intel_lead,
    }


def _board(org: SmallOrg, title: str) -> str:
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})
    return str(board["investigation"]["id"])


def _in_status(org: SmallOrg, status: str) -> str:
    """A board of the team in `status`."""
    if status == "draft":
        return org.draft_board()
    inv = _board(org, "Beacon")
    if status == "closed":
        org.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": "hunt finished"})
    if status == "merged":
        org.lead.ok("post", f"/v1/investigations/{inv}/merge", json={"into_id": _board(org, "Survivor")})
    return inv


@pytest.mark.parametrize(
    ("viewer", "status", "allowed"),
    [
        ("investigator", "draft", WRITER),
        ("investigator", "open", WRITER | {"can_raise_action"}),
        ("investigator", "closed", TEAM),
        ("investigator", "merged", TEAM),
        ("lead", "draft", LEAD | WRITER | {"can_close", "can_merge", "can_legal_hold"}),
        ("lead", "open", LEAD | WRITER | {"can_close", "can_merge", "can_raise_action", "can_legal_hold"}),
        ("lead", "closed", LEAD | {"can_reopen", "can_merge", "can_legal_hold"}),
        ("lead", "merged", LEAD),
        ("intel", "draft", INTEL | {"can_post", "can_merge"}),
        ("intel", "open", INTEL | {"can_post", "can_merge"}),
        ("intel", "closed", INTEL | {"can_merge"}),
        ("intel", "merged", INTEL),
        ("intel_lead", "draft", INTEL | {"intel_lead", "can_post", "can_merge", "can_mark_management_visible"}),
        ("intel_lead", "open", INTEL | {"intel_lead", "can_post", "can_merge", "can_mark_management_visible"}),
        ("intel_lead", "closed", INTEL | {"intel_lead", "can_merge", "can_mark_management_visible"}),
        ("intel_lead", "merged", INTEL | {"intel_lead", "can_mark_management_visible"}),
    ],
)
def test_board_permissions_follow_role_and_status(org, viewer, status, allowed):
    inv = _in_status(org, status)
    who = _viewers(org)[viewer]()

    permissions = who.ok("get", f"/v1/investigations/{inv}")["permissions"]

    assert set(permissions) == FLAGS
    assert {flag for flag, on in permissions.items() if on} == allowed


@pytest.mark.parametrize("status", ["draft", "open", "closed", "merged"])
def test_another_teams_lead_cannot_see_the_board(org, status):
    inv = _in_status(org, status)
    outsider = org.person("lead2@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    r = outsider.get(f"/v1/investigations/{inv}")

    assert r.status_code == 404
