"""The plain environment rows (subnets, services, trusts, baselines): which fields each takes,
their validation, and listing, creating, editing, and deleting them in a workspace. A subnet
change re-bands the map. A subnet's space is its `band`; the `is_blue` flag it replaced is still
read from a request that sends no band."""

from __future__ import annotations

import ipaddress
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final, Protocol

from fastapi import HTTPException
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import Select, select, update
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.principal import Principal
from ..core.scoping import not_found
from .inventory import refresh_map
from .mapping import is_blue_space
from .models import Band, EdgeKind, EnvBaseline, EnvRowKind, EnvService, EnvSubnet, IdentifierType, System, SystemEdge
from .systems import get_in_workspace, identifiers
from .views import Tabled

# Request fields that name a system of the workspace.
SYSTEM_FIELDS: Final = ("system_id", "from_system_id", "to_system_id")
# A subnet's space, and the flag it replaced (0012_subnet_band), which responses still carry read-only.
BAND: Final = "band"
IS_BLUE: Final = "is_blue"


class EnvRow(Tabled, Protocol):
    """A row the generic environment routes manage: a subnet, service, trust, or baseline."""

    id: str
    workspace_id: str

    def __init__(self, **kw: Any) -> None: ...


# The longest values the columns hold (models.py).
NAME_CHARS: Final = 200
PORT_CHARS: Final = 40
LABEL_CHARS: Final = 120


class RowIn(BaseModel):
    """The fields a request may set on a row of one kind. A field left out is blank, as the form
    sends it, and fields of other kinds are ignored."""

    model_config = ConfigDict(extra="ignore")


class SubnetIn(RowIn):
    """A subnet: its CIDR (checked and normalized by `_validate`) and its space. `is_blue`, the flag
    `band` replaced, is read by `_band_from_is_blue` and never stored."""

    cidr: str = ""
    name: str = Field("", max_length=NAME_CHARS)
    band: Band = Band.BLUE
    is_blue: bool | None = None
    notes: str = ""


class ServiceIn(RowIn):
    """A service, optionally on one system."""

    name: str = Field("", max_length=NAME_CHARS)
    system_id: str | None = None
    port: str = Field("", max_length=PORT_CHARS)
    notes: str = ""


class TrustIn(RowIn):
    """A trust between two systems (`_validate` requires both)."""

    from_system_id: str | None = None
    to_system_id: str | None = None
    label: str = Field("", max_length=LABEL_CHARS)
    notes: str = ""


class BaselineIn(RowIn):
    """What normal looks like, for the workspace or for one system."""

    system_id: str | None = None
    text: str = ""


# Each kind's model and the fields a request may set.
KINDS: dict[str, tuple[type[EnvRow], type[RowIn]]] = {
    EnvRowKind.SUBNETS: (EnvSubnet, SubnetIn),
    EnvRowKind.SERVICES: (EnvService, ServiceIn),
    EnvRowKind.TRUSTS: (SystemEdge, TrustIn),
    EnvRowKind.BASELINES: (EnvBaseline, BaselineIn),
}


def require_kind(kind: str) -> None:
    """Raise a 404 for a kind of row the environment does not have."""
    if kind not in KINDS:
        raise not_found()


def _fields(kind: str, body: Mapping[str, Any], *, sent_only: bool, band_now: str | None = None) -> dict[str, Any]:
    """The request's fields for a row of `kind`, checked for type and length (422 as for any body
    that fails validation); with `sent_only`, only those the request sent. A subnet's `is_blue` is
    read by `_band_from_is_blue`, against `band_now`, the band of the subnet being edited."""
    try:
        row = KINDS[kind][1].model_validate(body)
    except ValidationError as e:
        raise RequestValidationError([{**err, "loc": ("body", *err["loc"])} for err in e.errors()]) from e
    data = row.model_dump(include=set(body) if sent_only else None)
    if kind != EnvRowKind.SUBNETS:
        return data
    return _band_from_is_blue(data, band_sent=BAND in body, band_now=band_now)


def _band_from_is_blue(data: dict[str, Any], *, band_sent: bool, band_now: str | None) -> dict[str, Any]:
    """A subnet's fields without the `is_blue` flag, which responses carry read-only: a request that
    sends a band ignores it. Sent alone, it is read as the band only where it disagrees with the
    subnet's band now (`band_now`; None for a new subnet): true makes a red or grey subnet blue, and
    false makes a blue one grey and leaves a red or grey one as it is."""
    is_blue = data.pop(IS_BLUE, None)
    if is_blue is None or band_sent:
        return data
    if band_now is not None and is_blue_space(band_now) == is_blue:
        return data
    return {**data, BAND: Band.BLUE if is_blue else Band.GREY}


def _validate(kind: str, data: dict[str, Any], ws_id: str, db: Session) -> dict[str, Any]:
    """`data` with its CIDR normalized, after checking the systems it names are in the workspace."""
    if kind == EnvRowKind.SUBNETS:
        try:
            data["cidr"] = str(ipaddress.ip_network((data.get("cidr") or "").strip(), strict=False))
        except ValueError as e:
            raise HTTPException(422, "The subnet must be a network in CIDR form, such as 10.0.0.0/24") from e
    for fk in SYSTEM_FIELDS:
        if data.get(fk):
            get_in_workspace(db, ws_id, data[fk])
    if kind == EnvRowKind.TRUSTS and not (data.get("from_system_id") and data.get("to_system_id")):
        raise HTTPException(422, "A trust needs two systems")
    return data


def _holds(net: ipaddress.IPv4Network | ipaddress.IPv6Network, value: str) -> bool:
    """Whether the address or range `value` lies in `net`; False for a value that is neither."""
    try:
        inner = ipaddress.ip_network(value, strict=False)
    except ValueError:
        return False
    return inner.version == net.version and inner.subnet_of(net)  # type: ignore[arg-type]  # same version


def _release_misfits(db: Session, ws_id: str, subnet: EnvSubnet) -> None:
    """After a subnet's CIDR changed, take out of it the systems none of whose addresses it holds
    now; the re-band puts them in another subnet that does, if any. A system without an address
    stays where a person put it."""
    net = ipaddress.ip_network(subnet.cidr, strict=False)
    members = db.scalars(select(System).where(System.workspace_id == ws_id, System.subnet_id == subnet.id)).all()
    idents = identifiers(db, [s.id for s in members])
    for s in members:
        ips = [o.value for o in idents.get(s.id, []) if o.type == IdentifierType.IP]
        if ips and not any(_holds(net, ip) for ip in ips):
            s.subnet_id = None


def query(kind: str, ws_id: str) -> Select[tuple[EnvRow]]:
    """The workspace's rows of one kind, oldest first (trusts are the trust edges, not diagram
    links)."""
    model, _ = KINDS[kind]
    q = select(model).filter_by(workspace_id=ws_id).order_by(model.__table__.c.id)
    if kind == EnvRowKind.TRUSTS:
        q = q.where(SystemEdge.kind == EdgeKind.TRUST)
    return q


def _get(db: Session, kind: str, ws_id: str, obj_id: str) -> EnvRow:
    """A row of this kind in the workspace; a diagram link is not a trust (404)."""
    model, _ = KINDS[kind]
    obj = db.get(model, obj_id)
    if not obj or obj.workspace_id != ws_id:
        raise not_found()
    if kind == EnvRowKind.TRUSTS and isinstance(obj, SystemEdge) and obj.kind != EdgeKind.TRUST:
        raise not_found()
    return obj


@dataclass(frozen=True)
class WorkspaceRows:
    """The plain environment rows of one workspace, as one person edits them; the caller commits.

    A row outside the workspace is a 404. A bad CIDR, a system of another workspace, or a trust
    without two systems is a 422.
    """

    db: Session
    p: Principal
    ws_id: str

    def create(self, kind: str, body: Mapping[str, Any]) -> EnvRow:
        """Add a row from the request's fields of its kind (others are ignored)."""
        model, _ = KINDS[kind]
        data = _validate(kind, _fields(kind, body, sent_only=False), self.ws_id, self.db)
        if kind == EnvRowKind.TRUSTS:
            data["kind"] = EdgeKind.TRUST
        obj = model(workspace_id=self.ws_id, **data)
        self.db.add(obj)
        self.db.flush()
        if kind == EnvRowKind.SUBNETS:
            refresh_map(self.db, self.ws_id)
        audit(self.db, self.p, f"environment.{kind}.created", target_type=kind, target_id=obj.id)
        return obj

    def update(self, kind: str, obj_id: str, body: Mapping[str, Any]) -> EnvRow:
        """Change the fields the request sent; the others keep their values."""
        obj = _get(self.db, kind, self.ws_id, obj_id)
        settable = KINDS[kind][1].model_fields
        current = {c.name: getattr(obj, c.name) for c in obj.__table__.columns if c.name in settable}
        sent = _fields(kind, body, sent_only=True, band_now=current.get(BAND))
        data = _validate(kind, {**current, **sent}, self.ws_id, self.db)
        for k, v in data.items():
            setattr(obj, k, v)
        if isinstance(obj, EnvSubnet):
            if data["cidr"] != current["cidr"]:
                _release_misfits(self.db, self.ws_id, obj)
            refresh_map(self.db, self.ws_id)
        audit(self.db, self.p, f"environment.{kind}.updated", target_type=kind, target_id=obj.id)
        return obj

    def delete(self, kind: str, obj_id: str) -> None:
        """Delete a row. A deleted subnet's systems leave it, and the re-band puts them in another
        subnet that holds their address, if any."""
        obj = _get(self.db, kind, self.ws_id, obj_id)
        self.db.delete(obj)
        if kind == EnvRowKind.SUBNETS:
            self.db.execute(
                update(System)
                .where(System.workspace_id == self.ws_id, System.subnet_id == obj_id)
                .values(subnet_id=None)
            )
            self.db.flush()
            refresh_map(self.db, self.ws_id)
        audit(self.db, self.p, f"environment.{kind}.deleted", target_type=kind, target_id=obj_id)
