"""Systems people add and edit by hand: validation of each editable field, band locks, subnets,
and shared hosts."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.principal import Principal
from .inventory import refresh_map
from .models import BANDS, DEVICE_TYPES, SYSTEM_KINDS, EnvSubnet, IdentifierType, System, SystemKind, SystemSource
from .systems import SystemConflict, add_identifier, classify_system, create_system, find_system, set_runs_on

MAX_LABEL_CHARS: Final = 300
# Fields whose presence in a request matters even when null (null clears them).
SUBNET_FIELD: Final = "subnet_id"
RUNS_ON_FIELD: Final = "runs_on_id"
# Free-text fields a person may edit, and the most characters each keeps.
TEXT_FIELD_LIMITS: Final[Mapping[str, int]] = {"role": 200, "owner": 200, "criticality": 200, "notes": 2000}


def _set_kind_and_device(s: System, data: Mapping[str, Any]) -> None:
    if data.get("kind"):
        if data["kind"] not in SYSTEM_KINDS:
            raise HTTPException(422, f"The system kind must be one of {', '.join(SYSTEM_KINDS)}")
        s.kind = data["kind"]
    if data.get("device_type") is not None:
        if data["device_type"] and data["device_type"] not in DEVICE_TYPES:
            raise HTTPException(422, "That is not a device type BlueMeld knows; pick one from the list")
        s.device_type = data["device_type"]


def _set_text(s: System, data: Mapping[str, Any]) -> None:
    for k, limit in TEXT_FIELD_LIMITS.items():
        if data.get(k) is not None:
            setattr(s, k, str(data[k])[:limit])


def _set_band(db: Session, p: Principal, s: System, data: Mapping[str, Any]) -> None:
    """A band a person sets is locked; unlocking it lets the subnets and addresses decide again, now."""
    if data.get("band"):
        if data["band"] not in BANDS:
            raise HTTPException(422, "The band must be red, grey or blue")
        s.band = data["band"]
        s.band_locked = True
        audit(db, p, "system.reclassified", target_type="system", target_id=s.id, band=s.band)
    if data.get("band_locked") is not None:
        was_locked = s.band_locked
        s.band_locked = bool(data["band_locked"])
        if was_locked and not s.band_locked and not data.get("band"):
            classify_system(db, s)
            audit(db, p, "system.band_unlocked", target_type="system", target_id=s.id, band=s.band)


def _set_subnet(db: Session, s: System, data: Mapping[str, Any]) -> None:
    """Put the system in the subnet the request names (null: none), then re-band it now as a subnet
    change would (`systems.classify_system`), so the next re-band keeps the result: a subnet that
    holds one of its addresses wins over the one named, a hand-set band stays, and a system a blue
    system was merged into stays blue; otherwise it takes the subnet's band."""
    if SUBNET_FIELD not in data:
        return
    subnet_id = data[SUBNET_FIELD] or None
    if subnet_id is not None:
        sub = db.get(EnvSubnet, subnet_id)
        if not sub or sub.workspace_id != s.workspace_id:
            raise HTTPException(422, "That subnet is not in this workspace")
    s.subnet_id = subnet_id
    classify_system(db, s)


def edit_system(db: Session, p: Principal, s: System, data: Mapping[str, Any]) -> None:
    """Apply the fields a request sent (absent ones are untouched; see `routes.systems.SystemIn`).

    Raises:
        HTTPException: 422 for an unknown kind, device type, band, subnet, or host, or a host that
            runs on this system.
    """
    if data.get("label"):
        s.label = data["label"].strip()[:MAX_LABEL_CHARS]
    _set_kind_and_device(s, data)
    _set_text(s, data)
    _set_band(db, p, s, data)
    _set_subnet(db, s, data)
    if RUNS_ON_FIELD in data:
        set_runs_on(db, s, data[RUNS_ON_FIELD])


def _identifier_type(i: Mapping[str, Any]) -> str:
    return i.get("type") or IdentifierType.HOST


def _named_identifiers(data: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    """The request's identifiers that have a value."""
    return [i for i in data.get("identifiers", []) if (i.get("value") or "").strip()]


def _refuse_taken(db: Session, ws_id: str, idents: Sequence[Mapping[str, Any]]) -> None:
    """Adding an identifier another system owns is a 409 that offers the merge."""
    for i in idents:
        found = find_system(db, ws_id, _identifier_type(i), i["value"])
        if found:
            raise SystemConflict(found, i["value"])


def add_system(db: Session, p: Principal, ws_id: str, data: Mapping[str, Any]) -> System:
    """A system a person adds, named by `label` or its first identifier. With no identifiers and
    no band it is the team's own machine (blue).

    Raises:
        HTTPException: 422 with neither a name nor an identifier, or a bad field.
        SystemConflict: 409 when an identifier already names another system (the UI offers the merge).
    """
    idents = _named_identifiers(data)
    label = (data.get("label") or (idents[0]["value"] if idents else "")).strip()
    if not label:
        raise HTTPException(422, "Give the system a name or an identifier")
    _refuse_taken(db, ws_id, idents)
    s = create_system(db, ws_id, label, source=SystemSource.INVESTIGATOR, p=p, kind=SystemKind.HOST)
    for i in idents:
        add_identifier(db, s, _identifier_type(i), i["value"], p=p)
    edit_system(db, p, s, data)
    classify_system(db, s)  # a system without identifiers is named by its label: blue
    refresh_map(db, ws_id)
    audit(db, p, "system.created", target_type="system", target_id=s.id, label=s.label)
    return s
