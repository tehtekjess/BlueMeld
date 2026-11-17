"""The organization's internal DNS suffixes (SPEC 3.11): the Admin setting, and a name under one read
as a machine on the board, in the tag menu's classifier, and when matching systems."""

from __future__ import annotations

from typing import Any

import pytest

from small_org import SmallOrg

FQDN = "fs-port-03.halcyon.test"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _set(org: SmallOrg, value: Any) -> Any:
    return org.admin.request("put", "/v1/admin/organization", json={"settings": {"internal_domains": value}})


def _board(org: SmallOrg) -> str:
    created = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Share access"})
    return str(created["investigation"]["id"])


def test_an_admin_names_the_internal_domains_and_they_are_kept_clean(org):
    r = _set(org, [" Halcyon.TEST. ", "halcyon.test", "corp.acme.com"])

    assert r.status_code == 200
    assert r.json()["settings"]["internal_domains"] == ["halcyon.test", "corp.acme.com"]
    assert org.admin.ok("get", "/v1/admin/organization")["settings"]["internal_domains"] == [
        "halcyon.test",
        "corp.acme.com",
    ]


@pytest.mark.parametrize(
    ("value", "message"),
    [
        (["halcyon.test", "not a domain"], "not a domain is not a DNS suffix"),
        ("halcyon.test", "must be a list of DNS suffixes"),
        ([f"d{i}.test" for i in range(51)], "at most 50"),
    ],
    ids=["bad-entry", "not-a-list", "too-many"],
)
def test_a_bad_list_is_refused_and_nothing_is_saved(org, value, message):
    _set(org, ["halcyon.test"])

    r = _set(org, value)

    assert r.status_code == 422 and message in r.json()["detail"]
    assert org.admin.ok("get", "/v1/admin/organization")["settings"]["internal_domains"] == ["halcyon.test"]


def test_null_clears_the_internal_domains(org):
    _set(org, ["halcyon.test"])

    assert _set(org, None).json()["settings"]["internal_domains"] == []


def test_everyone_signed_in_reads_them_with_their_organization(org):
    _set(org, ["halcyon.test"])

    assert org.lead.ok("get", "/v1/me")["org"]["internal_domains"] == ["halcyon.test"]


def test_a_card_reads_a_name_under_an_internal_domain_as_a_host(org):
    _set(org, ["halcyon.test"])
    inv = _board(org)

    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": f"smb to {FQDN}", "kind": "excerpt"})

    assert {(c["type"], c["value"]) for c in card["chips"]} >= {("host", FQDN)}


def test_an_fqdn_under_an_internal_domain_is_its_machines_short_name(org):
    _set(org, ["halcyon.test"])
    org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/systems", json={"identifiers": [{"type": "host", "value": "FS-PORT-03"}]}
    )
    inv = _board(org)

    preview = org.lead.ok("post", f"/v1/investigations/{inv}/findings/preview", json={"text": f"smb to {FQDN}"})

    assert next(o for o in preview["observables"] if o["value"] == FQDN)["known_system"] is True


def test_an_event_to_the_fqdn_lands_on_the_existing_system(org):
    _set(org, ["halcyon.test"])
    system = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/systems", json={"identifiers": [{"type": "host", "value": "FS-PORT-03"}]}
    )
    inv = _board(org)

    event = org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "connection", "target": {"type": "domain", "value": FQDN}, "description_analyst": "smb"},
    )

    assert event["target_system_id"] == system["id"]


def test_the_classifier_ranks_a_name_under_an_internal_domain_a_host(org):
    _set(org, ["halcyon.test"])

    out = org.lead.ok("post", "/v1/observable-classify", json={"text": FQDN})

    assert (out["candidates"][0]["type"], out["candidates"][0]["subtype"]) == ("host", "fqdn")


def _inventory(org: SmallOrg, *fqdns: str) -> list[Any]:
    return [
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"identifiers": [{"type": "host", "value": f}]})
        for f in fqdns
    ]


def test_a_short_name_lands_on_the_system_its_internal_fqdn_names(org):
    _set(org, ["halcyon.test"])
    [system] = _inventory(org, FQDN)
    inv = _board(org)

    event = org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "connection", "target": {"type": "host", "value": "FS-PORT-03"}, "description_analyst": "smb"},
    )

    assert event["target_system_id"] == system["id"]


def test_the_preview_knows_a_short_name_by_its_internal_fqdn(org):
    _set(org, ["halcyon.test"])
    _inventory(org, FQDN)
    inv = _board(org)

    preview = org.lead.ok("post", f"/v1/investigations/{inv}/findings/preview", json={"text": "smb to FS-PORT-03"})

    assert next(o for o in preview["observables"] if o["value"] == "FS-PORT-03")["known_system"] is True


def test_a_short_name_two_internal_fqdns_share_names_neither(org):
    _set(org, ["halcyon.test", "lab.halcyon.example"])
    first, second = _inventory(org, FQDN, "fs-port-03.lab.halcyon.example")
    inv = _board(org)

    event = org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "connection", "target": {"type": "host", "value": "FS-PORT-03"}, "description_analyst": "smb"},
    )

    assert event["target_system_id"] not in {first["id"], second["id"]}
