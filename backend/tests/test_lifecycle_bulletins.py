"""The bulletin's lifecycle (SPEC 2.11) as a model-based test: a Hypothesis state machine drafts
one bulletin at a time and edits, targets, schedules (with and without a time zone), publishes,
deletes and delivers it (the worker's tick, on a fake clock), and starts a hunt from it, with the
same actions by the wrong role or from the wrong state. After every step the bulletin, where it
was delivered, the lists that show it and the Overview's count must agree with the model.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Final
from unittest.mock import patch

import pytest
from hypothesis import strategies as st
from hypothesis.stateful import initialize, invariant, precondition, rule

from bluemeld import worker

from lifecycle import CONFLICT, DEEP, DEEP_TIMEOUT_S, FAST, LifecycleMachine, demo_world, run

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2

INTEL: Final = ("ivy", "ian")
UNPUBLISHED: Final = frozenset({"draft", "scheduled"})
TEAMS: Final = ("blue-1", "blue-2")
# Who reads each team's bulletins.
TEAM_READER: Final = {"blue-1": "alice", "blue-2": "bob"}
# What `anything` may try, whatever the state.
ANY_ACTION: Final = ("edit", "target nowhere", "publish", "schedule", "delete", "tick", "hunt")


@dataclass
class BulletinModel:  # pylint: disable=too-many-instance-attributes  # one field per thing a bulletin keeps
    """What the bulletin should be."""

    id: str = ""
    status: str = "draft"  # or scheduled, published, deleted
    all_workspaces: bool = True
    targets: frozenset[str] = frozenset()  # the teams it names, when not for all
    scheduled_for: datetime | None = None
    delivered: frozenset[str] = frozenset()
    hunts: set[str] = field(default_factory=set)  # the teams that started a board from it
    baseline: int = 0  # the Overview's other drafts

    def release_to(self) -> frozenset[str]:
        """The teams a release now would deliver it to."""
        return frozenset(TEAMS) if self.all_workspaces else self.targets


def _unpublished(self: BulletinMachine) -> bool:
    return self.m.status in UNPUBLISHED


class BulletinMachine(LifecycleMachine):
    """One bulletin, from the Intel cell's draft to its release."""

    def __init__(self) -> None:
        super().__init__()
        self.m = BulletinModel()
        self.ws: dict[str, str] = self.world.things["ws"]

    @initialize()
    def draft(self) -> None:
        self.m.baseline = self.read("ian", "/v1/intel/overview")["bulletin_drafts"]
        r = self.call("ivy", "post", "/v1/intel/bulletins", json={"title": "Beaconing to 198.51.100.99"})
        self.expect(r, 201, audit=["bulletin.drafted"])
        self.m.id = r.json()["id"]

    def teardown(self) -> None:
        # A scheduled bulletin would be released by a later example's worker tick.
        if self.m.status == "scheduled":
            self.as_("ivy").ok("delete", f"/v1/intel/bulletins/{self.m.id}")

    def _gone_or_published(self, r: Response) -> bool:
        """Expect the refusal a deleted (404) or published (409) bulletin gets; whether it was one."""
        if self.m.status == "deleted":
            self.expect(r, 404)
        elif self.m.status == "published":
            self.expect(r, CONFLICT)
        return self.m.status not in UNPUBLISHED

    def _release(self, r: Response, *, scheduled_for: datetime | None) -> None:
        if self._gone_or_published(r):
            return
        if not self.m.release_to():
            self.expect(r, 422)
        elif scheduled_for is not None:
            self.expect(r, 200, audit=["bulletin.scheduled"])  # the webhook waits for the release (SPEC 4.18)
            self.m.status, self.m.scheduled_for = "scheduled", scheduled_for
        else:
            self.expect(r, 200, audit=["bulletin.published"], outbox=["bulletin.published"])
            self.m.status, self.m.delivered = "published", self.m.release_to()

    # ---- the usual path, and anything at all -------------------------------------------------

    @precondition(_unpublished)
    @rule()
    def advance(self) -> None:
        """The next step on the usual path, so that a short walk reaches the later states too."""
        if self.m.status == "draft":
            self.lead_schedules(1, True)
        else:
            self.worker_tick()

    @rule(action=st.sampled_from(ANY_ACTION))
    def anything(self, action: str) -> None:
        """Any action, whatever state the bulletin is in: each rule's model expects its refusal."""
        calls: dict[str, Callable[[], None]] = {
            "edit": lambda: self.edit("ivy", "Beaconing to 198.51.100.99"),
            "target nowhere": lambda: self.target(False, set()),
            "publish": self.lead_publishes_now,
            "schedule": lambda: self.lead_schedules(1, True),
            "delete": lambda: self.delete("ian"),
            "tick": self.worker_tick,
            "hunt": lambda: self.team_starts_a_hunt("blue-1"),
        }
        calls[action]()

    # ---- the Intel cell ----------------------------------------------------------------------

    @precondition(_unpublished)
    @rule(who=st.sampled_from(INTEL), title=st.sampled_from(["Beaconing to 198.51.100.99", "مؤشرات الاختراق"]))
    def edit(self, who: str, title: str) -> None:
        r = self.call(who, "patch", f"/v1/intel/bulletins/{self.m.id}", json={"title": title})
        if not self._gone_or_published(r):
            self.expect(r, 200)  # edits are not audited

    @precondition(_unpublished)
    @rule(all_workspaces=st.booleans(), teams=st.sets(st.sampled_from(TEAMS)))
    def target(self, all_workspaces: bool, teams: set[str]) -> None:
        body = {"all_workspaces": all_workspaces, "workspace_ids": [self.ws[t] for t in sorted(teams)]}
        r = self.call("ivy", "patch", f"/v1/intel/bulletins/{self.m.id}", json=body)
        if self._gone_or_published(r):
            return
        if self.m.status == "scheduled" and not (all_workspaces or teams):
            self.expect(r, 422)  # a scheduled bulletin keeps somewhere to go (SPEC 2.11)
            return
        self.expect(r, 200)
        self.m.all_workspaces, self.m.targets = all_workspaces, frozenset(teams)

    @precondition(_unpublished)
    @rule()
    def lead_publishes_now(self) -> None:
        self._release(self.call("ian", "post", f"/v1/intel/bulletins/{self.m.id}/publish"), scheduled_for=None)

    @precondition(_unpublished)
    @rule(days=st.integers(min_value=-2, max_value=3), zone=st.booleans())
    def lead_schedules(self, days: int, zone: bool) -> None:
        when = (datetime.now(timezone.utc) + timedelta(days=days, minutes=1)).replace(microsecond=0)
        sent = when.isoformat() if zone else when.replace(tzinfo=None).isoformat()  # no zone means UTC
        r = self.call("ian", "post", f"/v1/intel/bulletins/{self.m.id}/publish", json={"scheduled_for": sent})
        self._release(r, scheduled_for=when if days >= 0 else None)  # a time already past publishes now

    @precondition(_unpublished)
    @rule(who=st.sampled_from(INTEL))
    def delete(self, who: str) -> None:
        r = self.call(who, "delete", f"/v1/intel/bulletins/{self.m.id}")
        if not self._gone_or_published(r):
            self.expect(r, 200, audit=["bulletin.deleted"])
            self.m.status = "deleted"

    @precondition(lambda self: self.m.status == "scheduled")
    @rule()
    def worker_tick(self) -> None:
        """The worker's tick once the bulletin's time has come (or now, when it has none)."""
        due = (self.m.scheduled_for or datetime.now(timezone.utc)) + timedelta(minutes=1)
        self.mark()
        with patch.object(worker, "utcnow", return_value=due):
            worker.publish_scheduled_bulletins()
        if self.m.status == "scheduled":
            assert self.trail().outbox == ["bulletin.published"]  # the worker's release is not audited
            self.m.status, self.m.delivered = "published", self.m.release_to()
        else:
            assert not self.trail().outbox

    # ---- the teams and the wrong people ------------------------------------------------------

    @precondition(lambda self: self.m.status == "published")
    @rule(team=st.sampled_from(TEAMS))
    def team_starts_a_hunt(self, team: str) -> None:
        body = {"workspace_id": self.ws[team]}
        r = self.call(TEAM_READER[team], "post", f"/v1/bulletins/{self.m.id}/start-investigation", json=body)
        if self.m.status != "published" or team not in self.m.delivered:
            self.expect(r, 404)
        elif team in self.m.hunts:
            self.expect(r, 200)  # the board already started from it
            assert r.json()["existing"] is True
        else:
            self.expect(r, 201, audit=["investigation.created"], outbox=["investigation.created"])
            self.m.hunts.add(team)

    @rule(who=st.sampled_from(["alice", "mara", "gus"]), action=st.sampled_from(["edit", "publish"]))
    def someone_else_tries(self, who: str, action: str) -> None:
        if action == "edit":
            r = self.call(who, "patch", f"/v1/intel/bulletins/{self.m.id}", json={"title": "x"})
        else:
            r = self.call(who, "post", f"/v1/intel/bulletins/{self.m.id}/publish")
        self.expect_refused(r)

    @rule()
    def analyst_cannot_publish(self) -> None:
        self.expect_refused(self.call("ivy", "post", f"/v1/intel/bulletins/{self.m.id}/publish"))

    # ---- invariants --------------------------------------------------------------------------

    @invariant()
    def the_bulletin_is_as_modelled(self) -> None:
        r = self.as_("ivy").get(f"/v1/intel/bulletins/{self.m.id}")
        if self.m.status == "deleted":
            assert r.status_code == 404
            return
        b = r.json()
        assert (b["status"], b["all_workspaces"]) == (self.m.status, self.m.all_workspaces)
        assert {d["workspace_id"] for d in b["delivered_to"]} == {self.ws[t] for t in self.m.delivered}

    @invariant()
    def the_teams_see_it_once_delivered(self) -> None:
        for team in TEAMS:
            listed = {b["id"] for b in self.read(TEAM_READER[team], f"/v1/workspaces/{self.ws[team]}/bulletins")}
            assert (self.m.id in listed) == (self.m.status == "published" and team in self.m.delivered)

    @invariant()
    def management_and_the_overview_count_it(self) -> None:
        published = {b["id"] for b in self.read("mara", "/v1/management/bulletins")}
        assert (self.m.id in published) == (self.m.status == "published")
        drafts = self.read("ian", "/v1/intel/overview")["bulletin_drafts"]
        assert drafts == self.m.baseline + (self.m.status in UNPUBLISHED)


@pytest.fixture
def world(request):
    world, demo = demo_world(request)
    world.things["ws"] = {t: demo["ws"][t].id for t in TEAMS}
    return world


def test_a_bulletin_follows_its_state_machine(world):
    run(BulletinMachine, world, FAST)


@pytest.mark.slow
@pytest.mark.timeout(DEEP_TIMEOUT_S)
def test_a_bulletin_follows_its_state_machine_deeply(world):
    run(BulletinMachine, world, DEEP)
