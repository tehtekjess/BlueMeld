"""COP v0: the exercise network as the Fusion cell's common operating picture, released to both
teams and imported by each."""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from ...cop import build as cop_build
from ...cop import identifiers as cop_identifiers
from ...cop import imports as cop_imports
from ...cop import releases as cop_releases
from ...cop.models import CopEdge, CopSystem
from .common import Demo, found
from .environment import ENV, VIRTUAL_MACHINES, VM_HOST


def seed_cop(db: Session, demo: Demo) -> None:
    """Build COP v0 from the CMDB, with the trust and network links, then release and import it."""
    ian = demo.people["ian"]
    cop_build.apply_cop_proposal(db, ian, _cmdb_proposal())
    db.add(
        CopEdge(
            org_id=demo.org.id,
            from_id=_cop_host(db, demo, "FS-01").id,
            to_id=_cop_host(db, demo, "DC-01").id,
            kind="trust",
            label="domain member",
        )
    )
    for a, b in ENV["links"]:
        db.add(
            CopEdge(
                org_id=demo.org.id,
                from_id=_cop_host(db, demo, a).id,
                to_id=_cop_host(db, demo, b).id,
                kind="link",
                label="",
            )
        )
    db.flush()
    cop_v0 = cop_releases.release(
        db,
        ian,
        demo.org,
        {
            "title": "COP v0: the exercise network",
            "note": "The initial blue-space map, released at the start of the exercise.",
            "layers": ["baseline"],
            "tlp": "AMBER",
            "workspace_ids": [w.id for w in demo.ws.values()],
        },
    )
    cop_imports.import_release(db, demo.people["lee"], demo.ws["blue-1"].id, cop_v0, data={"all": True})
    cop_imports.import_release(db, demo.people["bob"], demo.ws["blue-2"].id, cop_v0, data={"all": True})


def _cmdb_proposal() -> dict[str, Any]:
    """The exercise network as a CMDB CSV import proposes it."""
    return {
        "hosts": [
            {
                "hostname": hn,
                "ip": ip,
                "role": role,
                "subnet": cidr,
                "owner": owner,
                "criticality": crit,
                "device_type": ENV["devices"].get(hn, ""),
                "runs_on": VM_HOST if hn in VIRTUAL_MACHINES else "",
            }
            for hn, ip, role, cidr, owner, crit in ENV["assets"]
        ],
        "subnets": [{"cidr": c, "name": n} for c, n in ENV["subnets"]],
        "links": [],
        "source": "csv",
    }


def _cop_host(db: Session, demo: Demo, hostname: str) -> CopSystem:
    return found(cop_identifiers.find_cop(db, demo.org.id, "host", hostname), f"the COP system {hostname}")
