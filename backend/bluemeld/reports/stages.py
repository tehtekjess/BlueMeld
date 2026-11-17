"""Pipeline stages as people see them: a stage's display label, and a TTP report's status in the team's words.

Kept apart from the pipeline (`pipeline/`) so that the TTP views (`ttp/assemble.py`) can label
stages without importing the pipeline, which itself builds on those views.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

from typing_extensions import TypedDict

from ..core.models import Organization, Role
from ..ttp.models import UNDER_REVIEW, TTPReport, TTPStatus
from .models import PipelineStage, StageKind

# The two built-in stages, which follow the organization's display labels unless an admin renamed them.
BUILT_IN_STAGE_KEYS: Final = ("intel", "management")
# Labels that only restate a built-in stage's default name; they don't count as an admin's rename.
DEFAULT_STAGE_LABELS: Final = ("intel", "management", "intel cell")
UNDER_REVIEW_CODE: Final = "under_review"


class StatusLabel(TypedDict):
    """A TTP report's status as the workspace sees it."""

    code: str
    label: str
    stage: str | None


def stage_label(org: Organization, stage: PipelineStage | None) -> str:
    """The stage's name as people see it; empty when there is no stage."""
    if stage is None:
        return ""
    if stage.kind == StageKind.INTERNAL and stage.key in BUILT_IN_STAGE_KEYS:
        return _built_in_label(org, stage)
    return stage.label or stage.key.capitalize()


def _built_in_label(org: Organization, stage: PipelineStage) -> str:
    # An empty label follows the organization's display labels; an admin-set label
    # (e.g. "Exercise control") overrides them for this stage.
    custom = (stage.label or "").strip()
    if custom and custom.lower() not in DEFAULT_STAGE_LABELS:
        return custom
    return org.labels()["intel_cell" if stage.key == Role.INTEL else "management"]


# The status a report takes on entering an internal stage, by the stage's owner role.
_INTERNAL_STAGE_STATUS: Final[Mapping[str, TTPStatus]] = {
    Role.INTEL: TTPStatus.SUBMITTED,
    Role.MANAGEMENT: TTPStatus.WITH_MANAGEMENT,
}


def status_for_stage(stage: PipelineStage) -> TTPStatus:
    """The status a TTP report takes when it enters the stage."""
    if stage.kind != StageKind.INTERNAL:
        return TTPStatus.EXTERNAL_REVIEW
    return _INTERNAL_STAGE_STATUS.get(stage.owner_role or "", TTPStatus.EXTERNAL_REVIEW)


def team_status(
    org: Organization, t: TTPReport, stage: PipelineStage | None, version_number: int | None = None
) -> StatusLabel:
    """What the workspace sees: no stage internals beyond the label."""
    if t.status in UNDER_REVIEW:
        return _under_review(stage_label(org, stage))
    if t.status == TTPStatus.RETURNED:
        return _returned(t)
    if t.status == TTPStatus.ACCEPTED:
        return _accepted(version_number)
    return {"code": t.status, "label": t.status.capitalize(), "stage": None}


def _under_review(label: str) -> StatusLabel:
    return {"code": UNDER_REVIEW_CODE, "label": f"Under review: {label}" if label else "Under review", "stage": label}


def _returned(t: TTPReport) -> StatusLabel:
    by = (t.returned_feedback or {}).get("stage_label") or ""
    return {"code": TTPStatus.RETURNED, "label": f"Returned by {by}" if by else "Returned", "stage": by}


def _accepted(version_number: int | None) -> StatusLabel:
    label = f"Accepted (v{version_number})" if version_number else "Accepted"
    return {"code": TTPStatus.ACCEPTED, "label": label, "stage": None}
