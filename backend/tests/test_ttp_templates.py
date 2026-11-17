"""Per-technique reporting templates: resolution base -> parent -> sub-technique,
merges by key, removal, Intel edits with validation."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from small_org import SmallOrg


def keys(fields: Iterable[Mapping[str, Any]]) -> list[str]:
    return [f["key"] for f in fields]


def test_resolution_inherits_and_overrides(demo, client_for):
    lee = client_for("lee")
    r = lee.ok("get", "/v1/ttp-templates/resolve?attack_id=T1566.002")
    assert r["chain"] == [None, "T1566", "T1566.002"]
    f = {x["key"]: x for x in r["fields"]}
    # the sub-technique's own field comes first, then the parent's, then the base's
    assert keys(r["fields"])[:2] == ["link", "link_domain"]
    assert f["link"]["requirement"] == "required" and f["link"]["types"] == ["url"] and f["link"]["ioc"] is True
    assert f["sender"]["requirement"] == "required" and f["recipients"]["multiple"] is True
    assert f["support"]["kind"] == "support"
    # the parent relabels the base's target but keeps it in the one-of endpoint group
    assert f["target"]["label"] == "Recipient's mailbox or workstation" and f["target"]["required_group"] == "endpoint"
    # a sub-technique can drop an inherited field
    via = {x["key"] for x in lee.ok("get", "/v1/ttp-templates/resolve?attack_id=T1566.003")["fields"]}
    assert "subject" not in via and "service" in via
    # a partial override makes one endpoint required on its own and the other optional
    exploit = {x["key"]: x for x in lee.ok("get", "/v1/ttp-templates/resolve?attack_id=T1190")["fields"]}
    assert exploit["target"]["requirement"] == "required" and "required_group" not in exploit["target"]
    assert exploit["source"]["requirement"] == "recommended"
    # a technique with no template of its own gets the base
    assert set(keys(lee.ok("get", "/v1/ttp-templates/resolve?attack_id=T1595")["fields"])) == {
        "source",
        "target",
        "affected",
        "support",
    }
    assert len(lee.ok("get", "/v1/ttp-templates")) >= 30


def test_intel_edits_templates_with_validation(demo, client_for):
    ivy, lee = client_for("ivy"), client_for("lee")
    assert lee.put("/v1/intel/ttp-templates/T1595", json={"fields": []}).status_code == 403
    assert ivy.put("/v1/intel/ttp-templates/T9999", json={"fields": []}).status_code == 422
    assert (
        ivy.put(
            "/v1/intel/ttp-templates/T1595", json={"fields": [{"key": "x", "kind": "observable", "types": ["nope"]}]}
        ).status_code
        == 422
    )
    assert ivy.put("/v1/intel/ttp-templates/T1595", json={"fields": [{"key": "x", "kind": "enum"}]}).status_code == 422
    assert (
        ivy.put(
            "/v1/intel/ttp-templates/base", json={"fields": [{"key": "source", "kind": "system", "role": "source"}]}
        ).status_code
        == 422
    )  # base keeps a support field
    out = ivy.ok(
        "put",
        "/v1/intel/ttp-templates/T1595",
        json={
            "fields": [
                {
                    "key": "scanner_ip",
                    "label": "Scanner",
                    "kind": "observable",
                    "types": ["ip"],
                    "requirement": "required",
                    "ioc": True,
                },
                {"key": "affected", "remove": True},
            ]
        },
    )
    resolved = {f["key"]: f for f in out["resolved"]}
    assert resolved["scanner_ip"]["requirement"] == "required" and "affected" not in resolved
    ivy.ok("delete", "/v1/intel/ttp-templates/T1595")
    assert "scanner_ip" not in keys(lee.ok("get", "/v1/ttp-templates/resolve?attack_id=T1595")["fields"])
    assert ivy.delete("/v1/intel/ttp-templates/base").status_code == 409


def test_seeded_templates_save_unchanged(demo, db, client_for):
    """Every seeded override round-trips through the Intel editor's save, including evidence
    fields whose `types` are evidence types and number fields with a unit."""
    ian = client_for("ian")
    for t in ian.ok("get", "/v1/ttp-templates"):
        key = t["attack_id"] or "base"
        assert ian.put(f"/v1/intel/ttp-templates/{key}", json={"fields": t["fields"]}).status_code == 200, key
    bad = ian.put(
        "/v1/intel/ttp-templates/T1566", json={"fields": [{"key": "message", "kind": "evidence", "types": ["ja3"]}]}
    )
    assert bad.status_code == 422 and "evidence type" in bad.text


def test_the_organization_is_seeded_with_the_base_and_33_technique_templates(app, db):
    lead = SmallOrg(app, db).lead

    listed = lead.ok("get", "/v1/ttp-templates")

    assert (sum(t["attack_id"] is None for t in listed), sum(t["attack_id"] is not None for t in listed)) == (1, 33)
