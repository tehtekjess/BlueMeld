"""ATT&CK import (SPEC: `POST /admin/attack/import`): a handmade Enterprise STIX bundle with tactics,
techniques, a sub-technique, revoked and deprecated objects, and malformed entries, imported by
an admin through the API and read back from the catalog."""

from __future__ import annotations

import io
import json
from typing import Any

import pytest

from bluemeld.seed.attack_bundled import TACTICS, TECHNIQUES

from agents_testkit import Team, other_team
from conftest import UserClient


def _ref(attack_id: str | None, source: str = "mitre-attack") -> dict[str, Any]:
    return {
        "source_name": source,
        "external_id": attack_id,
        "url": f"https://attack.mitre.org/{attack_id}/",
    }


def _tactic(attack_id: str, shortname: str | None, name: str, **extra: Any) -> dict[str, Any]:
    return {
        "type": "x-mitre-tactic",
        "name": name,
        "x_mitre_shortname": shortname,
        "description": f"The adversary is doing {name.lower()}.",
        "external_references": [_ref(attack_id)],
        **extra,
    }


def _technique(attack_id: str, name: str, *phases: str, **extra: Any) -> dict[str, Any]:
    return {
        "type": "attack-pattern",
        "name": name,
        "kill_chain_phases": [{"kill_chain_name": "mitre-attack", "phase_name": p} for p in phases],
        "external_references": [_ref(attack_id)],
        **extra,
    }


def _collection(version: str) -> dict[str, Any]:
    return {"type": "x-mitre-collection", "name": "Enterprise ATT&CK", "x_mitre_version": version}


PHISHING = _technique(
    "T1566",
    "Phishing",
    "initial-access",
    description="Adversaries may send phishing messages to gain access.",
    x_mitre_detection="Monitor mail gateways.",
)
MALICIOUS_FILE = _technique(
    "T1204.002",
    "Malicious File",
    "execution",
    kill_chain_phases=[
        {"kill_chain_name": "mitre-attack", "phase_name": "execution"},
        {"kill_chain_name": "lockheed-martin", "phase_name": "exploitation"},
    ],
)
BUNDLE = {
    "type": "bundle",
    "objects": [
        _collection("15.1"),
        _tactic("TA0002", "execution", "Execution"),
        _tactic("TA0001", "initial-access", "Initial Access"),
        _tactic("TA0099", "cloud-staging", "Cloud Staging"),
        _tactic("TA0098", "old-tactic", "Old Tactic", revoked=True),
        _tactic("TA0097", "retired-tactic", "Retired Tactic", x_mitre_deprecated=True),
        _tactic("TA0096", None, "No Short Name"),
        {"type": "x-mitre-tactic", "name": "No Reference", "x_mitre_shortname": "no-reference"},
        PHISHING,
        _technique("T1566.001", "Spearphishing Attachment", "initial-access"),
        MALICIOUS_FILE,
        {"type": "attack-pattern", "external_references": [_ref("T1648")]},  # no name, no phases
        _technique("T1000", "Revoked Technique", "execution", revoked=True),
        _technique("T1001", "Deprecated Technique", "execution", x_mitre_deprecated=True),
        {"type": "attack-pattern", "name": "No References"},
        {"type": "attack-pattern", "name": "CAPEC Only", "external_references": [_ref("CAPEC-98", "capec")]},
        {"type": "attack-pattern", "name": "Not A Technique ID", "external_references": [_ref("S0001")]},
        {"type": "malware", "name": "Emotet", "external_references": [_ref("S0367")]},
    ],
}
GLOSSES = {tid: gloss for tid, _, _, gloss in TECHNIQUES}


@pytest.fixture
def team(app, db):
    return other_team(app, db)


def _import(c: UserClient, bundle: Any) -> Any:
    data = json.dumps(bundle).encode()
    return c.post(
        "/v1/admin/attack/import", files={"file": ("enterprise-attack.json", io.BytesIO(data), "application/json")}
    )


def _imported(team: Team, bundle: Any = None) -> Any:
    r = _import(team.admin, BUNDLE if bundle is None else bundle)
    assert r.status_code == 200, r.text
    return r.json()


def _technique_ids(team: Team) -> list[str]:
    return [t["attack_id"] for t in team.lead.ok("get", "/v1/techniques")]


# ---- what is imported ----------------------------------------------------------------------


def test_import_replaces_the_catalog_with_the_bundles_live_techniques(team):
    out = _imported(team)

    assert out == {"techniques": 4, "version": "15.1"}
    assert _technique_ids(team) == ["T1204.002", "T1566", "T1566.001", "T1648"]


def test_organization_is_pinned_to_the_imported_version(team):
    _imported(team)

    assert team.admin.ok("get", "/v1/admin/organization")["attack_version"] == "15.1"
    [entry] = team.admin.ok("get", "/v1/admin/audit", params={"action": "admin.attack."})
    assert entry["detail"] == {"techniques": 4, "version": "15.1"}


def test_sub_technique_is_filed_under_its_parent(team):
    _imported(team)

    parent = team.lead.ok("get", "/v1/techniques/T1566")
    child = team.lead.ok("get", "/v1/techniques/t1566.001")

    assert (parent["is_subtechnique"], parent["parent_id"]) == (False, None)
    assert parent["subtechniques"] == [{"attack_id": "T1566.001", "name": "Spearphishing Attachment"}]
    assert (child["is_subtechnique"], child["parent_id"]) == (True, "T1566")


def test_technique_keeps_its_description_detection_link_and_attack_tactics(team):
    _imported(team)

    phishing = team.lead.ok("get", "/v1/techniques/T1566")
    malicious_file = team.lead.ok("get", "/v1/techniques/T1204.002")

    assert (phishing["description"], phishing["detection"]) == (PHISHING["description"], "Monitor mail gateways.")
    assert phishing["url"] == "https://attack.mitre.org/T1566/"
    assert malicious_file["tactics"] == ["execution"]  # the Lockheed Martin kill chain is not ATT&CK's


def test_technique_without_a_name_is_named_by_its_id(team):
    _imported(team)

    t = team.lead.ok("get", "/v1/techniques/T1648")

    assert (t["name"], t["tactics"], t["description"], t["detection"]) == ("T1648", [], "", "")


def test_plain_language_glosses_are_kept_for_known_ids(team):
    _imported(team)

    glosses = {t["attack_id"]: t["gloss"] for t in team.lead.ok("get", "/v1/techniques")}

    assert glosses == {
        "T1204.002": GLOSSES["T1204.002"],
        "T1566": GLOSSES["T1566"],
        "T1566.001": GLOSSES["T1566.001"],
        "T1648": "",  # not in the bundled subset
    }


def test_tactics_follow_the_matrix_and_unknown_ones_go_last(team):
    _imported(team)

    tactics = team.lead.ok("get", "/v1/tactics")

    assert [(t["id"], t["shortname"]) for t in tactics] == [
        ("TA0001", "initial-access"),
        ("TA0002", "execution"),
        ("TA0099", "cloud-staging"),
    ]
    assert tactics[0]["description"] == "The adversary is doing initial access."


def test_bundle_without_tactics_keeps_the_current_ones(team):
    _imported(team, {"objects": [_collection("15.1"), PHISHING]})

    assert [t["shortname"] for t in team.lead.ok("get", "/v1/tactics")] == [short for _, short, _, _ in TACTICS]


@pytest.mark.parametrize(
    ("collections", "version"),
    [
        ([], "unknown"),
        ([_collection("14.1"), _collection("15.1")], "15.1"),
        ([{"type": "x-mitre-collection"}], "unknown"),
    ],
    ids=["no-collection", "the-last-collection", "collection-without-version"],
)
def test_version_comes_from_the_bundles_collection(team, collections, version):
    out = _imported(team, {"objects": [*collections, PHISHING]})

    assert out == {"techniques": 1, "version": version}


# ---- what is refused ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bundle",
    [{"type": "bundle", "objects": []}, {"type": "bundle"}, {"objects": [_collection("15.1"), BUNDLE["objects"][1]]}],
    ids=["empty", "no-objects", "tactics-only"],
)
def test_bundle_without_techniques_is_refused_and_the_catalog_kept(team, bundle):
    r = _import(team.admin, bundle)

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "The file has no ATT&CK techniques; import the Enterprise ATT&CK STIX bundle",
    )
    assert len(_technique_ids(team)) == len(TECHNIQUES)


def test_file_that_is_not_json_is_refused_saying_where_it_breaks(team):
    r = team.admin.post(
        "/v1/admin/attack/import", files={"file": ("attack.json", io.BytesIO(b"{not json"), "text/plain")}
    )

    assert (r.status_code, r.json()["detail"]) == (422, "The file is not valid JSON (line 1, column 2)")


@pytest.mark.parametrize("who", ["lead", "intel", "mgmt"])
def test_only_an_admin_imports_the_catalog(team, who):
    assert _import(getattr(team, who), BUNDLE).status_code == 403
    assert len(_technique_ids(team)) == len(TECHNIQUES)


@pytest.mark.regression
@pytest.mark.parametrize(
    "bundle",
    [[PHISHING], "enterprise-attack", {"objects": {"T1566": PHISHING}}, {"objects": ["T1566", 1566]}],
    ids=["a-list", "a-string", "objects-not-a-list", "objects-that-are-not-objects"],
)
def test_file_that_is_not_a_bundle_is_refused_and_the_catalog_kept(team, bundle):
    """Regression for KD-15: a JSON file that is a list, not an object, failed the import with a
    server error instead of the 422 other bad files get."""
    r = _import(team.admin, bundle)

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "The file has no ATT&CK techniques; import the Enterprise ATT&CK STIX bundle",
    )
    assert len(_technique_ids(team)) == len(TECHNIQUES)


@pytest.mark.regression
@pytest.mark.parametrize(
    "entry",
    [
        {"type": "attack-pattern", "name": "Null ID", "external_references": [_ref(None)]},
        {
            "type": "attack-pattern",
            "name": "Number ID",
            "external_references": [{**_ref("T1105"), "external_id": 1105}],
        },
        {"type": "attack-pattern", "name": "Bare References", "external_references": "T1105"},
        {"type": "attack-pattern", "name": "Bare Reference", "external_references": ["T1105"]},
    ],
    ids=["null-external-id", "number-external-id", "references-not-a-list", "reference-not-an-object"],
)
def test_entry_without_a_technique_id_is_skipped(team, entry):
    """Regression for KD-16: an ATT&CK entry with a null `external_id` failed the whole import
    with a server error instead of being skipped."""
    out = _imported(team, {"objects": [PHISHING, entry]})

    assert out == {"techniques": 1, "version": "unknown"}
    assert _technique_ids(team) == ["T1566"]


@pytest.mark.regression
def test_phase_without_a_name_is_skipped_and_its_technique_kept(team):
    """Regression for KD-16: a kill chain phase without `phase_name` failed the whole import
    with a server error instead of being skipped."""
    phases = [{"kill_chain_name": "mitre-attack"}, {"kill_chain_name": "mitre-attack", "phase_name": "exfiltration"}]

    _imported(team, {"objects": [_technique("T1105", "Ingress Tool Transfer", kill_chain_phases=phases)]})

    assert team.lead.ok("get", "/v1/techniques/T1105")["tactics"] == ["exfiltration"]


@pytest.mark.parametrize(
    "fields",
    [{"name": None}, {"name": ["Ingress Tool Transfer"]}],
    ids=["null", "a-list"],
)
def test_technique_whose_name_is_not_text_is_named_by_its_id(team, fields):
    _imported(team, {"objects": [{**_technique("T1105", "Ingress Tool Transfer"), **fields}]})

    assert team.lead.ok("get", "/v1/techniques/T1105")["name"] == "T1105"
