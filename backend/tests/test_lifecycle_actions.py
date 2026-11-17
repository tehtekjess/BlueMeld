"""The action request's lifecycle (SPEC 2.9) as a model-based test: a Hypothesis state machine
raises one request at a time from a fresh board and takes it through the Intel cell (endorse,
return, decline), the team (resubmit), Management (approve, deny) and the executor group
(executed, failed), with the board closed and reopened along the way, and the same actions by the
wrong role or from the wrong state. After every step the request, its history, the queues that
list it, the Overview's counts, and Gold's access to the board must agree with the model.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

import pytest
from hypothesis import strategies as st
from hypothesis.stateful import initialize, invariant, precondition, rule

from conftest import UserClient
from helpers import new_board
from lifecycle import CONFLICT, DEEP, DEEP_TIMEOUT_S, FAST, OnABoard, demo_world, plus_one, run

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2

TEAM: Final = ("alice", "lee")
INTEL: Final = ("ivy", "ian")
OPEN_STATUSES: Final = frozenset({"raised", "endorsed", "approved"})
# What an executor group sees of the requests routed to it (SPEC 1.2).
TASK_STATUSES: Final = frozenset({"approved", "executed", "failed"})
# What `anything` may try, whatever the state.
ANY_ACTION: Final = ("resubmit", "endorse", "return", "decline", "approve", "deny", "executed", "failed")


@dataclass
class RequestModel:
    """What the request should be, and the counts it started from."""

    id: str = ""
    status: str = "raised"
    steps: int = 1  # history entries
    urgent: bool = False
    baseline: dict[str, int] = field(default_factory=dict)  # every other open request, by status
    urgent_baseline: int = 0


class ActionRequestMachine(OnABoard):
    """One action request (block an IP, routed to the `gold` executor group) on its own board."""

    def __init__(self) -> None:
        super().__init__()
        self.m = RequestModel()

    @initialize(urgent=st.booleans())
    def raise_a_request(self, urgent: bool) -> None:
        board = new_board(self.as_("alice"), self.world.things["ws"], complete=False)
        self.board.id = board["id"]
        overview = self.read("ian", "/v1/intel/overview")
        self.m.baseline, self.m.urgent_baseline = overview["action_requests"], overview["urgent_actions"]
        body = {
            "action_key": "block_ip_firewall",
            "target": "203.0.113.7",
            "justification": "Beacons every minute.",
            "evidence_ids": [board["evidence"]["id"]],
            "urgency": "urgent" if urgent else "routine",
        }
        r = self.call("alice", "post", f"/v1/investigations/{self.board.id}/action-requests", json=body)
        self.expect(r, 201, audit=["action_request.raised"], outbox=["action_request.raised"])
        self.m.id, self.m.urgent = r.json()["id"], urgent

    def _decided(self, r: Response, status: str, *, audit: list[str], outbox: list[str] | None = None) -> None:
        """A decision the request's state allows: it moves to `status`, whether its board is open
        or closed (a request raised before the board closed carries on, SPEC 2.9)."""
        self.expect(r, 200, audit=audit, outbox=outbox or [])
        self.m.status = status
        self.m.steps += 1

    # ---- the usual path, and anything at all -------------------------------------------------

    @precondition(lambda self: self.m.status in OPEN_STATUSES | {"returned"})
    @rule()
    def advance(self) -> None:
        """The next step on the usual path, so that a short walk reaches the later states too."""
        steps: dict[str, Callable[[], None]] = {
            "raised": lambda: self.intel_endorses("ivy"),
            "returned": lambda: self.team_resubmits("alice"),
            "endorsed": lambda: self.management_approves(False),
            "approved": self.executor_marks_it_executed,
        }
        if self.m.status == "returned" and self.board.status == "closed":
            self.lead_reopens_the_board()  # only the team's resubmission waits for an open board
        else:
            steps[self.m.status]()

    @rule(action=st.sampled_from(ANY_ACTION))
    def anything(self, action: str) -> None:
        """Any action, whatever state the request is in: each rule's model expects its refusal."""
        calls: dict[str, Callable[[], None]] = {
            "resubmit": lambda: self.team_resubmits("lee"),
            "endorse": lambda: self.intel_endorses("ian"),
            "return": lambda: self.intel_returns("ivy", "Attach the proxy log."),
            "decline": lambda: self.intel_declines("ivy"),
            "approve": lambda: self.management_approves(True),
            "deny": self.management_denies,
            "executed": self.executor_marks_it_executed,
            "failed": lambda: self.executor_marks_it_failed("The firewall refused the rule."),
        }
        calls[action]()

    # ---- the team ----------------------------------------------------------------------------

    @precondition(lambda self: self.m.status == "returned")
    @rule(who=st.sampled_from(TEAM))
    def team_resubmits(self, who: str) -> None:
        body = {"justification": "Here is the proxy log.", "note": "Added evidence"}
        r = self.call(who, "patch", f"/v1/action-requests/{self.m.id}", json=body)
        if self.m.status == "returned" and self.board.status == "open":
            self._decided(r, "raised", audit=[], outbox=["action_request.raised"])  # not audited (SPEC 2.9)
        else:
            self.expect(r, CONFLICT)  # the team's work on a closed board is read-only (SPEC 2.1)

    # ---- the Intel cell ----------------------------------------------------------------------

    @precondition(lambda self: self.m.status == "raised")
    @rule(who=st.sampled_from(INTEL))
    def intel_endorses(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/action-requests/{self.m.id}/endorse", json={"note": "Solid."})
        if self.m.status == "raised":
            self._decided(r, "endorsed", audit=["action_request.endorsed"], outbox=["action_request.endorsed"])
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.m.status == "raised")
    @rule(who=st.sampled_from(INTEL), note=st.sampled_from(["", "Attach the proxy log."]))
    def intel_returns(self, who: str, note: str) -> None:
        r = self.call(who, "post", f"/v1/action-requests/{self.m.id}/return", json={"note": note})
        if self.m.status != "raised":
            self.expect(r, CONFLICT)
        elif not note:
            self.expect(r, 422)
        else:
            self._decided(r, "returned", audit=["action_request.returned"], outbox=["action_request.returned"])

    @precondition(lambda self: self.m.status in {"raised", "returned"})
    @rule(who=st.sampled_from(INTEL))
    def intel_declines(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/action-requests/{self.m.id}/decline", json={"note": "Not needed."})
        if self.m.status in {"raised", "returned"}:
            self._decided(r, "declined", audit=["action_request.declined"], outbox=["action_request.declined"])
        else:
            self.expect(r, CONFLICT)

    # ---- Management --------------------------------------------------------------------------

    @precondition(lambda self: self.m.status == "endorsed")
    @rule(narrower=st.booleans())
    def management_approves(self, narrower: bool) -> None:
        body = {"approved_scope": "Only 203.0.113.7/32" if narrower else None, "note": "Go."}
        r = self.call("mara", "post", f"/v1/action-requests/{self.m.id}/approve", json=body)
        if self.m.status == "endorsed":
            self._decided(r, "approved", audit=["action_request.approved"], outbox=["action_request.approved"])
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.m.status == "endorsed")
    @rule()
    def management_denies(self) -> None:
        r = self.call("mara", "post", f"/v1/action-requests/{self.m.id}/deny", json={"note": "Too broad."})
        if self.m.status == "endorsed":
            self._decided(r, "denied", audit=["action_request.denied"], outbox=["action_request.denied"])
        else:
            self.expect(r, CONFLICT)

    # ---- the executor group ------------------------------------------------------------------

    @precondition(lambda self: self.m.status == "approved")
    @rule()
    def executor_marks_it_executed(self) -> None:
        r = self.call("gus", "post", f"/v1/gold/tasks/{self.m.id}/executed", json={"outcome": "Blocked."})
        if self.m.status not in TASK_STATUSES:
            self.expect(r, 404)  # the executor sees a request only once it is approved
        elif self.m.status == "approved":
            self._decided(r, "executed", audit=["action_request.executed"], outbox=["action_request.executed"])
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.m.status == "approved")
    @rule(outcome=st.sampled_from(["", "The firewall refused the rule."]))
    def executor_marks_it_failed(self, outcome: str) -> None:
        r = self.call("gus", "post", f"/v1/gold/tasks/{self.m.id}/failed", json={"outcome": outcome})
        if self.m.status not in TASK_STATUSES:
            self.expect(r, 404)
        elif not outcome:
            self.expect(r, 422)
        elif self.m.status == "approved":
            self._decided(r, "failed", audit=["action_request.failed"], outbox=["action_request.executed"])
        else:
            self.expect(r, CONFLICT)

    # ---- the wrong people --------------------------------------------------------------------

    @rule(
        attempt=st.sampled_from(
            [("alice", "endorse"), ("lee", "decline"), ("ivy", "approve"), ("ian", "deny"), ("bob", "endorse")]
        )
    )
    def someone_else_decides(self, attempt: tuple[str, str]) -> None:
        who, action = attempt
        r = self.call(who, "post", f"/v1/action-requests/{self.m.id}/{action}", json={"note": "x"})
        self.expect_refused(r)

    @rule(who=st.sampled_from(["mara", "nora", "alice"]))
    def someone_outside_the_group_records_the_outcome(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/gold/tasks/{self.m.id}/executed", json={"outcome": "Done."})
        if who != "nora" and self.m.status != "approved":
            self.expect(r, CONFLICT)  # Management and the team see the request; its state is checked first
        else:
            self.expect_refused(r)

    @rule(who=st.sampled_from(["ivy", "mara", "bob"]))
    def someone_outside_the_team_resubmits(self, who: str) -> None:
        self.expect_refused(self.call(who, "patch", f"/v1/action-requests/{self.m.id}", json={"scope": "x"}))

    # ---- invariants --------------------------------------------------------------------------

    @invariant()
    def the_request_is_as_modelled(self) -> None:
        ar = self.read("ivy", f"/v1/action-requests/{self.m.id}")
        assert (ar["status"], len(ar["history"])) == (self.m.status, self.m.steps)
        assert (ar["containment_event_id"] is not None) == (self.m.status == "executed")
        self.board_is_as_modelled()  # a request never moves its board

    @invariant()
    def the_queues_and_counts_list_it(self) -> None:
        overview = self.read("ian", "/v1/intel/overview")
        open_now = self.m.status if self.m.status in OPEN_STATUSES else None
        assert overview["action_requests"] == plus_one(self.m.baseline, open_now)
        assert overview["urgent_actions"] == self.m.urgent_baseline + (self.m.urgent and self.m.status == "raised")
        listed = {
            "raised": self.m.id in {a["id"] for a in self.read("ivy", "/v1/intel/action-requests")},
            "endorsed": self.m.id in {a["id"] for a in self.read("mara", "/v1/management/action-requests")},
            "approved": self.m.id in {a["id"] for a in self.read("gus", "/v1/gold/tasks")},
        }
        assert listed == {status: self.m.status == status for status in listed}

    @invariant()
    def the_executor_reads_the_board_only_while_it_is_approved(self) -> None:
        r = self.as_("gus").get(f"/v1/investigations/{self.board.id}")
        assert r.status_code == (200 if self.m.status == "approved" else 404)


def _request_on_a_board_lee_closes(demo, client_for, *steps: tuple[str, str]) -> tuple[str, str]:
    """A request alice raised, taken through `steps` (who, action), on a board lee then closes:
    the board's id and the request's."""
    alice = client_for("alice")
    board = new_board(alice, demo["ws"]["blue-1"].id, complete=False)
    body = {"action_key": "block_ip_firewall", "target": "203.0.113.7", "justification": "Beacons out."}
    ar = alice.ok("post", f"/v1/investigations/{board['id']}/action-requests", json=body)["id"]
    for who, action in steps:
        client_for(who).ok("post", f"/v1/action-requests/{ar}/{action}", json={"note": "Checked."})
    client_for("lee").ok("post", f"/v1/investigations/{board['id']}/close")
    return board["id"], ar


def _status_cards(c: UserClient, board_id: str, ar: str) -> list[str]:
    """The statuses the request's system cards on the board record, oldest first."""
    cards = c.ok("get", f"/v1/investigations/{board_id}/cards")
    return [c["meta"]["status"] for c in cards if c["meta"].get("action_request_id") == ar]


@pytest.mark.regression
def test_regression_kd56_a_request_raised_before_its_board_closed_can_still_be_declined(demo, client_for):
    """Regression KD-56: once a lead closed the board, every decision on its requests answered 409
    "The board is closed", so they stayed open in every queue. They carry on, and their status
    cards go on the closed board as system records."""
    board_id, ar = _request_on_a_board_lee_closes(demo, client_for)

    r = client_for("ivy").post(f"/v1/action-requests/{ar}/decline", json={"note": "The board is done."})

    assert (r.status_code, r.json().get("status")) == (200, "declined")
    lee = client_for("lee")
    assert _status_cards(lee, board_id, ar) == ["raised", "declined"]
    assert lee.ok("get", f"/v1/investigations/{board_id}")["investigation"]["raw_status"] == "closed"


@pytest.mark.regression
def test_regression_kd56_management_approves_a_request_whose_board_has_closed(demo, client_for):
    """Regression KD-56: an endorsed request on a closed board can still be approved."""
    board_id, ar = _request_on_a_board_lee_closes(demo, client_for, ("ivy", "endorse"))

    approved = client_for("mara").ok("post", f"/v1/action-requests/{ar}/approve", json={})

    assert approved["status"] == "approved"
    assert _status_cards(client_for("lee"), board_id, ar) == ["raised", "endorsed", "approved"]


@pytest.mark.regression
def test_regression_kd56_a_task_executed_after_its_board_closed_records_its_containment_there(demo, client_for):
    """Regression KD-56: the executor's outcome was refused on a closed board, though the code meant
    a containment to be recorded on any board. The event and its card go on the closed board."""
    board_id, ar = _request_on_a_board_lee_closes(demo, client_for, ("ivy", "endorse"), ("mara", "approve"))

    done = client_for("gus").ok("post", f"/v1/gold/tasks/{ar}/executed", json={"outcome": "Blocked at the edge."})

    lee = client_for("lee")
    events = lee.ok("get", f"/v1/investigations/{board_id}/events")
    assert [e["id"] for e in events if e["kind"] == "containment"] == [done["containment_event_id"]]
    cards = lee.ok("get", f"/v1/investigations/{board_id}/cards")
    assert [c["meta"].get("event_id") for c in cards if c["kind"] == "event"] == [done["containment_event_id"]]
    assert _status_cards(lee, board_id, ar)[-1] == "executed"


@pytest.mark.regression
def test_regression_kd56_the_team_resubmits_only_on_an_open_board(demo, client_for):
    """Regression KD-56: requests carry on after their board closes, but resubmitting is the team's
    work on the board, which a closed board refuses until a lead reopens it (the Intel cell can
    still decline the request)."""
    _, ar = _request_on_a_board_lee_closes(demo, client_for, ("ivy", "return"))

    r = client_for("alice").patch(f"/v1/action-requests/{ar}", json={"justification": "Here is the log."})

    assert (r.status_code, r.json()["detail"]) == (409, "The board is closed")


@pytest.fixture
def world(request):
    world, demo = demo_world(request)
    world.things["ws"] = demo["ws"]["blue-1"].id
    return world


def test_an_action_request_follows_its_state_machine(world):
    run(ActionRequestMachine, world, FAST)


@pytest.mark.slow
@pytest.mark.timeout(DEEP_TIMEOUT_S)
def test_an_action_request_follows_its_state_machine_deeply(world):
    run(ActionRequestMachine, world, DEEP)
