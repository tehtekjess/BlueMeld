"""Versions: the Intel lead's version check, the immutable version a forward into Management (or
the last stage's acceptance) creates, and marking a version accepted."""

from __future__ import annotations

from collections.abc import Mapping
from http import HTTPStatus
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...boards.models import Evidence
from ...core.audit import audit
from ...core.locks import lock
from ...core.models import TLP, Organization
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...ttp.assemble import items_from_snapshot, key_for, snapshot
from ...ttp.models import TTPReport, TTPStatus
from .. import gate
from ..keyframes import EvidenceCaption, version_keyframes
from ..models import RefType, ReviewGap, Version, VersionRef, VersionState
from .flow import notify, origin_card, publish_version, ttp_payload


def version_check(db: Session, t: TTPReport) -> list[ReviewGap]:
    """Run the version check on the report as it is now and store its items (keeping waivers)."""
    snap = snapshot(db, t)
    return gate.sync_gaps(db, t, gate.compute_version_gaps(snap, t, t.version_draft or {}), gate.VERSION_GAP_SOURCES)


def management_evidence(db: Session, snap: Mapping[str, Any]) -> dict[str, EvidenceCaption]:
    """Thumbnail captions for the snapshot's evidence that Management may see: marked
    management-visible and not tombstoned."""
    ids = [e["id"] for e in snap.get("evidence", [])] + [
        i for ev in snap.get("events", []) for i in ev.get("evidence_ids", [])
    ]
    if not ids:
        return {}
    rows = db.scalars(
        select(Evidence).where(
            Evidence.id.in_(ids), Evidence.management_visible.is_(True), Evidence.tombstoned_at.is_(None)
        )
    ).all()
    return {e.id: {"caption": e.caption or e.filename or "", "kind": e.kind} for e in rows}


def _require_version_check(db: Session, t: TTPReport) -> None:
    blockers = gate.blocking(version_check(db, t))
    if blockers:
        raise HTTPException(
            HTTPStatus.CONFLICT,
            {"message": "The version check has open items", "gaps": [gate.gap_dict(g) for g in blockers]},
        )


def _supersede_pending(db: Session, t: TTPReport) -> None:
    for old in db.scalars(
        select(Version).where(Version.ttp_report_id == t.id, Version.state == VersionState.PENDING)
    ).all():
        old.state = VersionState.SUPERSEDED  # e.g. forwarded again after a recall


def _grant_refs(db: Session, ver: Version, snap: Mapping[str, Any]) -> None:
    """Management's access grants: the boards, evidence, systems, observables and events the version relies on."""
    refs = {(RefType.INVESTIGATION, i["id"]) for i in snap["investigations"]}
    refs |= {(RefType.EVIDENCE, e["id"]) for e in snap["evidence"]}
    refs |= {(RefType.EVIDENCE, i) for ev in snap["events"] for i in ev.get("evidence_ids", [])}
    refs |= {(RefType.SYSTEM, s["system_id"]) for s in snap["systems"]}
    refs |= {(RefType.OBSERVABLE, o["observable_id"]) for o in snap["observables"]}
    refs |= {(RefType.EVENT, e["id"]) for e in snap["events"]}
    for rt, rid in refs:
        db.add(VersionRef(version_id=ver.id, ref_type=rt, ref_id=rid))


def _version_keyframes(db: Session, org: Organization, ver: Version, snap: Mapping[str, Any]) -> dict[str, Any]:
    return version_keyframes(
        db,
        ver.workspace_id,
        items_from_snapshot(snap, {"id": ver.id, "number": ver.number}),
        scope={"kind": "ttp_report", "id": ver.ttp_report_id},
        tlp=ver.tlp,
        version_id=ver.id,
        cluster_window_s=org.setting("replay_cluster_window_s"),
        evidence_captions=management_evidence(db, snap),
    )


def _version_title(snap: Mapping[str, Any], t: TTPReport) -> str:
    return f"{snap['key']} {t.title or (snap.get('technique') or {}).get('name') or ''}".strip()


def create_version(db: Session, p: Principal, org: Organization, t: TTPReport, *, run_check: bool = True) -> Version:
    """Freeze the report as its next version, pending with Management.

    The version takes the Intel lead's draft (TLP and change note), supersedes a pending
    version, records Management's access grants, and compiles its replay.

    Args:
        db: The request's session; flushed here, committed by the caller.
        p: Who creates it.
        org: The report's organization (its replay settings).
        t: The report; it points at the new version afterwards and its draft is reset.
        run_check: Run the version check first and refuse while it has blocking items.

    Raises:
        HTTPException: 409 with the open items when the version check blocks.
    """
    lock(db, t)  # the report's versions are numbered one at a time (callers hold it already)
    draft = dict(t.version_draft or {})
    if run_check:
        _require_version_check(db, t)
    snap = snapshot(db, t)
    number = (db.scalar(select(func.max(Version.number)).where(Version.ttp_report_id == t.id)) or 0) + 1
    tlp = draft.get("tlp") or t.tlp or TLP.AMBER
    _supersede_pending(db, t)
    ver = Version(
        org_id=t.org_id,
        workspace_id=t.workspace_id,
        ttp_report_id=t.id,
        investigation_id=t.investigation_id,
        threat_actor_id=t.threat_actor_id,
        attack_id=t.attack_id,
        number=number,
        state=VersionState.PENDING,
        snapshot_json=snap,
        management_text=t.management_text or "",
        tlp=tlp,
        change_note=draft.get("change_note") or ("Initial version" if number == 1 else ""),
        title=_version_title(snap, t),
        created_by=p.id,
    )
    db.add(ver)
    db.flush()
    _grant_refs(db, ver, snap)
    ver.keyframes_json = _version_keyframes(db, org, ver, snap)
    t.current_version_id = ver.id
    t.tlp = tlp
    t.version_draft = {"tlp": tlp, "change_note": ""}
    payload = {"ttp_report": ttp_payload(db, t), "version": {"id": ver.id, "number": ver.number, "tlp": tlp}}
    emit(db, org.id, "version.created", payload, workspace_id=t.workspace_id)
    audit(db, p, "version.created", target_type="version", target_id=ver.id, ttp_report_id=t.id, number=number, tlp=tlp)
    return ver


def mark_accepted(db: Session, p: Principal, org: Organization, t: TTPReport, *, version: Version) -> None:
    """Accept the version: the report is accepted as it, leaves the pipeline, and everyone is told."""
    version.state = VersionState.ACCEPTED
    version.accepted_by = p.id
    version.accepted_at = utcnow()
    t.status = TTPStatus.ACCEPTED
    t.accepted_at = version.accepted_at
    t.current_version_id = version.id
    t.current_stage_id = None
    t.returned_feedback = None
    origin_card(
        db,
        p,
        t,
        body=f"{key_for(db, t)} accepted as v{version.number}.",
        meta={"type": "status", "status": "accepted", "version": version.number, "version_id": version.id},
    )
    payload = {
        "ttp_report": ttp_payload(db, t),
        "version": {"id": version.id, "number": version.number, "tlp": version.tlp},
    }
    emit(db, org.id, "version.accepted", payload, workspace_id=t.workspace_id)
    audit(
        db,
        p,
        "version.accepted",
        target_type="version",
        target_id=version.id,
        ttp_report_id=t.id,
        number=version.number,
    )
    publish_version(db, version)
    notify(db, t, "status")
