"""The TTP report's lifecycle (SPEC 2.6, 2.8) as a model-based test: a Hypothesis state machine
walks one report at a time through the pipeline, with every team, Intel, external-stage and
Management action, the board's close and reopen, and the same actions by the wrong role or from
the wrong state. After every step the report, its versions, its board, and the counts and queues
that list it must agree with the model. It runs on the default pipeline (Intel, then Management)
and on one with an external stage between them.

"Request an update" keeps the version `accepted`; a withdrawal recalls a current accepted one (SPEC 2.6).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

import pytest
from fastapi.testclient import TestClient
from hypothesis import strategies as st
from hypothesis.stateful import initialize, invariant, precondition, rule

from helpers import client_token, new_board, prepare_version
from lifecycle import (
    CONFLICT,
    DEEP,
    DEEP_TIMEOUT_S,
    FAST,
    OnABoard,
    VersionModel,
    demo_world,
    new_report,
    plus_one,
    run,
)

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2

TEAM: Final = ("alice", "lee")
INTEL: Final = ("ivy", "ian")
WITH_INTEL: Final = frozenset({"submitted", "intel_review"})
UNDER_REVIEW: Final = WITH_INTEL | {"external_review", "with_management"}
EDITABLE: Final = frozenset({"draft", "returned"})
WITHDRAWABLE: Final = EDITABLE | {"accepted"}
REOPENABLE: Final = frozenset({"accepted", "withdrawn"})
HAS_A_VERSION: Final = frozenset({"with_management", "accepted"})
RECALLABLE: Final = frozenset({"pending", "accepted"})
# A version picked by position; -1 is the newest.
PICK: Final = st.integers(min_value=-1, max_value=6)
EXTERNAL: Final = "external"
EXTERNAL_DECISIONS: Final = ("return", "hold", "forward", "accept", "approve")
# What `anything` may try, whatever the state; the second group needs a version to act on.
ANY_ACTION: Final = ("submit", "edit", "withdraw", "reopen", "claim", "hold", "return", "forward", "prepare")
ANY_VERSION_ACTION: Final = ("accept", "management return", "request an update", "recall")


@dataclass
class ReportModel:  # pylint: disable=too-many-instance-attributes  # one field per thing the report keeps
    """What the report should be."""

    id: str = ""
    status: str = "draft"
    held: bool = False
    versions: list[VersionModel] = field(default_factory=list)
    current: int | None = None
    draft_ready: bool = False  # the version draft has a change note (the version check passes)
    actor: str | None = None  # the default actor until re-attributed
    reviews: list[str] = field(default_factory=list)  # the external stage's reviews, newest last
    baseline: dict[str, Any] = field(default_factory=dict)  # the Overview's counts of every other report

    def pick(self, pick: int) -> VersionModel:
        """A version by position; -1 is the newest."""
        return self.versions[pick % len(self.versions)] if pick >= 0 else self.versions[-1]


@dataclass(frozen=True)
class ReviewStage:
    """The external stage's service account: a client and its bearer headers."""

    http: TestClient
    headers: dict[str, str]


class TTPReportMachine(OnABoard):  # pylint: disable=too-many-public-methods  # a rule per user action
    """One TTP report on a shared board, from draft to wherever the steps take it."""

    def __init__(self) -> None:
        super().__init__()
        self.m = ReportModel()
        self.external: ReviewStage | None = self.world.things.get(EXTERNAL)

    @initialize()
    def new_report(self) -> None:
        board = self.world.things["board"]
        self.board.id = board["id"]
        if self.read("lee", f"/v1/investigations/{board['id']}")["investigation"]["raw_status"] == "closed":
            self.as_("lee").ok("post", f"/v1/investigations/{board['id']}/reopen")
        self.m.baseline = self.read("ian", "/v1/intel/overview")
        self.m.id = new_report(self.as_("alice"), board)

    # ---- what the steps do to the model ------------------------------------------------------

    def _new_version(self) -> None:
        self.next_version(self.m.id, self.m.versions)
        self.m.current = len(self.m.versions)
        self.m.draft_ready = False  # creating a version resets the draft's change note

    def _recalled(self, v: VersionModel) -> None:
        """Recalled: when current, the report falls back to its last other accepted one (SPEC 2.6)."""
        v.state = "recalled"
        if self.m.current == v.number:
            others = [o.number for o in self.m.versions if o.state == "accepted"]
            self.m.current = max(others) if others else None

    def _back_to_team(self) -> None:
        """A return reaches the team: the report is returned and a closed board reopens."""
        self.m.status, self.m.held = "returned", False
        self.board.status = "open"

    def _entered_review(self) -> None:
        """The report entered the external stage: its new review is the one to decide."""
        changes = [o for o in self.outbox_since_mark() if o.event_type == "ttp_report.stage_changed"]
        self.m.reviews.append(changes[-1].payload["review_id"])
        self.m.status, self.m.held = "external_review", False

    def _into_management(self, r: Response) -> None:
        audit, outbox = ["ttp_report.forwarded", "version.created"], ["ttp_report.stage_changed", "version.created"]
        self.expect(r, 200, audit=audit, outbox=outbox)
        self.m.status, self.m.held = "with_management", False
        self._new_version()

    def _reattribution(self, who: str, actor_id: str) -> str:
        """What a re-attribution to `actor_id` by `who` does to the report (SPEC 4.16)."""
        if self.m.status == "withdrawn":
            return "skipped"
        if self.m.actor == actor_id:
            return "unchanged"
        if self.m.status in HAS_A_VERSION:
            return "new_version" if who == "ian" else "skipped"  # only the Intel lead, once Management has it
        return "updated"

    # ---- the usual path, and anything at all -------------------------------------------------

    @rule()
    def advance(self) -> None:
        """The next step on the usual path, so that a short walk reaches the later states too."""
        if self.m.status in EDITABLE:
            self.submit("alice")
        elif self.m.status in WITH_INTEL:
            self.lead_prepares_the_version()
            self.intel_forwards("ian")
        elif self.m.status == "external_review":
            self.external_stage_decides("forward")
        elif self.m.status == "with_management":
            self.management_accepts(-1)
        else:
            self.lead_reopens()

    @rule(action=st.sampled_from(ANY_ACTION + ANY_VERSION_ACTION))
    def anything(self, action: str) -> None:
        """Any action, whatever state the report is in: each rule's model expects its refusal."""
        if action in ANY_VERSION_ACTION and not self.m.versions:
            return
        calls: dict[str, Callable[[], None]] = {
            "submit": lambda: self.submit("lee"),
            "edit": lambda: self.edit("alice"),
            "withdraw": lambda: self.withdraw("alice", "Duplicate of another report"),
            "reopen": self.lead_reopens,
            "claim": lambda: self.claim("ivy"),
            "hold": lambda: self.hold("ian", True),
            "return": lambda: self.intel_returns("ivy", ["Which host?"], ""),
            "forward": lambda: self.intel_forwards("ian"),
            "prepare": self.lead_prepares_the_version,
            "accept": lambda: self.management_accepts(-1),
            "management return": lambda: self.management_returns(-1, "Too vague."),
            "request an update": lambda: self.management_requests_an_update(-1),
            "recall": lambda: self.lead_recalls(-1),
        }
        calls[action]()

    # ---- the team ----------------------------------------------------------------------------

    @precondition(lambda self: self.m.status in EDITABLE)
    @rule(who=st.sampled_from(TEAM))
    def submit(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/ttp-reports/{self.m.id}/submit")
        if self.m.status in EDITABLE:
            outbox = ["ttp_report.stage_changed", "ttp_report.submitted"]
            self.expect(r, 200, audit=["ttp_report.submitted"], outbox=outbox)
            self.m.status, self.m.held = "submitted", False
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.m.status in EDITABLE)
    @rule(who=st.sampled_from(TEAM), behavior=st.sampled_from(["Beacon every minute", "مؤشر كل دقيقة"]))
    def edit(self, who: str, behavior: str = "Beacon every minute") -> None:
        r = self.call(who, "patch", f"/v1/ttp-reports/{self.m.id}", json={"behavior": behavior})
        if self.m.status in EDITABLE and self.board.status == "open":
            self.expect(r, 200)  # TTP field edits are not audited (SPEC 4.21)
        else:
            self.expect(r, CONFLICT)  # under review, accepted or withdrawn, or the board is closed

    @precondition(lambda self: self.m.status in WITHDRAWABLE)
    @rule(who=st.sampled_from(TEAM), reason=st.sampled_from(["", "Duplicate of another report"]))
    def withdraw(self, who: str, reason: str) -> None:
        r = self.call(who, "post", f"/v1/ttp-reports/{self.m.id}/withdraw", json={"reason": reason})
        if self.m.status not in WITHDRAWABLE:
            self.expect(r, CONFLICT)
        elif not reason:
            self.expect(r, 422)
        else:  # SPEC 2.6: a current accepted version is recalled
            current = next((v for v in self.m.versions if v.number == self.m.current and v.state == "accepted"), None)
            trail = ["ttp_report.withdrawn"] + (["version.recalled"] if current else [])
            self.expect(r, 200, audit=trail, outbox=trail)
            self.m.status = "withdrawn"
            if current:
                self._recalled(current)

    @precondition(lambda self: self.m.status in REOPENABLE)
    @rule()
    def lead_reopens(self) -> None:
        r = self.call("lee", "post", f"/v1/ttp-reports/{self.m.id}/reopen")
        if self.m.status in REOPENABLE:
            self.expect(r, 200, audit=["ttp_report.reopened"])
            self.m.status = "draft"
        else:
            self.expect(r, CONFLICT)

    # ---- the Intel cell ----------------------------------------------------------------------

    @precondition(lambda self: self.m.status == "submitted")
    @rule(who=st.sampled_from(INTEL))
    def claim(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/intel/ttp-reports/{self.m.id}/claim")
        claimed = self.m.status == "submitted"  # any other state is a no-op, and nothing is recorded
        self.expect(r, 200, audit=["ttp_report.claimed"] if claimed else [])
        if claimed:
            self.m.status = "intel_review"

    @precondition(lambda self: self.m.status in WITH_INTEL)
    @rule(who=st.sampled_from(INTEL), held=st.booleans())
    def hold(self, who: str, held: bool) -> None:
        url = f"/v1/intel/ttp-reports/{self.m.id}/hold"
        r = self.call(who, "post", url, json={"held": held, "note": "Waiting for the proxy logs."})
        if self.m.status in WITH_INTEL:
            self.expect(r, 200, audit=["ttp_report.held" if held else "ttp_report.unheld"])  # a card, no webhook
            self.m.held = held
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.m.status in WITH_INTEL)
    @rule(
        who=st.sampled_from(INTEL),
        questions=st.sampled_from([[], ["Which host?"], ["  "]]),
        feedback=st.sampled_from(["", "Say which host."]),
    )
    def intel_returns(self, who: str, questions: list[str], feedback: str) -> None:
        url = f"/v1/intel/ttp-reports/{self.m.id}/return"
        r = self.call(who, "post", url, json={"feedback": feedback, "questions": questions})
        if self.m.status not in WITH_INTEL:
            self.expect(r, CONFLICT)
        elif not (feedback or any(q.strip() for q in questions)):
            self.expect(r, 422)  # blank questions do not count
        else:
            self.expect(r, 200, audit=["ttp_report.returned"], outbox=["ttp_report.returned"])
            self._back_to_team()

    @precondition(lambda self: self.m.status != "withdrawn")
    @rule()
    def lead_prepares_the_version(self) -> None:
        if self.m.status == "withdrawn":
            url = f"/v1/intel/ttp-reports/{self.m.id}/version-draft"
            self.expect(self.call("ian", "put", url, json={"change_note": "x"}), CONFLICT)
            return
        self.mark()
        prepare_version(self.as_("ian"), self.m.id, note=f"Version {len(self.m.versions) + 1}.")
        assert self.trail().audit == ["version_draft.updated"]
        self.m.draft_ready = True

    @precondition(lambda self: self.m.status in WITH_INTEL)
    @rule(who=st.sampled_from(INTEL))
    def intel_forwards(self, who: str) -> None:
        r = self.call(who, "post", f"/v1/intel/ttp-reports/{self.m.id}/forward")
        if self.m.status not in WITH_INTEL:
            self.expect(r, CONFLICT)
        elif self.external is not None:
            # Into an external stage: any analyst forwards, and no version is made (SPEC 1.3, note 5).
            self.expect(r, 200, audit=["ttp_report.forwarded"], outbox=["ttp_report.stage_changed"])
            self._entered_review()
        elif who != "ian":
            self.expect_refused(r)  # only the Intel lead forwards into Management
        elif not self.m.draft_ready:
            self.expect(r, CONFLICT)  # the version check's items are stored; nothing else is written
        else:
            self._into_management(r)

    @rule(who=st.sampled_from(INTEL))
    def intel_edits_its_zone(self, who: str) -> None:
        body = {"intel_assessment": "Consistent with the cluster's C2.", "tlp": "AMBER"}
        r = self.call(who, "patch", f"/v1/intel/ttp-reports/{self.m.id}", json=body)
        if self.m.status in UNDER_REVIEW - {"with_management"} or (who == "ian" and self.m.status in UNDER_REVIEW):
            self.expect(r, 200)  # not audited (SPEC 4.21)
        elif self.m.status == "with_management":
            self.expect_refused(r)  # the Intel lead's alone
        else:
            self.expect(r, CONFLICT)  # the Intel zone is edited during review only (SPEC 1.3)

    @rule(who=st.sampled_from(INTEL), actor=st.sampled_from([0, 1]))
    def reattribute(self, who: str, actor: int) -> None:
        actor_id = self.world.things["actors"][actor]
        body = {"ttp_report_ids": [self.m.id], "threat_actor_id": actor_id, "rationale": "New infrastructure."}
        r = self.call(who, "post", "/v1/intel/ttp-reports/reattribute", json=body)
        outcome = self._reattribution(who, actor_id)
        if outcome == "new_version":
            entered = ["ttp_report.stage_changed"] if self.m.status == "accepted" else []
            audit, outbox = ["ttp_report.reattributed", "version.created"], [
                "ttp_report.reattributed",
                "version.created",
            ]
            self.expect(r, 200, audit=audit, outbox=outbox + entered)
            self.m.actor, self.m.status = actor_id, "with_management"
            self._new_version()
        elif outcome == "updated":
            self.expect(r, 200, audit=["ttp_report.reattributed"], outbox=["ttp_report.reattributed"])
            self.m.actor = actor_id
        else:
            self.expect(r, 200)  # skipped or unchanged: nothing is written
        assert r.json()["results"][0]["outcome"] == outcome

    @precondition(lambda self: self.m.versions)
    @rule(pick=PICK)
    def lead_recalls(self, pick: int) -> None:
        v = self.m.pick(pick)
        r = self.call("ian", "post", f"/v1/intel/versions/{v.id}/recall", json={"reason": "Wrong host."})
        if v.state not in RECALLABLE:
            self.expect(r, CONFLICT)
            return
        self.expect(r, 200, audit=["version.recalled"], outbox=["version.recalled"])
        was_current = self.m.current == v.number
        self._recalled(v)
        if was_current and self.m.status in HAS_A_VERSION:
            self._back_to_team()

    # ---- the external stage ------------------------------------------------------------------

    @precondition(lambda self: self.m.reviews)
    @rule(decision=st.sampled_from(EXTERNAL_DECISIONS))
    def external_stage_decides(self, decision: str) -> None:
        assert self.external is not None
        body = {"decision": decision, "feedback": "Not enough." if decision == "return" else ""}
        self.mark()
        url = f"/v1/reviews/{self.m.reviews[-1]}/decision"
        r = self.external.http.post(url, json=body, headers=self.external.headers)
        if self.m.status != "external_review":
            self.expect(r, CONFLICT)  # "This review is already decided"
        elif decision == "return":
            self.expect(r, 200, audit=["ttp_report.returned"], outbox=["ttp_report.returned"])
            self._back_to_team()
        elif decision == "hold":
            self.expect(r, 200, audit=["ttp_report.held"])
            self.m.held = True
        elif decision == "forward":
            self._into_management(r)  # an external stage skips the version check
        else:
            self.expect(r, CONFLICT if decision == "accept" else 422)  # only the last stage accepts

    # ---- Management --------------------------------------------------------------------------

    @precondition(lambda self: self.m.status == "with_management")
    @rule(pick=PICK)
    def management_accepts(self, pick: int) -> None:
        v = self.m.pick(pick)
        r = self.call("mara", "post", f"/v1/management/versions/{v.id}/accept")
        if v.state == "superseded":
            self.expect(r, 404)
        elif v.state == "pending" and self.m.status == "with_management" and self.m.current == v.number:
            self.expect(r, 200, audit=["version.accepted"], outbox=["version.accepted"])
            v.state, self.m.status = "accepted", "accepted"
        else:
            self.expect(r, CONFLICT)

    @precondition(lambda self: self.m.status == "with_management")
    @rule(pick=PICK, feedback=st.sampled_from(["", "Too vague."]))
    def management_returns(self, pick: int, feedback: str) -> None:
        v = self.m.pick(pick)
        r = self.call("mara", "post", f"/v1/management/versions/{v.id}/return", json={"feedback": feedback})
        if v.state == "superseded":
            self.expect(r, 404)
        elif not (v.state == "pending" and self.m.status == "with_management"):
            self.expect(r, CONFLICT)
        elif not feedback:
            self.expect(r, 422)
        else:
            self.expect(r, 200, audit=["ttp_report.returned"], outbox=["ttp_report.returned", "version.returned"])
            v.state = "returned"
            self._back_to_team()

    @precondition(lambda self: self.m.status == "accepted")
    @rule(pick=PICK)
    def management_requests_an_update(self, pick: int) -> None:
        v = self.m.pick(pick)
        url = f"/v1/management/versions/{v.id}/request-update"
        r = self.call("mara", "post", url, json={"questions": ["Which accounts?"]})
        if v.state == "superseded":
            self.expect(r, 404)
        elif self.m.current != v.number or self.m.status != "accepted":
            self.expect(r, CONFLICT)
        else:
            # By design (SPEC 2.6): the version stays `accepted` while the report goes back to the team.
            self.expect(r, 200, audit=["ttp_report.update_requested"], outbox=["ttp_report.returned"])
            self._back_to_team()

    # ---- the wrong people --------------------------------------------------------------------

    @rule(
        attempt=st.sampled_from(
            [
                ("mara", "submit"),
                ("ivy", "withdraw"),
                ("alice", "forward"),
                ("alice", "claim"),
                ("mara", "hold"),
                ("gus", "reopen"),
                ("alice", "reopen"),
                ("bob", "submit"),
            ]
        )
    )
    def someone_else_tries(self, attempt: tuple[str, str]) -> None:
        who, action = attempt
        team_route = action in {"submit", "withdraw", "reopen"}
        url = f"/v1/{'' if team_route else 'intel/'}ttp-reports/{self.m.id}/{action}"
        self.expect_refused(self.call(who, "post", url, json={"reason": "x"}))

    # ---- invariants --------------------------------------------------------------------------

    @invariant()
    def the_report_and_its_board_are_as_modelled(self) -> None:
        t = self.read("ivy", f"/v1/ttp-reports/{self.m.id}")
        assert (t["raw_status"], t["held"]) == (self.m.status, self.m.held)
        assert (t["current_version"] or {}).get("number") == self.m.current
        self.board_is_as_modelled()  # a return reopens a closed board; nothing else moves it

    @invariant()
    def the_versions_are_as_modelled(self) -> None:
        stored = self.stored_versions(self.m.id)
        assert stored == [(v.number, v.state, v.tlp, v.snapshot) for v in self.m.versions]  # snapshots frozen
        pending = [v.number for v in self.m.versions if v.state == "pending"]
        assert len(pending) <= 1
        assert not pending or (self.m.status == "with_management" and self.m.current == pending[0])
        listed = [v["number"] for v in self.read("alice", f"/v1/ttp-reports/{self.m.id}/versions")]
        assert listed == [v.number for v in reversed(self.m.versions) if v.state != "superseded"]

    @invariant()
    def the_counts_and_queues_list_it(self) -> None:
        overview = self.read("ian", "/v1/intel/overview")
        assert overview["ttp_statuses"] == plus_one(self.m.baseline["ttp_statuses"], self.m.status)
        with_intel = self.m.status in WITH_INTEL
        intel_queue = (overview["waiting_for_review"], overview["held"])
        assert intel_queue == (
            self.m.baseline["waiting_for_review"] + (with_intel and not self.m.held),
            self.m.baseline["held"] + (with_intel and self.m.held),
        )
        queue = {t["id"] for t in self.read("ivy", "/v1/intel/queue")}
        assert (self.m.id in queue) == (self.m.status in UNDER_REVIEW)
        with_management = {v["id"] for v in self.read("mara", "/v1/management/versions")}
        mine = {v.id for v in self.m.versions}
        assert {v.id for v in self.m.versions if v.state == "pending"} == with_management & mine


@pytest.fixture(params=["default", EXTERNAL])
def world(request):
    world, demo = demo_world(request)
    ivy = world.people("ivy")
    board = new_board(world.people("alice"), demo["ws"]["blue-1"].id)
    finch = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "cluster"})
    spider = next(a for a in ivy.ok("get", "/v1/threat-actors") if a["name"].startswith("INVOICE SPIDER"))
    world.things.update(board=board, actors=[spider["id"], finch["id"]])
    if request.param == EXTERNAL:
        admin = world.people("admin")
        judge = admin.ok("post", "/v1/admin/api-clients", json={"name": "judge", "scopes": ["reports:review"]})
        stages = [
            {"key": "intel", "kind": "internal", "owner_role": "intel"},
            {"key": "judging", "label": "Exercise control", "kind": "external", "service_client_id": judge["id"]},
            {"key": "management", "kind": "internal", "owner_role": "management"},
        ]
        admin.ok("put", "/v1/admin/pipeline", json={"stages": stages})
        http = TestClient(request.getfixturevalue("app"))
        world.things[EXTERNAL] = ReviewStage(http, {"Authorization": f"Bearer {client_token(http, judge)}"})
    return world


def test_a_ttp_report_follows_its_state_machine(world):
    run(TTPReportMachine, world, FAST)


@pytest.mark.slow
@pytest.mark.timeout(DEEP_TIMEOUT_S)
def test_a_ttp_report_follows_its_state_machine_deeply(world):
    run(TTPReportMachine, world, DEEP)
