"""COP systems and the identifiers that name them, and the organization's network model.

`network_model` decides what a link between a team's system and a COP system means: in
`separate_enclaves` a linked system is a copy and nothing propagates; in `shared_network` it is
the same machine (see `propagation.py`).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Organization
from ..environment.matching import NAME_TYPES, name_variants
from ..observables import taxonomy as tx
from ..observables import validation
from ..observables.internal_names import org_internal_domains
from .models import CopIdentifier, CopSystem, NetworkModel

# The fields a team's system takes from its COP system on import (and that a diff compares).
SYNCED_FIELDS: Final = ("label", "kind", "device_type", "band", "role", "owner", "criticality")
NETWORK_MODEL_SETTING: Final = "network_model"


def network_model(org: Organization) -> str:
    """The organization's `NetworkModel` (separate enclaves unless it chose a shared network)."""
    model = org.setting(NETWORK_MODEL_SETTING, NetworkModel.SEPARATE_ENCLAVES)
    return model if isinstance(model, str) else NetworkModel.SEPARATE_ENCLAVES


def is_shared_network(org: Organization) -> bool:
    """Whether a team's system and its COP system are one machine, so changes propagate."""
    return network_model(org) == NetworkModel.SHARED_NETWORK


def cop_identifiers(db: Session, cop_ids: list[str]) -> dict[str, list[CopIdentifier]]:
    """Each COP system's identifiers, by type and value."""
    out: dict[str, list[CopIdentifier]] = defaultdict(list)
    if cop_ids:
        for i in db.scalars(
            select(CopIdentifier)
            .where(CopIdentifier.cop_system_id.in_(cop_ids))
            .order_by(CopIdentifier.type, CopIdentifier.value, CopIdentifier.id)
        ).all():
            out[i.cop_system_id].append(i)
    return out


def _variants(type_: str, value: str, internal: Sequence[str] = ()) -> list[tuple[str, str]]:
    """Host names and domains match each other, and a machine's FQDN its short name, as a team's
    systems match them (`environment.matching.name_variants`)."""
    if type_ not in NAME_TYPES:
        return [(type_, tx.normalize(type_, value))]
    return name_variants(type_, value, internal)


def find_cop(db: Session, org_id: str, type_: str, value: str) -> CopSystem | None:
    """The live (not retired) COP system an identifier names, if any."""
    internal = org_internal_domains(db.get(Organization, org_id))
    for t, v in _variants(type_, value, internal):
        row = db.scalar(
            select(CopIdentifier).where(
                CopIdentifier.org_id == org_id, CopIdentifier.type == t, CopIdentifier.value == v
            )
        )
        if row:
            s = db.get(CopSystem, row.cop_system_id)
            if s and not s.retired:
                return s
    return None


def add_cop_identifier(db: Session, s: CopSystem, type_: str, value: str) -> None:
    """Name a COP system by an identifier; one that named a retired system moves over.

    Raises:
        HTTPException: 422 for a malformed value (an IP that is no address or CIDR range:
            `observables.validation`); 409 when it already names another live COP system.
    """
    problem = validation.invalid_value(type_, value)
    if problem is not None:
        raise HTTPException(422, problem)
    v = tx.normalize(type_, value)
    existing = db.scalar(
        select(CopIdentifier).where(
            CopIdentifier.org_id == s.org_id, CopIdentifier.type == type_, CopIdentifier.value == v
        )
    )
    if existing:
        if existing.cop_system_id != s.id:
            other = db.get(CopSystem, existing.cop_system_id)
            if other and not other.retired:
                raise HTTPException(
                    409,
                    {
                        "message": f"{v} already names {other.label} in the COP",
                        "cop_system": {"id": other.id, "label": other.label},
                    },
                )
            existing.cop_system_id = s.id
        return
    db.add(CopIdentifier(org_id=s.org_id, cop_system_id=s.id, type=type_, value=v))
    db.flush()


def cop_system(db: Session, cop_id: str) -> CopSystem:
    """A COP system that a link or identifier points at (they are retired, never deleted)."""
    cop = db.get(CopSystem, cop_id)
    assert cop is not None  # nosec B101  # COP systems are retired, never deleted
    return cop
