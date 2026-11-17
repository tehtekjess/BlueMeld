"""The pipeline for TTP reports: submit, stage decisions (return / hold / forward /
accept), versions, Management decisions, requests for an update, reopen, recall, withdraw.

Status machine:
  draft -> submitted -> intel_review -> [external_review...] -> with_management -> accepted
  any stage can return a report to `returned` for team edits; `withdrawn` retires duplicates.
Investigations are never submitted; a return reopens a closed origin investigation.

Each use case has its own module; this package exposes them together, so callers write
`pipeline.submit(...)`. Every function flushes but never commits: the router commits.
"""

from __future__ import annotations

from .decisions import ReturnNote, accept_last_stage, claim, forward, hold, return_ttp
from .flow import DEFAULT_PIPELINE, TTPPayload, current_review, ensure_default_pipeline, notify, stages, ttp_payload
from .lifecycle import recall, reopen, withdraw
from .live_edits import LiveEdits, tell_team_of_edits
from .management import management_accept, management_return, request_update
from .reattribution import ReattributeResult, Reattribution, VersionOutcome, reattribute
from .submission import check, submit, unwaive_gap, waive_gap
from .versions import create_version, management_evidence, version_check

__all__ = [
    "DEFAULT_PIPELINE",
    "LiveEdits",
    "ReattributeResult",
    "Reattribution",
    "ReturnNote",
    "TTPPayload",
    "VersionOutcome",
    "accept_last_stage",
    "check",
    "claim",
    "create_version",
    "current_review",
    "ensure_default_pipeline",
    "forward",
    "hold",
    "management_accept",
    "management_evidence",
    "management_return",
    "notify",
    "reattribute",
    "recall",
    "reopen",
    "request_update",
    "return_ttp",
    "stages",
    "submit",
    "tell_team_of_edits",
    "ttp_payload",
    "unwaive_gap",
    "version_check",
    "waive_gap",
    "withdraw",
]
