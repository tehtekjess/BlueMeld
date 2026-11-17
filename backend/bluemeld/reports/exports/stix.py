"""STIX 2.1 export of a version: a bundle with the organization's identity, the technique, the
actor and its infrastructure, an indicator, observed data and a sighting for each vetted IOC,
and a report that refers to them. Every object carries the version's TLP 2.0 marking, and ids
are stable, so exporting twice gives the same bundle."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from ...core.models import TLP
from ...environment.models import Band
from ...observables import taxonomy as tx
from ...serialize import iso
from ...ttp.models import Attribution, SystemRole
from ..models import Version
from .marking import TLP2_MARKINGS, snapshot_of, stable_id, vetted_iocs

SPEC_VERSION: Final = "2.1"
MITRE_ATTACK: Final = "mitre-attack"
# The infrastructure type a system plays for the report's tactic.
INFRA_TYPES: Final = {
    "command-and-control": "command-and-control",
    "exfiltration": "exfiltration",
    "initial-access": "delivery",
    "resource-development": "staging",
}
# Systems outside our network that take part in the activity are the actor's infrastructure.
INFRA_BANDS: Final = frozenset({Band.RED, Band.GREY})
INFRA_ROLES: Final = frozenset({SystemRole.SOURCE, SystemRole.TARGET})
# Indicators of these observable types also indicate the infrastructure.
NETWORK_IOC_TYPES: Final = frozenset({"ip", "domain", "url"})
# STIX confidence (0-100) of each attribution confidence; anything else is low.
ATTRIBUTION_CONFIDENCE: Final[Mapping[str, int]] = {
    Attribution.CONFIRMED: 90,
    Attribution.LIKELY: 70,
    Attribution.SUSPECTED: 40,
}
LOW_CONFIDENCE: Final = 15
# The taxonomy's STIX paths: `value`, `hashes.'<algorithm>'`, a top-level property, or a nested one.
VALUE_PATH: Final = "value"
HASHES_PREFIX: Final = "hashes."
NESTED_PATH_SEPARATOR: Final = "."


def pattern_and_sco(type_: str, subtype: str | None, value: str) -> tuple[str | None, dict[str, Any] | None]:
    """STIX pattern and SCO from the taxonomy's mapping (observables/taxonomy.json)."""
    m = tx.stix_path(type_, subtype)
    if not m:
        return None, None
    esc = value.replace("\\", "\\\\").replace("'", "\\'")
    sco_type, path = m["sco"], m["path"]
    pattern = f"[{sco_type}:{path} = '{esc}']"
    sco: dict[str, Any] | None
    if path == VALUE_PATH:
        sco = {"type": sco_type, "value": value}
    elif path.startswith(HASHES_PREFIX):
        sco = {"type": sco_type, "hashes": {path.split("'")[1]: value}}
    elif NESTED_PATH_SEPARATOR not in path:
        sco = {"type": sco_type, path: value}
    else:
        sco = None  # nested paths (user agents) are patterns only
    return pattern, sco


@dataclass
class _Bundle:
    """The objects of the bundle in order, and the ids the report refers to."""

    ver: Version
    snap: Mapping[str, Any]
    common: Mapping[str, Any]
    first: str
    last: str
    objects: list[dict[str, Any]] = field(default_factory=list)
    refs: list[str] = field(default_factory=list)

    def add(self, o: dict[str, Any]) -> dict[str, Any]:
        """Add an object the report refers to."""
        self.objects.append(o)
        self.refs.append(o["id"])
        return o

    def relate(self, kind: str, src: str, tgt: str) -> None:
        """Add a relationship from `src` to `tgt`."""
        self.add(
            {
                "type": "relationship",
                "id": stable_id("relationship", self.ver.id, kind, src, tgt),
                **self.common,
                "relationship_type": kind,
                "source_ref": src,
                "target_ref": tgt,
            }
        )


def _attack_pattern(b: _Bundle) -> dict[str, Any] | None:
    tech = b.snap.get("technique") or {}
    if not tech.get("id"):
        return None
    tactic = b.snap.get("tactic")
    return b.add(
        {
            "type": "attack-pattern",
            "id": stable_id("attack-pattern", tech["id"]),
            **b.common,
            "name": tech.get("name") or tech["id"],
            "description": b.snap.get("behavior", ""),
            "external_references": [
                {
                    "source_name": MITRE_ATTACK,
                    "external_id": tech["id"],
                    "url": f"https://attack.mitre.org/techniques/{tech['id'].replace('.', '/')}/",
                }
            ],
            **({"kill_chain_phases": [{"kill_chain_name": MITRE_ATTACK, "phase_name": tactic}]} if tactic else {}),
        }
    )


def _intrusion_set(b: _Bundle, ap: Mapping[str, Any] | None) -> dict[str, Any] | None:
    actor = b.snap.get("threat_actor") or {}
    if not actor.get("id") or actor.get("is_default"):
        return None
    iset = b.add(
        {
            "type": "intrusion-set",
            "id": stable_id("intrusion-set", actor["id"]),
            **b.common,
            "name": actor["name"],
            "description": b.snap.get("attribution_rationale") or "",
            "confidence": ATTRIBUTION_CONFIDENCE.get(b.snap.get("attribution_confidence") or "", LOW_CONFIDENCE),
        }
    )
    if ap:
        b.relate("uses", iset["id"], ap["id"])
    return iset


def _infrastructure(b: _Bundle, iset: Mapping[str, Any] | None) -> list[str]:
    """The actor's infrastructure: systems outside our network that are a source or a target."""
    ids: list[str] = []
    infra_type = INFRA_TYPES.get(b.snap.get("tactic") or "", "unknown")
    for sy in b.snap.get("systems", []):
        if sy.get("band") not in INFRA_BANDS or sy.get("role") not in INFRA_ROLES:
            continue
        infra = b.add(
            {
                "type": "infrastructure",
                "id": stable_id("infrastructure", b.ver.id, sy["system_id"]),
                **b.common,
                "name": sy["label"],
                "infrastructure_types": [infra_type],
                "first_seen": b.first,
                "last_seen": b.last,
            }
        )
        ids.append(infra["id"])
        if iset:
            b.relate("uses", iset["id"], infra["id"])
    return ids


def _indicator(b: _Bundle, o: Mapping[str, Any], pattern: str) -> dict[str, Any]:
    return b.add(
        {
            "type": "indicator",
            "id": stable_id("indicator", b.ver.id, o["type"], o["value"]),
            **b.common,
            "name": f"{o.get('field_label') or o['type']}: {o['value']}",
            "description": f"Vetted IOC in {b.ver.title} v{b.ver.number}",
            "indicator_types": ["malicious-activity"],
            "pattern": pattern,
            "pattern_type": "stix",
            "valid_from": b.first,
        }
    )


def _indicators(
    b: _Bundle, indicated: Mapping[str, Any] | None, infra_ids: Sequence[str]
) -> tuple[list[str], list[str]]:
    """An SCO and an indicator for each vetted IOC; returns the SCO ids and the indicator ids."""
    sco_ids: list[str] = []
    ind_ids: list[str] = []
    for o in vetted_iocs(b.snap):
        pattern, sco = pattern_and_sco(o["type"], o.get("subtype"), o["value"])
        if sco:
            sco = {**sco, "spec_version": SPEC_VERSION, "id": stable_id(sco["type"], o["type"], o["value"])}
            b.objects.append(sco)  # observed data refers to it, not the report
            sco_ids.append(sco["id"])
        if not pattern:
            continue
        ind = _indicator(b, o, pattern)
        ind_ids.append(ind["id"])
        if indicated:
            b.relate("indicates", ind["id"], indicated["id"])
        if o["type"] in NETWORK_IOC_TYPES:
            for inf in infra_ids:
                b.relate("indicates", ind["id"], inf)
    return sco_ids, ind_ids


def _sightings(b: _Bundle, ind_ids: Sequence[str], sco_ids: Sequence[str], identity_id: str) -> None:
    """Observed data for the SCOs, and a sighting of each indicator by the organization."""
    od = None
    if sco_ids:
        od = b.add(
            {
                "type": "observed-data",
                "id": stable_id("observed-data", b.ver.id),
                **b.common,
                "first_observed": b.first,
                "last_observed": b.last,
                "number_observed": max(1, len(b.snap.get("events", []))),
                "object_refs": list(sco_ids),
            }
        )
    for iid in ind_ids:
        b.add(
            {
                "type": "sighting",
                "id": stable_id("sighting", b.ver.id, iid),
                **b.common,
                "sighting_of_ref": iid,
                "first_seen": b.first,
                "last_seen": b.last,
                "count": 1,
                "where_sighted_refs": [identity_id],
                **({"observed_data_refs": [od["id"]]} if od else {}),
            }
        )


def _identity(org_name: str, created: str) -> dict[str, Any]:
    return {
        "type": "identity",
        "spec_version": SPEC_VERSION,
        "id": stable_id("identity", "org", org_name),
        "created": created,
        "modified": created,
        "name": org_name,
        "identity_class": "organization",
    }


def to_stix(ver: Version, org_name: str) -> bytes:
    """The version as a STIX 2.1 bundle (UTF-8 JSON), identified as `org_name`."""
    s = snapshot_of(ver)
    created = iso(ver.created_at)
    ident = _identity(org_name, created)
    common = {
        "spec_version": SPEC_VERSION,
        "created": created,
        "modified": created,
        "created_by_ref": ident["id"],
        "object_marking_refs": [TLP2_MARKINGS.get(ver.tlp, TLP2_MARKINGS[TLP.AMBER])],
    }
    first = s.get("first_seen") or created
    b = _Bundle(ver=ver, snap=s, common=common, first=first, last=s.get("last_seen") or first, objects=[ident])
    ap = _attack_pattern(b)
    iset = _intrusion_set(b, ap)
    infra_ids = _infrastructure(b, iset)
    sco_ids, ind_ids = _indicators(b, iset or ap, infra_ids)
    _sightings(b, ind_ids, sco_ids, ident["id"])
    report = {
        "type": "report",
        "id": stable_id("report", ver.id),
        **common,
        "name": f"{ver.title} (v{ver.number})",
        "description": ver.management_text or s.get("behavior", ""),
        "report_types": ["attack-pattern"] + (["threat-actor"] if iset else []),
        "published": iso(ver.accepted_at or ver.created_at),
        "object_refs": b.refs or [ident["id"]],
    }
    b.objects.append(report)
    bundle = {"type": "bundle", "id": stable_id("bundle", ver.id, str(ver.number)), "objects": b.objects}
    return json.dumps(bundle, indent=2).encode()
