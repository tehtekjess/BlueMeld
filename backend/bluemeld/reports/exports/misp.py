"""MISP event export of a version: the TLP, technique, actor and tactic as tags, and each vetted
IOC that MISP has a type for as an attribute. The event is unpublished and stays in the
organization until a MISP user shares it."""

from __future__ import annotations

import json
import uuid
from collections.abc import Mapping
from typing import Any, Final

from ...observables import taxonomy as tx
from ..models import Version, VersionState
from .marking import NS, snapshot_of, vetted_iocs

MISP_CATEGORY: Final = {
    "ip": "Network activity",
    "domain": "Network activity",
    "url": "Network activity",
    "user_agent": "Network activity",
    "hash": "Payload delivery",
    "email": "Payload delivery",
    "email_subject": "Payload delivery",
    "file": "Payload delivery",
    "registry": "Persistence mechanism",
    "cve": "External analysis",
}
DEFAULT_CATEGORY: Final = "Other"
# Our own hosts, accounts and processes are never shared as indicators.
INTERNAL_TYPES: Final = frozenset({"host", "user", "process"})
# The MISP type of custom observable types: shared, but not for detection.
CUSTOM_MISP_TYPE: Final = "other"

# MISP enumerations, as MISP writes them.
THREAT_LEVEL_MEDIUM: Final = "2"
ANALYSIS_ONGOING: Final = "1"
ANALYSIS_COMPLETED: Final = "2"
DISTRIBUTION_ORGANIZATION_ONLY: Final = "0"
DISTRIBUTION_INHERIT_EVENT: Final = "5"


def _technique_tags(s: Mapping[str, Any]) -> list[str]:
    tech = s.get("technique") or {}
    if not tech.get("id"):
        return []
    return [f'misp-galaxy:mitre-attack-pattern="{tech.get("name") or tech["id"]} - {tech["id"]}"']


def _actor_tags(s: Mapping[str, Any]) -> list[str]:
    actor = s.get("threat_actor") or {}
    if not actor.get("name") or actor.get("is_default"):
        return []
    return [f'misp-galaxy:threat-actor="{actor["name"]}"']


def _tags(ver: Version, s: Mapping[str, Any]) -> list[dict[str, str]]:
    """The TLP, then the technique, the actor and the tactic when the report has them."""
    names = [f"tlp:{ver.tlp.lower()}", *_technique_tags(s), *_actor_tags(s)]
    if s.get("tactic"):
        names.append(f'kill-chain:{s["tactic"]}')
    return [{"name": n} for n in names]


def _attribute(ver: Version, s: Mapping[str, Any], o: Mapping[str, Any], mtype: str) -> dict[str, Any]:
    return {
        "uuid": str(uuid.uuid5(NS, f"{ver.id}|{o['type']}|{o['value']}")),
        "type": mtype,
        "category": MISP_CATEGORY.get(o["type"], DEFAULT_CATEGORY),
        "value": o["value"],
        "to_ids": mtype != CUSTOM_MISP_TYPE,
        "comment": o.get("field_label") or "",
        "distribution": DISTRIBUTION_INHERIT_EVENT,
        "first_seen": s.get("first_seen"),
        "last_seen": s.get("last_seen") or s.get("first_seen"),
    }


def _attributes(ver: Version, s: Mapping[str, Any]) -> list[dict[str, Any]]:
    """An attribute for each vetted IOC that MISP has a type for, except our own hosts, users and processes."""
    attrs = []
    for o in vetted_iocs(s):
        mtype = tx.misp_type(o["type"], o.get("subtype"))
        if mtype and o["type"] not in INTERNAL_TYPES:
            attrs.append(_attribute(ver, s, o, mtype))
    return attrs


def to_misp(ver: Version) -> bytes:
    """The version as a MISP event (UTF-8 JSON)."""
    s = snapshot_of(ver)
    event = {
        "Event": {
            "uuid": str(uuid.uuid5(NS, f"{ver.id}|misp")),
            "info": f"{ver.title} (v{ver.number})",
            "date": (ver.accepted_at or ver.created_at).date().isoformat(),
            "threat_level_id": THREAT_LEVEL_MEDIUM,
            "analysis": ANALYSIS_COMPLETED if ver.state == VersionState.ACCEPTED else ANALYSIS_ONGOING,
            "distribution": DISTRIBUTION_ORGANIZATION_ONLY,
            "published": False,
            "Tag": _tags(ver, s),
            "Attribute": _attributes(ver, s),
        }
    }
    return json.dumps(event, indent=2).encode()
