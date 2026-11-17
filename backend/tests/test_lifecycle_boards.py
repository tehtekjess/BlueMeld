"""The investigation's (board's) lifecycle (SPEC 2.1) as a model-based test: a Hypothesis state
machine opens two boards of one team (one of them, sometimes, a draft from intake) and opens,
closes, reopens and merges them, while the team works on them: posts a card, edits the title,
reports a TTP, raises an action request, asks Gold. After every step the boards and the counts
that list them must agree with the model: a closed or merged board refuses its content, and
accepts the work that organizes it.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Final

import pytest
from hypothesis import strategies as st
from hypothesis.stateful import initialize, invariant, rule

from lifecycle import CONFLICT, DEEP, DEEP_TIMEOUT_S, FAST, LifecycleMachine, demo_world, run

BOARDS: Final = (0, 1)
WORKING: Final = frozenset({"draft", "open"})
TEAM: Final = ("alice", "lee")


@dataclass
class BoardsModel:
    """What the two boards should be."""

    ids: list[str] = field(default_factory=list)
    status: list[str] = field(default_factory=list)
    merged_into: list[int | None] = field(default_factory=lambda: [None, None])
    requests: list[int] = field(default_factory=lambda: [0, 0])  # open action requests on each
    baseline: int = 0  # the Overview's other open boards


class BoardMachine(LifecycleMachine):
    """Two boards of the blue-1 team; board 0 may start as a draft from intake."""

    def __init__(self) -> None:
        super().__init__()
        self.m = BoardsModel()

    @initialize(draft=st.booleans())
    def open_two_boards(self, draft: bool) -> None:
        ws = self.world.things["ws"]
        self.m.baseline = self.read("ian", "/v1/intel/overview")["open_investigations"]
        alice = self.as_("alice")
        if draft:
            first = alice.ok("post", f"/v1/workspaces/{ws}/intake", json={"payload": {"alert": "Beacon"}})["id"]
        else:
            first = alice.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "Beacon"})["investigation"]
            first = first["id"]
        second = alice.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "Beacon, again"})
        self.m.ids = [first, second["investigation"]["id"]]
        self.m.status = ["draft" if draft else "open", "open"]

    def _content(self, board: int, done: int = 201) -> int:
        """What a change to the board's content gets: refused once it is closed or merged."""
        return done if self.m.status[board] in WORKING else CONFLICT

    # ---- the board's own transitions ---------------------------------------------------------

    @rule(who=st.sampled_from(TEAM), board=st.sampled_from(BOARDS))
    def team_opens_the_draft(self, who: str, board: int) -> None:
        r = self.call(who, "patch", f"/v1/investigations/{self.m.ids[board]}", json={"status": "open"})
        if self.m.status[board] == "draft":
            self.expect(r, 200, audit=["investigation.opened_from_draft"])
            self.m.status[board] = "open"
        else:
            self.expect(r, 200)  # any other status is left as it is

    @rule(board=st.sampled_from(BOARDS), reason=st.sampled_from(["", "Contained and reported."]))
    def lead_closes(self, board: int, reason: str) -> None:
        r = self.call("lee", "post", f"/v1/investigations/{self.m.ids[board]}/close", json={"reason": reason})
        if self.m.status[board] in WORKING:
            self.expect(r, 200, audit=["investigation.closed"], outbox=["investigation.closed"])
            self.m.status[board] = "closed"
        else:
            self.expect(r, CONFLICT)

    @rule(board=st.sampled_from(BOARDS))
    def lead_reopens(self, board: int) -> None:
        r = self.call("lee", "post", f"/v1/investigations/{self.m.ids[board]}/reopen")
        if self.m.status[board] == "closed":
            self.expect(r, 200, audit=["investigation.reopened"], outbox=["investigation.reopened"])
            self.m.status[board] = "open"
        else:
            self.expect(r, CONFLICT)

    @rule(board=st.sampled_from(BOARDS), action=st.sampled_from(["close", "reopen"]))
    def investigator_cannot_close_or_reopen(self, board: int, action: str) -> None:
        self.expect_refused(self.call("alice", "post", f"/v1/investigations/{self.m.ids[board]}/{action}"))

    @rule(who=st.sampled_from(["lee", "ivy"]), board=st.sampled_from(BOARDS))
    def merge(self, who: str, board: int) -> None:
        other = 1 - board
        body = {"into_id": self.m.ids[other], "note": "Same beacon."}
        r = self.call(who, "post", f"/v1/investigations/{self.m.ids[board]}/merge", json=body)
        if self.m.status[board] == "merged":
            self.expect(r, CONFLICT)
        elif self.m.merged_into[other] == board:
            self.expect(r, 422)  # the board to keep was merged into this one
        else:  # a closed board to keep still takes the duplicate (SPEC 2.1; KD-57)
            self.expect(r, 200, audit=["investigation.merged", "link.created"], outbox=["investigation.merged"])
            self.m.status[board], self.m.merged_into[board] = "merged", other
            self.m.requests[other] += self.m.requests[board]  # everything on the board moves
            self.m.requests[board] = 0

    # ---- the team's work on a board ----------------------------------------------------------

    @rule(who=st.sampled_from(TEAM), board=st.sampled_from(BOARDS))
    def team_posts_a_card(self, who: str, board: int) -> None:
        r = self.call(who, "post", f"/v1/investigations/{self.m.ids[board]}/cards", json={"body": "Checked it."})
        self.expect(r, self._content(board))  # cards are not audited

    @rule(board=st.sampled_from(BOARDS), title=st.sampled_from(["Beacon to C2", "منارة إلى الخادم"]))
    def team_edits_the_title(self, board: int, title: str) -> None:
        r = self.call("alice", "patch", f"/v1/investigations/{self.m.ids[board]}", json={"title": title})
        self.expect(r, self._content(board, done=200))

    @rule(board=st.sampled_from(BOARDS))
    def team_reports_a_ttp(self, board: int) -> None:
        url = f"/v1/investigations/{self.m.ids[board]}/ttp-reports"
        r = self.call("alice", "post", url, json={"attack_id": "T1071"})
        if self.m.status[board] in WORKING:
            self.expect(r, 201, audit=["ttp_report.created"], outbox=["ttp_report.created"])
        else:
            self.expect(r, CONFLICT)

    @rule(board=st.sampled_from(BOARDS))
    def team_raises_an_action_request(self, board: int) -> None:
        body = {"action_key": "block_ip_firewall", "target": "203.0.113.9"}
        r = self.call("alice", "post", f"/v1/investigations/{self.m.ids[board]}/action-requests", json=body)
        if self.m.status[board] == "open":
            self.expect(r, 201, audit=["action_request.raised"], outbox=["action_request.raised"])
            self.m.requests[board] += 1
        else:
            self.expect(r, CONFLICT)  # a draft accepts everything but action requests

    @rule(board=st.sampled_from(BOARDS))
    def team_asks_gold(self, board: int) -> None:
        body = {"platform": "pfSense", "question": "How do we pull the state table?"}
        r = self.call("alice", "post", f"/v1/investigations/{self.m.ids[board]}/assistance-requests", json=body)
        if self.m.status[board] in WORKING:
            self.expect(r, 201, audit=["assistance.opened"], outbox=["assistance_request.opened"])
        else:
            self.expect(r, CONFLICT)

    # ---- invariants --------------------------------------------------------------------------

    @invariant()
    def the_boards_are_as_modelled(self) -> None:
        for board, inv_id in enumerate(self.m.ids):
            inv = self.read("lee", f"/v1/investigations/{inv_id}")["investigation"]
            assert inv["raw_status"] == self.m.status[board]

    @invariant()
    def the_intel_lists_count_them(self) -> None:
        working = sum(s in WORKING for s in self.m.status)
        assert self.read("ian", "/v1/intel/overview")["open_investigations"] == self.m.baseline + working
        listed = {i["id"]: i for i in self.read("ivy", "/v1/intel/investigations")}
        assert [listed[i]["raw_status"] for i in self.m.ids] == self.m.status
        assert [listed[i]["pending_action_requests"] for i in self.m.ids] == self.m.requests


@pytest.mark.regression
def test_a_duplicate_is_consolidated_into_a_closed_board(demo, client_for):
    """Regression for KD-57: a closed board refused the merge's system card, and with it the whole
    consolidation, though SPEC 2.1 says closing doesn't block consolidation."""
    alice, lee = client_for("alice"), client_for("lee")
    ws = demo["ws"]["blue-1"].id
    duplicate = alice.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "Beacon, again"})
    original = alice.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "Beacon"})
    lee.ok("post", f"/v1/investigations/{original['investigation']['id']}/close", json={"reason": "Contained."})

    r = lee.post(
        f"/v1/investigations/{duplicate['investigation']['id']}/merge",
        json={"into_id": original["investigation"]["id"]},
    )

    assert r.status_code == 200


@pytest.fixture
def world(request):
    world, demo = demo_world(request)
    world.things["ws"] = demo["ws"]["blue-1"].id
    return world


def test_a_board_follows_its_state_machine(world):
    run(BoardMachine, world, FAST)


@pytest.mark.slow
@pytest.mark.timeout(DEEP_TIMEOUT_S)
def test_a_board_follows_its_state_machine_deeply(world):
    run(BoardMachine, world, DEEP)
