"""A machine's short name (`SRV-STU-APP-01`) matched to the system an inventory names by its FQDN
(`srv-stu-app-01.campus.northgate.test`), when the FQDN is under an internal TLD or one of the
organization's internal domains (SPEC 3.11, 4.5). `matching.name_variants` matches the other way,
an FQDN to a system named by its short name.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Sequence

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..observables import taxonomy as tx
from ..observables.internal_names import workspace_internal_domains
from ..observables.models import Observable
from ..observables.taxonomy import LABEL_SEP
from .matching import NAME_TYPES
from .models import IdentifierType, SystemIdentifier


def _short_names(names: Collection[str]) -> set[str]:
    """The names that are short names (no dot), in upper case."""
    return {n.upper() for n in names if n and LABEL_SEP not in n}


def _by_short_name(
    rows: Iterable[tuple[str, str]], shorts: set[str], internal_domains: Sequence[str]
) -> dict[str, set[str]]:
    """The systems of the (system id, FQDN) rows, by their FQDN's short name, for the internal FQDNs
    among them."""
    out: dict[str, set[str]] = defaultdict(set)
    for system_id, fqdn in rows:
        short = fqdn.split(LABEL_SEP, 1)[0].upper()
        if short in shorts and tx.is_internal_name(fqdn, internal_domains):
            out[short].add(system_id)
    return out


def fqdn_systems(
    db: Session, ws_id: str, short_names: Collection[str], internal_domains: Sequence[str]
) -> dict[str, set[str]]:
    """For each short name (upper case), the systems whose host identifier is an internal FQDN that
    starts with it; one query."""
    shorts = _short_names(short_names)
    if not shorts:
        return {}
    rows = db.execute(
        select(SystemIdentifier.system_id, Observable.value)
        .join(Observable, Observable.id == SystemIdentifier.observable_id)
        .where(
            Observable.workspace_id == ws_id,
            Observable.type == IdentifierType.HOST,
            or_(*(Observable.value.startswith(f"{s.lower()}{LABEL_SEP}", autoescape=True) for s in shorts)),
        )
    ).tuples()
    return _by_short_name(rows, shorts, internal_domains)


def only_fqdn_system(db: Session, ws_id: str, short_name: str, internal_domains: Sequence[str]) -> str | None:
    """The one system an internal FQDN with this short name identifies; None when none does, or
    when several do (the short name can't say which)."""
    found = fqdn_systems(db, ws_id, [short_name], internal_domains).get(short_name.upper(), set())
    return next(iter(found)) if len(found) == 1 else None


def internal_fqdn_system_id(db: Session, ws_id: str, type_: str, value: str) -> str | None:
    """For a host name or domain with no dot, the one system an internal FQDN starting with it names
    (`only_fqdn_system`), the organization's internal domains read for the workspace."""
    if type_ not in NAME_TYPES or LABEL_SEP in value:
        return None
    return only_fqdn_system(db, ws_id, value, workspace_internal_domains(db, ws_id))
