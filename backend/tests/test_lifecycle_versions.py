"""The version's lifecycle (SPEC 2.8) as a model-based test: a Hypothesis state machine keeps two
TTP reports with Management, at AMBER or RED, and has two Management readers (one cleared for
AMBER, one for RED) accept, bulk-accept, return, request updates on and acknowledge their
versions, while the Intel lead recalls and re-attributes and the team resubmits. After every step
each version must be in its modelled state with its snapshot unchanged, each report must have at
most one pending version, and every reader's lists must show exactly the versions they may see.

"Request an update" keeps the version `accepted`: that awaits a product decision (SPEC A.3) and is
modelled as built.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Final

import pytest
from hypothesis import strategies as st
from hypothesis.stateful import initialize, invariant, rule

from helpers import new_board, prepare_version
from lifecycle import CONFLICT, DEEP, DEEP_TIMEOUT_S, FAST, LifecycleMachine, VersionModel, demo_world, new_report, run

READERS: Final = {"mara": ("CLEAR", "GREEN", "AMBER"), "casey": ("CLEAR", "GREEN", "AMBER", "AMBER+STRICT", "RED")}
TLPS: Final = ("AMBER", "RED")
REPORTS: Final = (0, 1)
PICK: Final = st.integers(min_value=-1, max_value=5)
WITH_A_VERSION: Final = frozenset({"with_management", "accepted"})


@dataclass
class ReportModel:
    """What a report should be, as far as its versions go."""

    id: str
    status: str = "draft"
    versions: list[VersionModel] = field(default_factory=list)
    current: int | None = None
    actor: int | None = None  # the default actor until re-attributed

    def pick(self, pick: int) -> VersionModel:
        """A version by position; -1 is the newest."""
        return self.versions[pick % len(self.versions)] if pick >= 0 else self.versions[-1]


def _visible(who: str, v: VersionModel) -> bool:
    """Whether Management reader `who` may see the version: not superseded, within clearance."""
    return v.state != "superseded" and v.tlp in READERS[who]


class VersionMachine(LifecycleMachine):
    """Two TTP reports with Management, and the people who decide on their versions."""

    def __init__(self) -> None:
        super().__init__()
        self.m: list[ReportModel] = []

    @initialize(tlps=st.tuples(st.sampled_from(TLPS), st.sampled_from(TLPS)))
    def two_reports_with_management(self, tlps: tuple[str, str]) -> None:
        board = self.world.things["board"]
        for tlp in tlps:
            self.m.append(ReportModel(new_report(self.as_("alice"), board)))
            self._forward(self.m[-1], tlp)

    def _forward(self, t: ReportModel, tlp: str) -> None:
        """The team submits and the Intel lead forwards at `tlp`: the next version, pending."""
        self.as_("alice").ok("post", f"/v1/ttp-reports/{t.id}/submit")
        prepare_version(self.as_("ian"), t.id, tlp=tlp, note=f"v{len(t.versions) + 1}")
        self.mark()
        self.as_("ian").ok("post", f"/v1/intel/ttp-reports/{t.id}/forward")
        assert self.trail().audit == ["ttp_report.forwarded", "version.created"]
        t.status = "with_management"
        self._new_version(t)

    def _new_version(self, t: ReportModel) -> None:
        assert self.next_version(t.id, t.versions).tlp in TLPS
        t.current = len(t.versions)

    def _mine(self) -> dict[str, VersionModel]:
        return {v.id: v for t in self.m for v in t.versions}

    # ---- Management --------------------------------------------------------------------------

    @rule(who=st.sampled_from(sorted(READERS)), report=st.sampled_from(REPORTS), pick=PICK)
    def accept(self, who: str, report: int, pick: int) -> None:
        t = self.m[report]
        v = t.pick(pick)
        r = self.call(who, "post", f"/v1/management/versions/{v.id}/accept")
        if not _visible(who, v):
            self.expect(r, 404)
        elif v.state == "pending" and t.status == "with_management" and t.current == v.number:
            self.expect(r, 200, audit=["version.accepted"], outbox=["version.accepted"])
            v.state, t.status = "accepted", "accepted"
        else:
            self.expect(r, CONFLICT)

    @rule(who=st.sampled_from(sorted(READERS)), picks=st.lists(st.tuples(st.sampled_from(REPORTS), PICK), max_size=4))
    def bulk_accept(self, who: str, picks: list[tuple[int, int]]) -> None:
        by_id = {self.m[t].pick(p).id: (self.m[t], self.m[t].pick(p)) for t, p in picks}
        chosen = list(by_id.values())  # each version once, in the order first picked
        r = self.call(who, "post", "/v1/management/versions/accept", json={"version_ids": list(by_id)})
        accepted = []
        for t, v in chosen:
            if _visible(who, v) and v.state == "pending" and t.current == v.number:
                v.state, t.status = "accepted", "accepted"
                accepted.append(v.id)
        self.expect(r, 200, audit=["version.accepted"] * len(accepted), outbox=["version.accepted"] * len(accepted))
        assert r.json()["accepted"] == accepted
        assert [s["id"] for s in r.json()["skipped"]] == [v.id for _, v in chosen if v.id not in accepted]

    @rule(who=st.sampled_from(sorted(READERS)), report=st.sampled_from(REPORTS), pick=PICK)
    def return_it(self, who: str, report: int, pick: int) -> None:
        t = self.m[report]
        v = t.pick(pick)
        r = self.call(who, "post", f"/v1/management/versions/{v.id}/return", json={"feedback": "Too vague."})
        if not _visible(who, v):
            self.expect(r, 404)
        elif v.state == "pending" and t.status == "with_management":
            self.expect(r, 200, audit=["ttp_report.returned"], outbox=["ttp_report.returned", "version.returned"])
            v.state, t.status = "returned", "returned"
        else:
            self.expect(r, CONFLICT)

    @rule(who=st.sampled_from(sorted(READERS)), report=st.sampled_from(REPORTS), pick=PICK)
    def request_an_update(self, who: str, report: int, pick: int) -> None:
        t = self.m[report]
        v = t.pick(pick)
        r = self.call(who, "post", f"/v1/management/versions/{v.id}/request-update", json={"feedback": "Accounts?"})
        if not _visible(who, v):
            self.expect(r, 404)
        elif t.current == v.number and t.status == "accepted":
            # Needs a product decision (SPEC A.3): the version stays `accepted`.
            self.expect(r, 200, audit=["ttp_report.update_requested"], outbox=["ttp_report.returned"])
            t.status = "returned"
        else:
            self.expect(r, CONFLICT)

    @rule(who=st.sampled_from(sorted(READERS)), report=st.sampled_from(REPORTS), pick=PICK)
    def acknowledge(self, who: str, report: int, pick: int) -> None:
        v = self.m[report].pick(pick)
        r = self.call(who, "post", f"/v1/management/versions/{v.id}/acknowledge", json={"note": "Read."})
        if not _visible(who, v):
            self.expect(r, 404)
        elif who in v.acknowledged_by:
            self.expect(r, 200)  # once per person
        else:
            self.expect(r, 200, audit=["version.acknowledged"])
            v.acknowledged_by.add(who)

    # ---- the Intel lead and the team ---------------------------------------------------------

    @rule(report=st.sampled_from(REPORTS), pick=PICK)
    def lead_recalls(self, report: int, pick: int) -> None:
        t = self.m[report]
        v = t.pick(pick)
        r = self.call("ian", "post", f"/v1/intel/versions/{v.id}/recall", json={"reason": "Wrong host."})
        if v.state not in {"pending", "accepted"}:
            self.expect(r, CONFLICT)
            return
        self.expect(r, 200, audit=["version.recalled"], outbox=["version.recalled"])
        v.state = "recalled"
        if t.current == v.number and t.status in WITH_A_VERSION:
            others = [o.number for o in t.versions if o.state == "accepted"]
            t.current, t.status = (max(others) if others else None), "returned"

    @rule(report=st.sampled_from(REPORTS), actor=st.sampled_from([0, 1]))
    def lead_reattributes(self, report: int, actor: int) -> None:
        t = self.m[report]
        body = {"ttp_report_ids": [t.id], "threat_actor_id": self.world.things["actors"][actor], "rationale": "New."}
        r = self.call("ian", "post", "/v1/intel/ttp-reports/reattribute", json=body)
        if t.actor == actor:
            self.expect(r, 200)
        elif t.status in WITH_A_VERSION:
            entered = ["ttp_report.stage_changed"] if t.status == "accepted" else []
            audit, outbox = ["ttp_report.reattributed", "version.created"], [
                "ttp_report.reattributed",
                "version.created",
            ]
            self.expect(r, 200, audit=audit, outbox=outbox + entered)
            t.actor, t.status = actor, "with_management"
            self._new_version(t)
        else:
            self.expect(r, 200, audit=["ttp_report.reattributed"], outbox=["ttp_report.reattributed"])
            t.actor = actor

    @rule(report=st.sampled_from(REPORTS), tlp=st.sampled_from(TLPS))
    def team_resends(self, report: int, tlp: str) -> None:
        """The next round: the team resubmits (a lead reopens an accepted report first), and the
        Intel lead forwards the next version."""
        t = self.m[report]
        if t.status == "with_management":
            return
        if t.status == "accepted":
            self.as_("lee").ok("post", f"/v1/ttp-reports/{t.id}/reopen")
        self._forward(t, tlp)

    # ---- invariants --------------------------------------------------------------------------

    @invariant()
    def the_versions_are_as_modelled(self) -> None:
        for t in self.m:
            assert self.stored_versions(t.id) == [(v.number, v.state, v.tlp, v.snapshot) for v in t.versions]
            pending = [v.number for v in t.versions if v.state == "pending"]
            assert len(pending) <= 1
            assert not pending or (t.status == "with_management" and t.current == pending[0])

    @invariant()
    def every_reader_lists_what_they_may_see(self) -> None:
        mine = self._mine()
        for who in READERS:
            listed = {v["id"] for v in self.read(who, "/v1/management/versions?state=all")} & set(mine)
            assert listed == {i for i, v in mine.items() if _visible(who, v)}
        listed = {v["id"] for v in self.read("ian", "/v1/versions")} & set(mine)
        assert listed == {i for i, v in mine.items() if v.state != "superseded"}

    @invariant()
    def the_dashboard_awaits_the_pending_versions(self) -> None:
        mine = self._mine()
        board = self.read("casey", "/v1/management/dashboard")["awaiting_decision"]
        rows = {d["id"]: d for d in board if d["id"] in mine}
        assert set(rows) == {i for i, v in mine.items() if v.state == "pending"}
        assert all(d["can_decide"] for d in rows.values())
        assert all(d["acknowledged"] == ("casey" in mine[i].acknowledged_by) for i, d in rows.items())


@pytest.fixture
def world(request):
    world, demo = demo_world(request)
    ivy = world.people("ivy")
    world.things["board"] = new_board(world.people("alice"), demo["ws"]["blue-1"].id)
    finch = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "cluster"})
    spider = next(a for a in ivy.ok("get", "/v1/threat-actors") if a["name"].startswith("INVOICE SPIDER"))
    world.things["actors"] = [spider["id"], finch["id"]]
    return world


def test_a_version_follows_its_state_machine(world):
    run(VersionMachine, world, FAST)


@pytest.mark.slow
@pytest.mark.timeout(DEEP_TIMEOUT_S)
def test_a_version_follows_its_state_machine_deeply(world):
    run(VersionMachine, world, DEEP)
