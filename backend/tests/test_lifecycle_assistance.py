"""The Ask-Gold (assistance) request's lifecycle (SPEC 2.10) as a model-based test: a Hypothesis
state machine asks Gold one question at a time from a fresh board, and Gold replies (and maybe
resolves), Gold or the team resolve it, and the board is closed and reopened along the way, with
the same actions by the wrong role or from the wrong state. After every step the request, its
replies on the board, Gold's queue and Gold's access to the board must agree with the model.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Final

import pytest
from hypothesis import strategies as st
from hypothesis.stateful import initialize, invariant, precondition, rule

from lifecycle import CONFLICT, DEEP, DEEP_TIMEOUT_S, FAST, OnABoard, demo_world, run

GOLD: Final = ("gus", "nora")  # both hold the Gold role; Nora's executor group is netops
WAITING: Final = frozenset({"open", "answered"})


@dataclass
class AssistanceModel:
    """What the request should be."""

    id: str = ""
    status: str = "open"
    replies: int = 0  # Gold's cards on the board


class AssistanceMachine(OnABoard):
    """One question to Gold on its own board."""

    def __init__(self) -> None:
        super().__init__()
        self.m = AssistanceModel()

    @initialize()
    def ask_gold(self) -> None:
        ws = self.world.things["ws"]
        inv = self.as_("alice").ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "pfSense states"})
        self.board.id = inv["investigation"]["id"]
        body = {"platform": "pfSense", "question": "How do we dump the state table?"}
        r = self.call("alice", "post", f"/v1/investigations/{self.board.id}/assistance-requests", json=body)
        self.expect(r, 201, audit=["assistance.opened"], outbox=["assistance_request.opened"])
        self.m.id = r.json()["id"]

    @rule(action=st.sampled_from(["reply", "close the board", "reopen the board"]))
    def anything(self, action: str) -> None:
        """Any action, whatever state the request and its board are in."""
        calls: dict[str, Callable[[], None]] = {
            "reply": lambda: self.gold_replies("gus", False, "pfctl -ss"),
            "close the board": self.lead_closes_the_board,
            "reopen the board": self.lead_reopens_the_board,
        }
        calls[action]()

    # ---- Gold and the team -------------------------------------------------------------------

    @precondition(lambda self: self.m.status in WAITING)
    @rule(who=st.sampled_from(GOLD), resolve=st.booleans(), body=st.sampled_from(["", "pfctl -ss"]))
    def gold_replies(self, who: str, resolve: bool, body: str) -> None:
        url = f"/v1/gold/assistance/{self.m.id}/reply"
        r = self.call(who, "post", url, json={"body": body, "resolve": resolve})
        if not body:
            self.expect(r, 422)
        elif self.m.status == "resolved" or self.board.status == "closed":
            self.expect(r, CONFLICT)  # "Resolved", or "The board is closed" (SPEC 2.1)
        else:
            self.expect(r, 200)  # Gold replies are not audited (SPEC 4.21)
            self.m.status = "resolved" if resolve else "answered"
            self.m.replies += 1

    @rule(who=st.sampled_from(["gus", "nora", "alice", "lee"]))
    def resolve(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/gold/assistance/{self.m.id}/resolve")
        self.expect(r, 200)  # from any state, even on a closed board; not audited
        self.m.status = "resolved"

    @rule(who=st.sampled_from(["ivy", "mara", "alice"]))
    def someone_else_replies(self, who: str) -> None:
        url = f"/v1/gold/assistance/{self.m.id}/reply"
        self.expect_refused(self.call(who, "post", url, json={"body": "Try this."}))

    @rule(who=st.sampled_from(["ivy", "mara", "bob"]))
    def someone_else_resolves(self, who: str) -> None:
        self.expect_refused(self.call(who, "post", f"/v1/gold/assistance/{self.m.id}/resolve"))

    # ---- invariants --------------------------------------------------------------------------

    @invariant()
    def the_request_is_as_modelled(self) -> None:
        asked = self.read("alice", f"/v1/investigations/{self.board.id}/assistance-requests")
        assert [a["status"] for a in asked] == [self.m.status]
        cards = self.read("alice", f"/v1/investigations/{self.board.id}/cards")
        assert sum(c["kind"] == "gold" for c in cards) == self.m.replies
        self.board_is_as_modelled()

    @invariant()
    def gold_queues_it_and_reads_the_board_while_it_waits(self) -> None:
        queued = {a["id"] for a in self.read("gus", "/v1/gold/assistance")}
        assert (self.m.id in queued) == (self.m.status in WAITING)
        r = self.as_("gus").get(f"/v1/investigations/{self.board.id}")
        assert r.status_code == (200 if self.m.status in WAITING else 404)


@pytest.fixture
def world(request):
    world, demo = demo_world(request)
    world.things["ws"] = demo["ws"]["blue-1"].id
    return world


def test_an_assistance_request_follows_its_state_machine(world):
    run(AssistanceMachine, world, FAST)


@pytest.mark.slow
@pytest.mark.timeout(DEEP_TIMEOUT_S)
def test_an_assistance_request_follows_its_state_machine_deeply(world):
    run(AssistanceMachine, world, DEEP)
