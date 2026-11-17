"""The shared driver for the model-based lifecycle tests (`test_lifecycle_*.py`).

Each of those files walks one status-bearing object (SPEC.md Part 2) through its states with a
Hypothesis `RuleBasedStateMachine` driven through the HTTP API: a rule per user action, taken by
the role that may take it, and the same actions by the wrong role or from the wrong state. The
machine keeps a small model of what the object should be (`self.m`), and checks every response
against it: the status code, the object's new state, and the step's trail (the audit rows and the
outbox events it wrote, and nothing written by a refused step).

Each action's rule has a precondition, the states that allow it, so that a short walk goes deep;
an `anything` rule then tries any action in whatever state the object is in, so that every
refusal is exercised too.

Machines share one demo database for the whole run, so each example builds its own objects, and
every count is checked against the baseline the example started from.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, ClassVar, Final

import pytest
from hypothesis import HealthCheck, Phase, settings
from hypothesis.stateful import RuleBasedStateMachine, precondition, rule, run_state_machine_as_test
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from bluemeld.core.models import AuditLog
from bluemeld.integrations.models import Outbox
from bluemeld.reports.models import Version

from conftest import Demo, UserClient

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2, not httpx

# Audited reads change nothing (SPEC 4.21), so a step's trail leaves them out.
READ_ACTIONS: Final = frozenset(
    {"version.read", "version.replayed", "version.exported", "investigation.read_live", "actor_brief.read"}
)
# "May not" is 403 when the caller can see the object and 404 when it can't (SPEC, Conventions);
# which of the two is the permission walk's business, so the machines accept either.
REFUSED: Final = frozenset({403, 404})
CONFLICT: Final = 409


@dataclass(frozen=True)
class Budget:
    """How hard one run of a machine tries: examples, and steps per example."""

    examples: int
    steps: int
    shrink: bool  # shrinking a failure replays it many times: minutes, through the API


# About 15 s per machine in the functional suite (measured on SQLite, Windows). A failure is
# reported unshrunk, with every step it took, rather than overrun the test's timeout.
FAST: Final = Budget(examples=4, steps=20, shrink=False)
# `pytest -m slow`: a deeper walk of each machine (a few minutes each), and a shrunk failure.
DEEP: Final = Budget(examples=60, steps=50, shrink=True)
DEEP_TIMEOUT_S: Final = 3600


@dataclass
class World:
    """What every example of a machine shares: the demo database, signed-in people, and
    whatever the test set up for the machine (`things`)."""

    db: Session
    people: Callable[[str], UserClient]
    things: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Trail:
    """What one step wrote: its audit actions and outbox event types, sorted."""

    audit: list[str]
    outbox: list[str]


@dataclass
class BoardModel:
    """The board an object lives on, as far as its status goes."""

    id: str = ""
    status: str = "open"


@dataclass
class VersionModel:
    """What a TTP report's version should be: its state, and what it froze."""

    id: str
    number: int
    state: str
    tlp: str
    snapshot: Any
    acknowledged_by: set[str] = field(default_factory=set)


class LifecycleMachine(RuleBasedStateMachine):
    """A state machine over the API, with the step trail every rule checks."""

    world: ClassVar[World]

    def __init__(self) -> None:
        super().__init__()
        self._audit_mark = 0
        self._outbox_mark = 0

    # ---- calling the API ---------------------------------------------------------------------

    def as_(self, who: str) -> UserClient:
        """The signed-in demo person (`alice`, `ivy`, ...)."""
        return self.world.people(who)

    def call(self, who: str, method: str, url: str, **kw: Any) -> Response:
        """Send one request as `who`, after marking where the step's trail starts (and after
        signing `who` in, which is audited)."""
        person = self.as_(who)
        self.mark()
        return person.request(method.upper(), url, **kw)

    def read(self, who: str, url: str, **kw: Any) -> Any:
        """GET as `who`, asserting success; the parsed JSON."""
        return self.as_(who).ok("get", url, **kw)

    # ---- the step's trail --------------------------------------------------------------------

    def mark(self) -> None:
        """Start a new step: later audit rows and outbox events belong to it."""
        db = self.world.db
        self._audit_mark = db.scalar(select(func.max(AuditLog.id))) or 0
        self._outbox_mark = db.scalar(select(func.max(Outbox.id))) or 0
        db.rollback()  # end the read transaction, so the next request's writes are not blocked

    def trail(self) -> Trail:
        """The audit actions and outbox event types written since `mark`."""
        db = self.world.db
        actions = db.scalars(select(AuditLog.action).where(AuditLog.id > self._audit_mark)).all()
        events = db.scalars(select(Outbox.event_type).where(Outbox.id > self._outbox_mark)).all()
        db.rollback()
        return Trail(sorted(a for a in actions if a not in READ_ACTIONS), sorted(events))

    def outbox_since_mark(self) -> list[Outbox]:
        """The outbox rows written since `mark`, oldest first."""
        db = self.world.db
        db.expire_all()
        rows = list(db.scalars(select(Outbox).where(Outbox.id > self._outbox_mark).order_by(Outbox.id)).all())
        db.rollback()
        return rows

    def expect(
        self, r: Response, code: int | Iterable[int], *, audit: Iterable[str] = (), outbox: Iterable[str] = ()
    ) -> None:
        """Assert the step's status code, and that it wrote exactly `audit` and `outbox` (in any
        order). A refused step (4xx) must write neither."""
        codes = {code} if isinstance(code, int) else set(code)
        assert r.status_code in codes, f"expected {sorted(codes)}, got {r.status_code}: {r.text}"
        got, want = self.trail(), Trail(sorted(audit), sorted(outbox))
        assert got == want, f"the step wrote {got}, expected {want} ({r.status_code} {r.text[:200]})"

    def expect_refused(self, r: Response, code: int | Iterable[int] = REFUSED) -> None:
        """Assert the step was refused with `code` (403 or 404 by default) and wrote nothing."""
        self.expect(r, code)

    # ---- versions ----------------------------------------------------------------------------

    def next_version(self, ttp_id: str, versions: list[VersionModel]) -> VersionModel:
        """The version a step just created for the report: the next number, pending, frozen as
        stored; a pending one before it is superseded. Appended to `versions`."""
        for v in versions:
            if v.state == "pending":
                v.state = "superseded"
        number = len(versions) + 1
        db = self.world.db
        row = db.scalar(select(Version).where(Version.ttp_report_id == ttp_id, Version.number == number))
        assert row is not None, f"v{number} was not created"
        versions.append(VersionModel(row.id, number, "pending", row.tlp, row.snapshot_json))
        db.rollback()
        return versions[-1]

    def stored_versions(self, ttp_id: str) -> list[tuple[int, str, str, Any]]:
        """The report's versions as stored: number, state, TLP and snapshot, in order."""
        db = self.world.db
        rows = db.scalars(select(Version).where(Version.ttp_report_id == ttp_id).order_by(Version.number)).all()
        stored = [(v.number, v.state, v.tlp, v.snapshot_json) for v in rows]
        db.rollback()
        return stored


class OnABoard(LifecycleMachine):
    """A machine whose object lives on a board that its lead closes and reopens."""

    def __init__(self) -> None:
        super().__init__()
        self.board = BoardModel()

    @precondition(lambda self: self.board.status == "open")
    @rule()
    def lead_closes_the_board(self) -> None:
        r = self.call("lee", "post", f"/v1/investigations/{self.board.id}/close", json={"reason": "Contained."})
        if self.board.status == "open":
            self.expect(r, 200, audit=["investigation.closed"], outbox=["investigation.closed"])
            self.board.status = "closed"
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.board.status == "closed")
    @rule()
    def lead_reopens_the_board(self) -> None:
        r = self.call("lee", "post", f"/v1/investigations/{self.board.id}/reopen")
        if self.board.status == "closed":
            self.expect(r, 200, audit=["investigation.reopened"], outbox=["investigation.reopened"])
            self.board.status = "open"
        else:
            self.expect(r, CONFLICT)

    def board_is_as_modelled(self) -> None:
        """The board's status, as its lead reads it."""
        assert (
            self.read("lee", f"/v1/investigations/{self.board.id}")["investigation"]["raw_status"] == self.board.status
        )


def new_report(c: UserClient, board: Mapping[str, Any]) -> str:
    """Draft another T1071.001 report on a board `helpers.new_board` made, from its event and card
    (it passes the template's required items); returns the report's id."""
    body = {
        "attack_id": "T1071.001",
        "event_ids": [board["event"]["id"]],
        "card_ids": [board["card"]["id"]],
        "confidence": "high",
    }
    return str(c.ok("post", f"/v1/investigations/{board['id']}/ttp-reports", json=body)["id"])


def plus_one(baseline: Mapping[str, int], status: str | None) -> dict[str, int]:
    """Counts by status: `baseline` and one more object in `status` (none when it is None)."""
    out = Counter(baseline)
    if status is not None:
        out[status] += 1
    return dict(out)


def run(machine: type[LifecycleMachine], world: World, budget: Budget) -> None:
    """Run the machine with `world`, deterministically, for `budget`."""
    bound = type(machine.__name__, (machine,), {"world": world})
    run_state_machine_as_test(  # type: ignore[no-untyped-call]  # Hypothesis ships it untyped
        bound,
        settings=settings(
            max_examples=budget.examples,
            stateful_step_count=budget.steps,
            deadline=None,
            derandomize=True,
            database=None,
            suppress_health_check=[HealthCheck.too_slow],
            print_blob=False,
            phases=[Phase.explicit, Phase.reuse, Phase.generate, *([Phase.shrink] if budget.shrink else [])],
        ),
    )


def demo_world(request: pytest.FixtureRequest) -> tuple[World, Demo]:
    """The demo, and a world on it with signed-in people, for a machine's test.

    A deep run (marked `slow`) is skipped first, before the demo is copied, unless the run selects
    slow tests (`pytest -m slow`): the functional suite runs the fast budget only."""
    selected = request.config.option.markexpr or ""
    if request.node.get_closest_marker("slow") and ("slow" not in selected or "not slow" in selected):
        pytest.skip("a deep lifecycle run: select it with `pytest -m slow`")
    # The session's demo template first: building it points the app's engine at the template, so
    # it must come before this test's app (which `demo` sets up) points it back.
    request.getfixturevalue("demo_template")
    demo: Demo = request.getfixturevalue("demo")
    return World(request.getfixturevalue("db"), request.getfixturevalue("client_for")), demo
