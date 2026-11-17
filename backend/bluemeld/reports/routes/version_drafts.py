"""The Intel lead's version draft: what the next version will say (management text, TLP, change
note, event descriptions, the evidence Management sees), its version check, a preview of its
replay, and the recall of a version that needs correction."""

from __future__ import annotations

from typing import Any, Final

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import Required, TypedDict

from ...core.audit import audit
from ...core.models import AccessMode
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_ttp_report, get_version, require
from ...db import get_db
from ...serialize import ser_version
from ...ttp import assemble as ttpx
from .. import console, pipeline
from ..keyframes import version_keyframes

router = APIRouter()

# The organization setting that overrides the replay's step window (seconds).
CLUSTER_WINDOW_SETTING: Final = "replay_cluster_window_s"


class EventDraftIn(TypedDict, total=False):
    """An event of the report: its description for Management (null clears it; left out, kept)."""

    id: Required[str]
    description_management: str | None


class EvidenceDraftIn(TypedDict, total=False):
    """An evidence item of the report: whether Management sees it (left out, kept)."""

    id: Required[str]
    management_visible: bool


class VersionDraftIn(BaseModel):
    """An edit of the version draft; a part left out stays as it is."""

    management_text: str | None = None
    tlp: str | None = None
    change_note: str | None = None
    events: list[EventDraftIn] | None = None
    evidence: list[EvidenceDraftIn] | None = None


@router.get("/intel/ttp-reports/{ttp_id}/version-draft")
def get_version_draft(
    ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Read the version draft. Any Intel member may read it (analysts see it read-only); reading
    computes the version check without storing it."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    return console.preview_version_draft(db, t)


@router.put("/intel/ttp-reports/{ttp_id}/version-draft")
def put_version_draft(
    ttp_id: str, body: VersionDraftIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Save the Intel lead's edit of the version draft, then run and store the version check;
    returns the draft as a read does, with the stored items' ids. When the save changes the team's
    live data (the management text, event descriptions, evidence marks), a card on the origin
    board tells the team."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL_LEAD)
    edits = console.save_version_draft(db, t, body)
    pipeline.tell_team_of_edits(db, p, t, edits)
    audit(db, p, "version_draft.updated", target_type="ttp_report", target_id=t.id)
    pipeline.notify(db, t, "ttp")
    db.commit()
    out = console.stored_version_draft(db, t)
    db.commit()
    return out


@router.get("/intel/ttp-reports/{ttp_id}/replay-preview")
def replay_preview(
    ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The replay the next version would have, as a draft, with the draft's TLP."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    org = org_of(db, p)
    snap = ttpx.snapshot(db, t)
    return version_keyframes(
        db,
        t.workspace_id,
        ttpx.items_from_snapshot(snap),
        scope={"kind": "ttp_report", "id": t.id},
        tlp=(t.version_draft or {}).get("tlp") or t.tlp,
        cluster_window_s=org.setting(CLUSTER_WINDOW_SETTING),
        evidence_captions=pipeline.management_evidence(db, snap),
        draft=True,
    )


class RecallIn(BaseModel):
    """Why the version is recalled; Management is told."""

    reason: str


@router.post("/intel/versions/{ver_id}/recall")
def recall(
    ver_id: str, body: RecallIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The Intel lead recalls a pending or accepted version that needs correction."""
    require(p.is_intel_lead, "Only the Intel lead can recall a version")
    ver = get_version(db, p, ver_id)
    pipeline.recall(db, p, org_of(db, p), ver, reason=body.reason)
    db.commit()
    return ser_version(ver)
