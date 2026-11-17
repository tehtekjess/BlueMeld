"""Re-attribution: the Intel cell moves a TTP report to another threat actor.

Final attribution is Intel's zone, so the team never has to resubmit. A report that is not yet
with Management changes in place; one with Management or accepted gets a new version (Intel lead
only) that goes to Management for a decision.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ...core.audit import audit
from ...core.locks import lock_and_reload
from ...core.models import TLP, Cell, Organization
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...ttp.assemble import key_for
from ...ttp.models import ThreatActor, TTPReport, TTPStatus
from ..models import Version
from ..stages import stage_label
from .flow import current_review, enter_stage, management_stage, notify, origin_card, publish_version, ttp_payload
from .versions import create_version, mark_accepted

# Report statuses in which a re-attribution needs a new version for Management.
NEEDS_VERSION: Final[frozenset[str]] = frozenset({TTPStatus.WITH_MANAGEMENT, TTPStatus.ACCEPTED})


class VersionOutcome(TypedDict):
    """The version a re-attribution created."""

    id: str
    number: int
    state: str


class ReattributeResult(TypedDict):
    """What a re-attribution did to one report."""

    id: str
    key: str
    outcome: str  # unchanged | skipped | updated | new_version
    reason: str | None
    version: VersionOutcome | None


@dataclass(frozen=True)
class Reattribution:
    """Where the Intel cell moves a report: the actor, how sure it is, and why."""

    actor: ThreatActor
    confidence: str
    rationale: str


@dataclass(frozen=True)
class _Move:
    """One report's move from its current actor (None for no actor) to the new one."""

    old: ThreatActor | None
    to: Reattribution

    @property
    def old_ref(self) -> dict[str, str | bool] | None:
        """The previous actor as the board card and the outbox name it."""
        if self.old is None:
            return None
        return {"id": self.old.id, "name": self.old.name, "is_default": self.old.is_default}

    @property
    def old_name(self) -> str:
        """The previous actor's name, or "no actor"."""
        return self.old.name if self.old else "no actor"


def _current_actor(db: Session, t: TTPReport) -> ThreatActor | None:
    """The report's actor, following merges to the survivor."""
    old = db.get(ThreatActor, t.threat_actor_id) if t.threat_actor_id else None
    seen: set[str] = set()  # two actors merged into each other at once (before merges locked) loop
    while old is not None and old.merged_into_id and old.id not in seen:
        seen.add(old.id)
        old = db.get(ThreatActor, old.merged_into_id)
    return old


def reattribute(db: Session, p: Principal, org: Organization, t: TTPReport, *, to: Reattribution) -> ReattributeResult:
    """Move one report to another threat actor.

    - draft, returned, or under Fusion or external review: the attribution changes in place;
    - with Management or accepted (Intel lead only): the next version is created with the new
      actor and goes to Management for a decision (the pending one it replaces is superseded;
      an earlier accepted version stays as history). With no Management stage in the
      pipeline, the lead's re-attribution is accepted directly.

    The origin board gets a card, and an outbox event records the move.

    Returns:
        The report's outcome: `updated`, `new_version`, or `unchanged` / `skipped` with a reason.
    """
    lock_and_reload(db, t)  # see flow.lock_report: decisions on a report happen one at a time
    result: ReattributeResult = {
        "id": t.id,
        "key": key_for(db, t),
        "outcome": "unchanged",
        "reason": None,
        "version": None,
    }
    move = _Move(_current_actor(db, t), to)
    if t.status == TTPStatus.WITHDRAWN:
        return {**result, "outcome": "skipped", "reason": "Withdrawn reports keep their attribution"}
    if move.old is not None and move.old.id == to.actor.id:
        return {**result, "reason": f"Already attributed to {to.actor.name}"}
    needs_version = t.status in NEEDS_VERSION
    if needs_version and not p.is_intel_lead:
        return {
            **result,
            "outcome": "skipped",
            "reason": "Management has this report: only the Intel lead re-attributes it",
        }
    t.threat_actor_id = to.actor.id
    t.attribution_confidence = to.confidence
    t.attribution_rationale = to.rationale
    t.attribution_by_role = Cell.INTEL
    t.updated_at = utcnow()
    body = f"{org.labels()['intel_cell']} re-attributed {result['key']} from {move.old_name} to {to.actor.name}."
    body += f"\n\n{to.rationale}"
    ver = None
    if needs_version:
        ver, more = _new_version(db, p, org, t, move=move)
        body += more
        result["version"] = {"id": ver.id, "number": ver.number, "state": ver.state}
    _announce(db, p, t, move=move, body=body, version=result["version"])
    return {**result, "outcome": "new_version" if ver else "updated"}


def _new_version(db: Session, p: Principal, org: Organization, t: TTPReport, *, move: _Move) -> tuple[Version, str]:
    """Create the re-attributed version and send it on; returns it and what the board card adds."""
    prev = db.get(Version, t.current_version_id) if t.current_version_id else None
    was = t.status
    t.version_draft = {
        "tlp": (prev.tlp if prev else None) or t.tlp or TLP.AMBER,
        "change_note": f"Re-attributed from {move.old_name} to {move.to.actor.name}: {move.to.rationale}",
    }
    ver = create_version(db, p, org, t, run_check=False)
    ver.snapshot_json = {**(ver.snapshot_json or {}), "reattributed_from": move.old_ref}
    if was == TTPStatus.WITH_MANAGEMENT:
        rev = current_review(db, t)
        if rev is not None:
            rev.version_id = ver.id  # Management now decides on the re-attributed version
        publish_version(db, ver)
        return ver, f"\n\nv{ver.number} replaces the version waiting for {org.labels()['management']}."
    mgmt = management_stage(db, t.org_id)
    if mgmt is not None:
        enter_stage(db, org, t, mgmt, version_id=ver.id)
        return ver, f"\n\nv{ver.number} goes to {stage_label(org, mgmt)} for a decision."
    mark_accepted(db, p, org, t, version=ver)
    return ver, ""


def _announce(
    db: Session, p: Principal, t: TTPReport, *, move: _Move, body: str, version: VersionOutcome | None
) -> None:
    """The origin board's card, the outbox event, the audit entry and the live topics."""
    number = version["number"] if version else None
    to_ref = {"id": move.to.actor.id, "name": move.to.actor.name}
    origin_card(
        db, p, t, body=body, meta={"type": "reattributed", "from": move.old_ref, "to": to_ref, "version": number}
    )
    payload = {
        "ttp_report": ttp_payload(db, t),
        "from": move.old_ref,
        "to": to_ref,
        "attribution_confidence": move.to.confidence,
        "version": version,
    }
    emit(db, t.org_id, "ttp_report.reattributed", payload, workspace_id=t.workspace_id)
    detail = {"from": move.old.id if move.old else None, "to": move.to.actor.id, "version": number}
    audit(db, p, "ttp_report.reattributed", target_type="ttp_report", target_id=t.id, **detail)
    notify(db, t, "status")
