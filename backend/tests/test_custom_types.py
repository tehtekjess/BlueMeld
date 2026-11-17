"""Custom observable types: named from the tag menu when no built-in type fits, shared across the
organization, renamed or deleted (when unused) by an admin."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

import pytest

from bluemeld.db import utcnow

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg, another_org
from tenancy_walk import second_org

# How the API writes a time: ISO 8601 in UTC, ending in Z.
ISO_UTC = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z"


def test_name_a_type_and_tag_with_it(demo, client_for):
    lee, bob = client_for("lee"), client_for("bob")
    r = lee.post("/v1/observable-types", json={"label": "  Mutex   name "})
    assert r.status_code == 201, r.text
    t = r.json()
    assert t == {**t, "key": "x_mutex_name", "label": "Mutex name", "created": True}
    # naming it again (any case, any team) is the same type, and says it already existed
    again = bob.post("/v1/observable-types", json={"label": "mutex NAME"})
    assert again.status_code == 200 and again.json()["key"] == "x_mutex_name" and again.json()["created"] is False
    assert [x["key"] for x in bob.ok("get", "/v1/observable-types")] == ["x_mutex_name"]
    assert {"key": "x_mutex_name", "label": "Mutex name"} in bob.ok("get", "/v1/me")["observable_types"]
    assert any(x["key"] == "x_mutex_name" for x in bob.ok("get", "/v1/observable-taxonomy")["types"])

    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    o = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/observables",
        json={"type": "x_mutex_name", "subtype": "custom", "value": " Global\\SM0:4120:304:WilStaging_02 "},
    )
    assert (o["type"], o["subtype"], o["value"]) == ("x_mutex_name", "custom", "Global\\SM0:4120:304:WilStaging_02")
    assert o["label"] == "Mutex name"
    # a key nobody named is refused
    assert (
        lee.post(
            f"/v1/investigations/{b['id']}/observables",
            json={"type": "x_named_pipe", "value": "\\\\.\\pipe\\msagent_12"},
        ).status_code
        == 422
    )


def test_names_that_exist_or_collide(demo, client_for):
    lee = client_for("lee")
    r = lee.post("/v1/observable-types", json={"label": "ipv4"})
    assert r.status_code == 409 and r.json()["detail"]["builtin"] == {"type": "ip", "subtype": "ipv4", "label": "IPv4"}
    assert (
        lee.post("/v1/observable-types", json={"label": "Registry key"}).json()["detail"]["builtin"]["type"]
        == "registry"
    )
    assert lee.post("/v1/observable-types", json={"label": " ? "}).status_code == 422
    # long names that slug to the same 20 characters get distinct keys
    a = lee.ok("post", "/v1/observable-types", json={"label": "Beacon configuration key"})
    b = lee.ok("post", "/v1/observable-types", json={"label": "Beacon configuration value"})
    assert a["key"] != b["key"] and len(a["key"]) <= 20 and len(b["key"]) <= 20


def test_who_may_name_rename_and_delete(demo, client_for):
    lee, ivy, mara, admin = client_for("lee"), client_for("ivy"), client_for("mara"), client_for("admin")
    assert mara.post("/v1/observable-types", json={"label": "Named pipe"}).status_code == 403
    assert ivy.post("/v1/observable-types", json={"label": "Named pipe"}).status_code == 201
    assert lee.patch("/v1/observable-types/x_named_pipe", json={"label": "Pipe"}).status_code == 403
    assert lee.delete("/v1/observable-types/x_named_pipe").status_code == 403

    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/observables",
        json={"type": "x_named_pipe", "value": "\\\\.\\pipe\\msagent_12"},
    )
    listed = admin.ok("get", "/v1/observable-types")
    assert listed[0]["uses"] == 1 and "uses" not in lee.ok("get", "/v1/observable-types")[0]
    renamed = admin.ok("patch", "/v1/observable-types/x_named_pipe", json={"label": "SMB named pipe"})
    assert renamed == {**renamed, "key": "x_named_pipe", "label": "SMB named pipe"}
    obs = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["type"] == "x_named_pipe")
    assert obs["label"] == "SMB named pipe"
    # in use: retype first
    assert admin.delete("/v1/observable-types/x_named_pipe").status_code == 409
    lee.ok("delete", f"/v1/investigations/{b['id']}/observables/{obs['id']}")  # off every board: deletable
    assert admin.delete("/v1/observable-types/x_named_pipe").status_code == 204
    assert admin.ok("get", "/v1/observable-types") == []
    actions = [e["action"] for e in admin.ok("get", "/v1/admin/audit?action=observable_type")]
    assert {"observable_type.created", "observable_type.renamed", "observable_type.deleted"} <= set(actions)


def test_types_stay_inside_their_organization(app, demo, db, client_for):
    client_for("lee").ok("post", "/v1/observable-types", json={"label": "Mutex"})
    second_org(db)
    other = UserClient(app, "inv@other.test", "pw-other")
    assert other.ok("get", "/v1/observable-types") == []
    assert other.ok("get", "/v1/me")["observable_types"] == []
    ws = other.ok("get", "/v1/me")["workspaces"][0]["id"]
    b = other.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "Other board"})
    r = other.post(
        f"/v1/investigations/{b['investigation']['id']}/observables", json={"type": "x_mutex", "value": "abc"}
    )
    assert r.status_code == 422


@pytest.mark.regression
def test_a_custom_types_timestamp_is_utc_with_a_z_like_every_other(app, db):
    """Regression for KD-14: custom types' timestamps were sent as `+00:00`; every other timestamp
    in the API ends in `Z`."""
    admin = SmallOrg(app, db).admin
    before = utcnow().replace(microsecond=0)

    created = admin.ok("post", "/v1/observable-types", json={"label": "Named pipe"})
    listed = admin.ok("get", "/v1/observable-types")
    renamed = admin.ok("patch", "/v1/observable-types/x_named_pipe", json={"label": "SMB named pipe"})

    stamps = [created["created_at"], listed[0]["created_at"], renamed["created_at"]]
    assert all(re.fullmatch(ISO_UTC, s) for s in stamps), stamps
    assert len(set(stamps)) == 1 and datetime.fromisoformat(stamps[0]) >= before


# ---- naming rules (SPEC 4.4) ----------------------------------------------------------------


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _name(org: SmallOrg, label: str) -> Any:
    return org.lead.post("/v1/observable-types", json={"label": label})


def _board_with(org: SmallOrg, value: str, **tag: Any) -> tuple[str, Any]:
    """A board of the team with `value` tagged on it as a Mutex (a custom type); the board and the observable."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Odd mutex"})[
        "investigation"
    ]
    o = org.lead.ok(
        "post", f"/v1/investigations/{inv['id']}/observables", json={"type": "x_mutex", "value": value, **tag}
    )
    return inv["id"], o


@pytest.mark.parametrize("label", ["ab", "x" * 60], ids=["two", "sixty"])
def test_a_label_of_2_to_60_characters_is_taken(org, label):
    r = _name(org, label)

    assert r.status_code == 201


@pytest.mark.parametrize(
    ("label", "detail"),
    [
        ("a", "Name the type (at least two characters)"),
        ("x" * 61, "Keep the name under 60 characters"),
        ("--", "Name the type (at least two characters)"),
        ("  ", "Name the type (at least two characters)"),
    ],
    ids=["one", "sixty-one", "no-letter-or-digit", "blank"],
)
def test_a_label_outside_the_rule_is_refused(org, label, detail):
    r = _name(org, label)

    assert (r.status_code, r.json()["detail"]) == (422, detail)


def test_keys_that_would_clash_get_a_number(org):
    labels = ["Beacon configuration key", "Beacon configuration value", "Beacon configuration other"]

    keys = [org.lead.ok("post", "/v1/observable-types", json={"label": label})["key"] for label in labels]

    assert keys == ["x_beacon_configurati", "x_beacon_configura_2", "x_beacon_configura_3"]


def test_naming_a_built_in_type_says_which(org):
    r = _name(org, "ipv4")

    assert (r.status_code, r.json()["detail"]["message"]) == (409, "There is already a type called IPv4")


def test_a_custom_type_never_names_a_system(org):
    _name(org, "Mutex")
    s = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": "DC-9"})

    r = org.lead.post(f"/v1/systems/{s['id']}/identifiers", json={"type": "x_mutex", "value": "abc"})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "Systems are identified by IP addresses, host names, domains, or MAC addresses",
    )


@pytest.mark.parametrize(
    ("label", "status"),
    [("Domain", 409), ("named PIPE", 409), ("x", 422)],
    ids=["built-in", "another-custom-type", "too-short"],
)
def test_a_rename_follows_the_label_rules(org, label, status):
    _name(org, "Mutex")
    _name(org, "Named pipe")

    r = org.admin.patch("/v1/observable-types/x_mutex", json={"label": label})

    assert r.status_code == status
    assert {t["key"]: t["label"] for t in org.admin.ok("get", "/v1/observable-types")}["x_mutex"] == "Mutex"


def test_a_type_with_an_ioc_candidate_cannot_be_deleted(org):
    _name(org, "Mutex")
    inv, o = _board_with(org, "Global\\evil", ioc=True)
    org.lead.ok("delete", f"/v1/investigations/{inv}/observables/{o['id']}")  # off the board, still a candidate

    r = org.admin.delete("/v1/observable-types/x_mutex")

    assert r.status_code == 409 and "Mutex" in r.json()["detail"]
    assert [t["key"] for t in org.admin.ok("get", "/v1/observable-types")] == ["x_mutex"]


def test_deleting_a_type_removes_its_leftover_observables(org):
    _name(org, "Mutex")
    inv, o = _board_with(org, "Global\\quiet")
    org.lead.ok("delete", f"/v1/investigations/{inv}/observables/{o['id']}")

    r = org.admin.delete("/v1/observable-types/x_mutex")

    assert r.status_code == 204
    assert org.lead.get(f"/v1/observables/{o['id']}").status_code == 404


@pytest.mark.parametrize(
    ("setup", "named_by"),
    [
        ("action", "the action Revoke a badge"),
        ("template", "the TTP template for T1078"),
    ],
)
def test_a_type_the_setup_names_cannot_be_deleted(org, setup, named_by):
    """A catalog action or a template naming a deleted type made the organization's own firm kit
    impossible to import (SPEC 3.13), so the delete is refused until they no longer name it."""
    _name(org, "Badge ID")
    if setup == "action":
        actions = org.admin.ok("get", "/v1/admin/action-types")
        badge = {"key": "revoke_badge", "label": "Revoke a badge", "target_kind": "x_badge_id"}
        org.admin.ok("put", "/v1/admin/action-types", json={"items": [*actions, badge]})
    else:
        field = {"key": "badge", "kind": "observable", "types": ["x_badge_id"]}
        org.intel_lead.ok("put", "/v1/intel/ttp-templates/T1078", json={"fields": [field]})

    r = org.admin.delete("/v1/observable-types/x_badge_id")

    assert (r.status_code, r.json()["detail"]) == (409, f"Badge ID is named by {named_by}; change it first")
    assert [t["key"] for t in org.admin.ok("get", "/v1/observable-types")] == ["x_badge_id"]


# ---- each organization's own types (SPEC 4.4) -------------------------------------------------


def _third_org_names(app, db, label: str) -> Any:
    """Another organization, whose admin names a custom type `label`; the type (JSON)."""
    another_org(db, "third", "admin@third.test", "pw-third")
    return UserClient(app, "admin@third.test", "pw-third").ok("post", "/v1/observable-types", json={"label": label})


def test_each_organization_calls_its_custom_type_by_its_own_name(app, db, org):
    _name(org, "Mutex")
    _, o = _board_with(org, "Global\\evil")

    theirs = _third_org_names(app, db, "MUTEX!")

    assert theirs["key"] == o["type"] == "x_mutex"
    assert org.lead.ok("get", f"/v1/observables/{o['id']}")["label"] == "Mutex"


def test_a_template_takes_only_its_organizations_custom_types(app, db, org):
    _third_org_names(app, db, "Named pipe")
    field = {"key": "pipe", "kind": "observable", "types": ["x_named_pipe"]}

    r = org.intel_lead.put("/v1/intel/ttp-templates/T1595", json={"fields": [field]})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "Field pipe: x_named_pipe is not an observable type in this organization",
    )


def test_a_template_takes_the_organizations_own_custom_type(org):
    _name(org, "Named pipe")
    field = {"key": "pipe", "kind": "observable", "types": ["x_named_pipe"]}

    saved = org.intel_lead.ok("put", "/v1/intel/ttp-templates/T1595", json={"fields": [field]})

    assert saved["fields"] == [field]


@pytest.mark.parametrize(("named_here", "status"), [(True, 200), (False, 422)], ids=["own type", "another org's"])
def test_the_action_catalog_targets_only_its_organizations_custom_types(app, db, org, named_here, status):
    if named_here:
        _name(org, "Named pipe")
    else:
        _third_org_names(app, db, "Named pipe")
    row = {"key": "kill_pipe", "label": "Kill pipe", "platform": "edr", "executor_group": "gold", "enabled": True}

    r = org.admin.put("/v1/admin/action-types", json={"items": [{**row, "target_kind": "x_named_pipe"}]})

    assert r.status_code == status
