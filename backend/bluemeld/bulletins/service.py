"""Bulletin rules: drafting (by hand, or from TTP reports' techniques and vetted IOCs), editing a
draft, releasing it now or on a schedule, delivering it to workspaces, and starting a hunt from a
delivered bulletin. Callers commit."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Investigation, InvestigationStatus
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import TLP, TLP_LEVELS, UNKNOWN_TLP_MESSAGE, AccessMode, ApiScope, Workspace
from ..core.principal import Principal
from ..core.scoping import get_ttp_report, not_found, require, require_scope
from ..db import utcnow
from ..integrations.outbox import emit
from ..observables import validation
from ..observables.models import IocState, Observable
from ..realtime import publish
from ..serialize import iso
from ..ttp.models import TTPReport, TTPReportObservable
from .models import Bulletin, BulletinSource, BulletinStatus, BulletinWorkspace

# Text fields a draft edit sets as given (the title is trimmed and required, see `_apply_content`).
TEXT_FIELDS: Final = ("body", "what_to_look_for", "target_class", "source_note")
# How far a merged board is followed to the board it was merged into.
MAX_MERGE_HOPS: Final = 10
DRAFTED_FROM_REPORTS_TLP: Final = TLP.AMBER
TITLE_REQUIRED: Final = "A title is required"


def can_draft(p: Principal) -> bool:
    """The Intel cell drafts bulletins, and so may a fusion app holding `bulletins:draft`."""
    return p.is_intel or (p.is_client and ApiScope.BULLETINS_DRAFT in p.scopes)


def get_bulletin(db: Session, p: Principal, bul_id: str) -> Bulletin:
    """One of the organization's bulletins (404 otherwise)."""
    b = db.get(Bulletin, bul_id)
    if not b or b.org_id != p.org_id:
        raise not_found("The bulletin was not found")
    return b


# ---- drafting -----------------------------------------------------------------------------


def _released_indicator(i: Mapping[str, Any]) -> dict[str, Any]:
    """An indicator as the bulletin keeps it.

    Raises:
        HTTPException: 422 for a value its type can't hold (an IP that is no address or CIDR range:
            `observables.validation`).
    """
    kind, value = i.get("type") or i.get("kind"), i.get("value")
    problem = validation.invalid_value(kind, value) if isinstance(kind, str) and isinstance(value, str) else None
    if problem is not None:
        raise HTTPException(422, problem)
    return {
        "type": kind,
        "subtype": i.get("subtype"),
        "value": i.get("value"),
        "note": i.get("note", ""),
    }


def _apply_content(b: Bulletin, data: Mapping[str, Any]) -> None:
    """The fields an edit sent, as given; the title is trimmed and stays required (422 when it is emptied)."""
    if data.get("title") is not None:
        if not data["title"].strip():
            raise HTTPException(422, TITLE_REQUIRED)
        b.title = data["title"].strip()
    for k in TEXT_FIELDS:
        if data.get(k) is not None:
            setattr(b, k, data[k])
    if data.get("technique_ids") is not None:
        b.technique_ids = [t.upper() for t in data["technique_ids"]]
    if data.get("indicators") is not None:
        b.released_indicators_json = [_released_indicator(i) for i in data["indicators"] if i.get("value")]


def _apply_release(db: Session, p: Principal, b: Bulletin, data: Mapping[str, Any]) -> None:
    if data.get("tlp"):
        if data["tlp"] not in TLP_LEVELS:
            raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
        b.tlp = data["tlp"]
    if data.get("all_workspaces") is not None:
        b.all_workspaces = data["all_workspaces"]
    if data.get("workspace_ids") is not None:
        valid = {w.id for w in db.scalars(select(Workspace).where(Workspace.org_id == p.org_id)).all()}
        b.workspace_ids = [w for w in data["workspace_ids"] if w in valid]


def _apply_sources(db: Session, p: Principal, b: Bulletin, data: Mapping[str, Any]) -> None:
    if data.get("name_source") is not None:
        require(p.is_intel_lead, "Only the Intel lead can name the source")
        b.name_source = data["name_source"]
    if data.get("source_ttp_report_ids") is not None:
        require(p.is_intel, "Only the Intel cell can do this")
        for s in db.scalars(select(BulletinSource).where(BulletinSource.bulletin_id == b.id)).all():
            db.delete(s)
        db.flush()
        for tid in data["source_ttp_report_ids"]:
            t = get_ttp_report(db, p, tid, AccessMode.INTEL)
            db.add(BulletinSource(bulletin_id=b.id, ttp_report_id=t.id))


def apply_changes(db: Session, p: Principal, b: Bulletin, data: Mapping[str, Any]) -> None:
    """Apply the fields an edit sent (`data` holds only those). Workspaces outside the
    organization are dropped.

    Raises:
        HTTPException: 422 for an unknown TLP; 403 when someone other than the Intel lead names
            the source, or someone outside the Intel cell sets the source reports.
    """
    _apply_content(b, data)
    _apply_release(db, p, b, data)
    _apply_sources(db, p, b, data)


def create_draft(db: Session, p: Principal, data: Mapping[str, Any]) -> Bulletin:
    """Draft a bulletin (the Intel cell, or a fusion app holding `bulletins:draft`). Raises 403
    for anyone else and 422 without a title."""
    require(can_draft(p), "Only the Intel cell can do this")
    if p.is_client:
        require_scope(p, ApiScope.BULLETINS_DRAFT)
    title = (data.get("title") or "").strip()
    if not title:
        raise HTTPException(422, TITLE_REQUIRED)
    b = Bulletin(org_id=p.org_id, title=title, created_by=p.id, created_by_kind=p.kind)
    db.add(b)
    db.flush()
    apply_changes(db, p, b, data)
    audit(db, p, "bulletin.drafted", target_type="bulletin", target_id=b.id)
    publish(db, "intel", "bulletins", bulletin_id=b.id)
    return b


def _vetted_iocs(db: Session, ttps: Sequence[TTPReport]) -> list[dict[str, str | None]]:
    """The reports' observables vetted as IOCs (never other observables), once each."""
    inds: list[dict[str, str | None]] = []
    seen: set[tuple[str, str]] = set()
    for t in ttps:
        for _, o in db.execute(
            select(TTPReportObservable, Observable)
            .join(Observable, Observable.id == TTPReportObservable.observable_id)
            .where(TTPReportObservable.ttp_report_id == t.id)
        ).all():
            if (
                o.ioc == IocState.YES
                and (o.type, o.value) not in seen
                and validation.invalid_value(o.type, o.value) is None
            ):
                seen.add((o.type, o.value))
                inds.append({"type": o.type, "subtype": o.subtype, "value": o.value, "note": o.ioc_note or ""})
    return inds


def draft_from_reports(db: Session, p: Principal, ttps: Sequence[TTPReport]) -> Bulletin:
    """Prefill a draft from TTP reports: their techniques and their vetted IOCs. Nothing names the
    source workspace; the reports are kept as the bulletin's (Intel-only) sources."""
    b = Bulletin(
        org_id=p.org_id,
        title=ttps[0].title if len(ttps) == 1 else f"Activity across {len(ttps)} reports",
        technique_ids=list(dict.fromkeys(t.attack_id for t in ttps if t.attack_id)),
        released_indicators_json=_vetted_iocs(db, ttps),
        tlp=DRAFTED_FROM_REPORTS_TLP,
        created_by=p.id,
    )
    db.add(b)
    db.flush()
    for t in ttps:
        db.add(BulletinSource(bulletin_id=b.id, ttp_report_id=t.id))
    audit(db, p, "bulletin.drafted", target_type="bulletin", target_id=b.id, sources=len(ttps))
    return b


def edit_draft(db: Session, p: Principal, b: Bulletin, data: Mapping[str, Any]) -> None:
    """Edit a draft or scheduled bulletin (see `apply_changes`). Raises 409 once it is published
    (also when it was published at the same instant: see `hold_unpublished`), 403 when a service
    account edits a draft it did not write, and 422 when the edit leaves a scheduled bulletin no
    workspace to go to (the worker would release it to no one)."""
    hold_unpublished(db, b)
    if b.status == BulletinStatus.PUBLISHED:
        raise HTTPException(409, "Published bulletins are immutable; compose a new one")
    if p.is_client and b.created_by != p.id:
        raise HTTPException(403, "Service accounts edit only their own drafts")
    apply_changes(db, p, b, data)
    if b.status == BulletinStatus.SCHEDULED:
        _require_workspaces(b)  # the caller does not commit a refused edit


def _require_workspaces(b: Bulletin) -> None:
    """Refuse to release (now or later) a bulletin that goes to no workspace.

    Raises:
        HTTPException: 422 when it is not for all workspaces and names none.
    """
    if not b.all_workspaces and not b.workspace_ids:
        raise HTTPException(422, "Pick the workspaces to release to")


def delete_draft(db: Session, p: Principal, b: Bulletin) -> None:
    """Delete a bulletin that is not published (409 otherwise, also when it was published at the
    same instant)."""
    hold_unpublished(db, b)
    if b.status == BulletinStatus.PUBLISHED:
        raise HTTPException(409, "Published bulletins cannot be deleted")
    bul_id = b.id
    db.delete(b)
    audit(db, p, "bulletin.deleted", target_type="bulletin", target_id=bul_id)


# ---- release and delivery -----------------------------------------------------------------


def hold_unpublished(db: Session, b: Bulletin) -> None:
    """Hold the bulletin for this request and read its status afresh (`core.locks`): an edit, a
    delete or a release that another person's release (or the worker's) published at the same
    instant then finds it published, so a published bulletin is never changed, deleted or
    published again."""
    lock_and_reload(db, b)


def release(db: Session, p: Principal, b: Bulletin, *, scheduled_for: datetime | None) -> None:
    """Publish a bulletin now, or schedule it for a future `scheduled_for` (the worker delivers it
    then). Raises 409 when it is already published (also when it was published at the same
    instant) and 422 when it names no workspaces."""
    hold_unpublished(db, b)
    if b.status == BulletinStatus.PUBLISHED:
        raise HTTPException(409, "This bulletin is already published")
    _require_workspaces(b)
    if scheduled_for and scheduled_for > utcnow():
        b.status = BulletinStatus.SCHEDULED
        b.scheduled_for = scheduled_for
        b.published_by = p.id
        audit(db, p, "bulletin.scheduled", target_type="bulletin", target_id=b.id, at=iso(scheduled_for))
    else:
        deliver(db, b, p)
        audit(db, p, "bulletin.published", target_type="bulletin", target_id=b.id)


def deliver(db: Session, b: Bulletin, p: Principal | None) -> int:
    """Release a bulletin now: deliver it to its workspaces (each once), mark it published (by `p`
    when a person releases it), and tell the workspaces, Management, the Intel cell, and the
    outbox. Returns how many workspaces got it for the first time: none when it was published
    meanwhile (the worker's round and a person's release at the same instant), which delivers
    nothing again."""
    hold_unpublished(db, b)
    if b.status == BulletinStatus.PUBLISHED:
        return 0
    ws_ids = (
        [w.id for w in db.scalars(select(Workspace).where(Workspace.org_id == b.org_id)).all()]
        if b.all_workspaces
        else list(b.workspace_ids or [])
    )
    n = 0
    for ws_id in ws_ids:
        if not db.get(BulletinWorkspace, (b.id, ws_id)):
            db.add(BulletinWorkspace(bulletin_id=b.id, workspace_id=ws_id))
            n += 1
        publish(db, f"ws:{ws_id}", "bulletin", bulletin_id=b.id)
    b.status = BulletinStatus.PUBLISHED
    b.published_at = utcnow()
    b.published_by = p.id if p and p.is_user else b.published_by
    # A scheduled bulletin's event is sent now, when the worker releases it (scheduling sends none).
    ref = {"id": b.id, "title": b.title, "tlp": b.tlp, "workspaces": len(ws_ids), "scheduled_for": iso(b.scheduled_for)}
    emit(db, b.org_id, "bulletin.published", {"bulletin": ref})
    publish(db, "mgmt", "bulletins", bulletin_id=b.id)
    publish(db, "intel", "bulletins", bulletin_id=b.id)
    return n


# ---- a hunt from a bulletin ---------------------------------------------------------------


def _follow_merges(db: Session, inv: Investigation, ws_id: str) -> Investigation:
    """A merged board: follow it to the board it was merged into, within the workspace."""
    for _ in range(MAX_MERGE_HOPS):
        if inv.status != InvestigationStatus.MERGED or not inv.merged_into_id:
            break
        nxt = db.get(Investigation, inv.merged_into_id)
        if nxt is None or nxt.workspace_id != ws_id:
            break
        inv = nxt
    return inv


def existing_hunt(db: Session, ws_id: str, b: Bulletin) -> Investigation | None:
    """The board already started from this bulletin in the workspace, if any (a unique index keeps
    it to one), followed through merges."""
    started = db.scalar(
        select(Investigation).where(Investigation.workspace_id == ws_id, Investigation.bulletin_id == b.id)
    )
    return _follow_merges(db, started, ws_id) if started is not None else None


def _indicator_line(i: Mapping[str, Any]) -> str:
    note = f" ({i['note']})" if i.get("note") else ""
    return f"- {i.get('type') or i.get('kind')}: {i.get('value')}{note}"


def first_note(b: Bulletin) -> str:
    """The first note on a hunt started from the bulletin: what to look for, and its indicators."""
    lines = [f"Started from {b.title}", "", b.what_to_look_for or b.body]
    if b.released_indicators_json:
        lines += ["", "Released indicators:"] + [_indicator_line(i) for i in b.released_indicators_json]
    return "\n".join(lines).strip()
