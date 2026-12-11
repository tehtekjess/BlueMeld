"""What the coach keeps of a review of a team's plan (SPEC 5): the checks, as they were when the review was asked
for, and what a model added to them. It is kept on the run (`AgentMessage.review`), so the page shows a review as it
was made, whatever the plan has become since."""

from __future__ import annotations

from enum import StrEnum
from typing import Final

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import NotRequired, Required, TypedDict


class CheckKind(StrEnum):
    """What a check of the plan found, in the order the checks run."""

    TACTIC_REPORTS = "tactic_reports"  # TTP reports under a tactic with no hypothesis on the plan
    TACTIC_NOT_EXPECTED_REPORTS = "tactic_not_expected_reports"  # TTP reports under a tactic marked not expected
    ASSUMPTION_UNTESTED = "assumption_untested"  # an assumption that no question on the plan tests
    HYPOTHESIS_NO_QUESTION = "hypothesis_no_question"  # a hypothesis being tested, with no question under it
    REQUIREMENT_UNSUPPORTED = "requirement_unsupported"  # an open requirement nothing on the plan works toward


CHECK_KINDS: Final = tuple(CheckKind)


class ChecksAlone(StrEnum):
    """Why a review has its checks alone, as it was when it was asked for (or, for `no_model`, when it ran)."""

    BANK = "bank"  # the person had chosen the question bank for their coach
    NO_MODEL = "no_model"  # no model could answer under the organization's model policy
    HOUR = "hour"  # the person had used their model allowance for the hour
    DAY = "day"  # the person had used their model allowance for the last 24 hours


class PlanCheck(TypedDict, total=False):
    """One thing a check found, and what it is about: the fields its kind names (SPEC 5)."""

    kind: Required[str]  # CheckKind
    tactic: str  # an ATT&CK shortname: the tactic, or the hypothesis's
    reports: int  # how many of the team's TTP reports are under the tactic
    known_id: str
    hypothesis_id: str
    requirement_id: str
    position: int  # the requirement's place on the list when the review was asked for, from 0
    text: str  # the words of the assumption, the hypothesis or the requirement, as they were


class CoachObservation(TypedDict):
    """Something the coach's model noticed about the plan, and what of the plan it read to see it."""

    text: str
    read: str


class PlanReviewRecord(TypedDict):
    """A review of a team's plan: its checks, which need no model, then, once a model has answered, what it observed
    (at most five) and one other reading of the facts; or why it has its checks alone (`ChecksAlone`)."""

    checks: list[PlanCheck]
    observations: list[CoachObservation]
    reading: str | None
    alone: NotRequired[str | None]  # ChecksAlone; absent on a review recorded before it was kept
