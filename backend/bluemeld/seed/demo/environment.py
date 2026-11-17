"""The exercise network each blue team starts with: subnets, hosts and network devices, the VMs on
the shared hypervisor, what is normal for some hosts, and the two attacker addresses Blue team 1
has already marked red."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ...environment import systems as sysx
from ...environment.inventory import refresh_map
from ...environment.models import Band, EnvBaseline, EnvService, EnvSubnet, System, SystemEdge
from .common import Demo

AssetRow = tuple[str, str, str, str, str, str]  # (hostname, ip, role, subnet cidr, owner, criticality)


class Environment(TypedDict):
    """The exercise network each blue team starts with."""

    subnets: list[tuple[str, str]]  # (cidr, name)
    assets: list[AssetRow]
    devices: dict[str, str]  # hostname -> device type
    links: list[tuple[str, str]]  # (hostname, hostname)
    baselines: list[tuple[str, str]]  # (hostname, what is normal for it)


ENV: Final[Environment] = {
    "subnets": [
        ("10.4.1.0/24", "Servers"),
        ("10.4.2.0/24", "Finance workstations"),
        ("10.4.3.0/24", "Staff workstations"),
        ("10.4.0.0/24", "DMZ"),
        ("10.4.254.0/24", "Network core"),
    ],
    "assets": [
        ("DC-01", "10.4.1.5", "Domain controller", "10.4.1.0/24", "IT", "critical"),
        ("FS-01", "10.4.1.10", "File server (finance share)", "10.4.1.0/24", "IT", "high"),
        ("ESX-01", "10.4.0.30", "VMware host (DMZ web tier)", "10.4.0.0/24", "IT", "high"),
        ("MAIL-01", "10.4.0.25", "Mail gateway", "10.4.0.0/24", "IT", "high"),
        ("WEB-01", "10.4.0.20", "Public web server", "10.4.0.0/24", "Marketing", "medium"),
        ("WEB-02", "10.4.0.21", "Public web server (standby)", "10.4.0.0/24", "Marketing", "medium"),
        ("WKS-FIN-07", "10.4.2.17", "Finance workstation (accounts payable)", "10.4.2.0/24", "Finance", "medium"),
        ("WKS-FIN-03", "10.4.2.13", "Finance workstation", "10.4.2.0/24", "Finance", "medium"),
        ("WKS-HR-02", "10.4.3.22", "HR workstation", "10.4.3.0/24", "HR", "medium"),
        ("WKS-OPS-11", "10.4.3.41", "Operations workstation", "10.4.3.0/24", "Operations", "low"),
        ("VPN-GW", "10.4.0.5", "VPN gateway", "10.4.0.0/24", "IT", "high"),
        ("EDGE-RTR-01", "10.4.254.1", "Internet edge router", "10.4.254.0/24", "IT", "critical"),
        ("FW-01", "10.4.254.2", "Perimeter firewall", "10.4.254.0/24", "IT", "critical"),
        ("CORE-SW-01", "10.4.254.10", "Core switch", "10.4.254.0/24", "IT", "high"),
        ("WAP-FIN-01", "10.4.2.250", "Wireless access point (finance floor)", "10.4.2.0/24", "IT", "low"),
    ],
    # the CMDB's device class; the rest the map infers from the role and name
    "devices": {
        "EDGE-RTR-01": "router",
        "FW-01": "firewall",
        "CORE-SW-01": "switch",
        "WAP-FIN-01": "access_point",
        "VPN-GW": "vpn",
    },
    "links": [("EDGE-RTR-01", "FW-01"), ("FW-01", "CORE-SW-01"), ("FW-01", "VPN-GW"), ("CORE-SW-01", "WAP-FIN-01")],
    "baselines": [
        ("WKS-FIN-07", "Talks to FS-01, MAIL-01, and the proxy; no direct internet egress except through the proxy."),
        ("FS-01", "Accepts SMB from finance workstations; never initiates outbound internet connections."),
        ("DC-01", "Only IT admin accounts log on interactively."),
    ],
}

VPN_GATEWAY: Final = "VPN-GW"  # the CMDB lists it as a device; on the map it is a host
VM_HOST: Final = "ESX-01"
VIRTUAL_MACHINES: Final = ("WEB-01", "WEB-02")  # guests of VM_HOST
RED_ADDRESSES: Final = ("203.0.113.44", "198.51.100.23")  # Blue team 1's C2 and exfiltration servers


def seed_networks(db: Session, demo: Demo) -> None:
    """Both teams' networks, and the addresses Blue team 1 already knows are the attacker's."""
    environment(db, demo.ws["blue-1"].id)
    environment(db, demo.ws["blue-2"].id)
    for address in RED_ADDRESSES:
        sy = sysx.resolve_system(db, demo.ws["blue-1"].id, "ip", address, source="seed")
        sy.band = "red"
        sy.band_locked = True


def environment(db: Session, ws_id: str) -> dict[str, System]:
    """One team's copy of the exercise network; returns its systems by hostname."""
    subnets = _subnets(db, ws_id)
    systems = {asset[0]: _system(db, ws_id, asset, subnets) for asset in ENV["assets"]}
    for vm in VIRTUAL_MACHINES:
        sysx.set_runs_on(db, systems[vm], systems[VM_HOST].id)
    for hn, text in ENV["baselines"]:
        db.add(EnvBaseline(workspace_id=ws_id, system_id=systems[hn].id, text=text))
    db.add(EnvService(workspace_id=ws_id, name="Finance share", system_id=systems["FS-01"].id, port="445"))
    db.add(
        SystemEdge(
            workspace_id=ws_id,
            from_system_id=systems["FS-01"].id,
            to_system_id=systems["DC-01"].id,
            kind="trust",
            label="domain member",
        )
    )
    for a, b in ENV["links"]:
        db.add(
            SystemEdge(
                workspace_id=ws_id, from_system_id=systems[a].id, to_system_id=systems[b].id, kind="link", label=""
            )
        )
    refresh_map(db, ws_id)
    return systems


def _subnets(db: Session, ws_id: str) -> dict[str, EnvSubnet]:
    subs: dict[str, EnvSubnet] = {}
    for cidr, name in ENV["subnets"]:
        s = EnvSubnet(workspace_id=ws_id, cidr=cidr, name=name, band=Band.BLUE)
        db.add(s)
        db.flush()
        subs[cidr] = s
    return subs


def _system(db: Session, ws_id: str, asset: AssetRow, subnets: Mapping[str, EnvSubnet]) -> System:
    """A blue system for one CMDB row (hostname first), named by its hostname and address."""
    hn, ip, role, cidr, owner, crit = asset
    sy = sysx.create_system(
        db,
        ws_id,
        hn,
        source="staff",
        kind="network_device" if hn in ENV["devices"] and hn != VPN_GATEWAY else "host",
        device_type=ENV["devices"].get(hn, ""),
        role=role,
        owner=owner,
        criticality=crit,
        subnet_id=subnets[cidr].id,
        band="blue",
    )
    sysx.add_identifier(db, sy, "host", hn)
    sysx.add_identifier(db, sy, "ip", ip)
    return sy
