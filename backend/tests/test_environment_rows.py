"""A workspace's plain environment rows (SPEC, Environment): subnets, services, trusts and
baselines, their validation, and how a subnet change re-bands the map; and what a reviewed map
proposal adds next to them (diagram links, systems)."""

from __future__ import annotations

import io
from collections.abc import Callable
from typing import Any

import pytest

from small_org import SmallOrg

CSV = b"hostname,ip,role\nDC-9,10.9.0.10,Domain controller\nFS-9,10.9.0.11,File server\n"
Body = Callable[[str, str], dict[str, Any]]

KINDS: list[tuple[str, Body]] = [
    ("subnets", lambda a, b: {"cidr": "10.9.0.0/24", "name": "Servers", "band": "blue", "notes": "core"}),
    ("services", lambda a, b: {"name": "SMB", "system_id": a, "port": "445", "notes": "file shares"}),
    ("trusts", lambda a, b: {"from_system_id": a, "to_system_id": b, "label": "domain trust", "notes": ""}),
    ("baselines", lambda a, b: {"system_id": a, "text": "Backups run at 02:00 every night"}),
]
CHANGES: list[tuple[str, dict[str, Any], str]] = [
    ("subnets", {"name": "Server VLAN"}, "cidr"),
    ("services", {"port": "139"}, "system_id"),
    ("trusts", {"label": "forest trust"}, "to_system_id"),
    ("baselines", {"text": "Backups run at 03:00"}, "system_id"),
]


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def systems(org) -> tuple[str, str]:
    """Two systems of the team, made by hand: DC-9 (10.9.0.10) and FS-9 (10.9.0.11)."""
    a = org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/systems",
        json={"label": "DC-9", "identifiers": [{"type": "ip", "value": "10.9.0.10"}]},
    )
    b = org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/systems",
        json={"label": "FS-9", "identifiers": [{"type": "ip", "value": "10.9.0.11"}]},
    )
    return a["id"], b["id"]


def _rows(org: SmallOrg, kind: str) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/environment/{kind}"))


def _create(org: SmallOrg, kind: str, body: dict[str, Any]) -> Any:
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/{kind}", json=body)


def _system(org: SmallOrg, system_id: str) -> Any:
    return org.lead.ok("get", f"/v1/systems/{system_id}")


@pytest.mark.parametrize(("kind", "body"), KINDS, ids=[k for k, _ in KINDS])
def test_a_member_adds_a_row_of_each_kind(org, systems, kind, body):
    sent = body(*systems)

    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/{kind}", json=sent)

    assert r.status_code == 201
    assert r.json()["workspace_id"] == org.ws_id and {k: r.json()[k] for k in sent} == sent
    assert [row["id"] for row in _rows(org, kind)] == [r.json()["id"]]


@pytest.mark.parametrize(("kind", "change", "kept"), CHANGES, ids=[c[0] for c in CHANGES])
def test_an_edit_changes_only_the_fields_sent(org, systems, kind, change, kept):
    created = _create(org, kind, dict(KINDS)[kind](*systems))

    edited = org.lead.ok("patch", f"/v1/workspaces/{org.ws_id}/environment/{kind}/{created['id']}", json=change)

    assert {k: edited[k] for k in change} == change
    assert edited[kept] == created[kept] and edited[kept]
    assert _rows(org, kind) == [edited]


@pytest.mark.parametrize(("kind", "body"), KINDS, ids=[k for k, _ in KINDS])
def test_a_member_deletes_a_row(org, systems, kind, body):
    created = _create(org, kind, body(*systems))

    r = org.lead.delete(f"/v1/workspaces/{org.ws_id}/environment/{kind}/{created['id']}")

    assert r.status_code == 200 and r.json() == {"ok": True}
    assert not _rows(org, kind)
    entry = org.admin.ok("get", f"/v1/admin/audit?action=environment.{kind}.deleted")[0]
    assert entry["target_id"] == created["id"]


@pytest.mark.parametrize(
    ("method", "path"),
    [("get", ""), ("post", ""), ("patch", "/row_1"), ("delete", "/row_1")],
)
def test_an_unknown_kind_of_row_is_not_found(org, method, path):
    r = org.lead.request(method.upper(), f"/v1/workspaces/{org.ws_id}/environment/printers{path}", json={})

    assert r.status_code == 404


@pytest.mark.parametrize(
    ("sent", "stored"),
    [
        ("10.9.0.7/24", "10.9.0.0/24"),
        (" 10.9.0.0/16 ", "10.9.0.0/16"),
        ("10.9.0.7/32", "10.9.0.7/32"),
        ("2001:db8::/32", "2001:db8::/32"),
    ],
    ids=["host bits", "spaces", "a /32", "IPv6"],
)
def test_a_subnet_is_stored_as_its_network(org, sent, stored):
    assert _create(org, "subnets", {"cidr": sent})["cidr"] == stored


@pytest.mark.parametrize(
    "body",
    [{"cidr": "not-a-cidr"}, {"cidr": ""}, {"cidr": "10.9.0.0/33"}, {"cidr": "10.9.0.256/24"}, {"name": "No range"}],
    ids=["text", "empty", "prefix 33", "octet 256", "missing"],
)
def test_a_subnet_needs_a_valid_cidr(org, body):
    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/subnets", json=body)

    assert (
        r.status_code == 422 and r.json()["detail"] == "The subnet must be a network in CIDR form, such as 10.0.0.0/24"
    )
    assert not _rows(org, "subnets")


def test_an_edit_to_a_bad_cidr_is_refused_and_changes_nothing(org):
    created = _create(org, "subnets", {"cidr": "10.9.0.0/24", "name": "Servers"})

    r = org.lead.patch(
        f"/v1/workspaces/{org.ws_id}/environment/subnets/{created['id']}", json={"cidr": "10.9.0.0/40", "name": "X"}
    )

    assert r.status_code == 422
    assert _rows(org, "subnets") == [created]


@pytest.mark.parametrize(
    "body",
    [{"from_system_id": "{a}"}, {"to_system_id": "{a}"}, {"label": "no systems"}],
    ids=["no target", "no source", "neither"],
)
def test_a_trust_needs_two_systems(org, systems, body):
    sent = {k: v.format(a=systems[0]) for k, v in body.items()}

    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/trusts", json=sent)

    assert r.status_code == 422 and r.json()["detail"] == "A trust needs two systems"


def test_an_edit_that_drops_a_trusts_system_is_refused(org, systems):
    created = _create(org, "trusts", {"from_system_id": systems[0], "to_system_id": systems[1]})

    r = org.lead.patch(f"/v1/workspaces/{org.ws_id}/environment/trusts/{created['id']}", json={"to_system_id": None})

    assert r.status_code == 422 and _rows(org, "trusts") == [created]


@pytest.mark.parametrize(("kind", "field"), [("services", "system_id"), ("trusts", "to_system_id")])
def test_a_row_cannot_name_another_teams_system(org, systems, kind, field):
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = lead2.ok("post", f"/v1/workspaces/{ws2}/systems", json={"label": "THEIR-01"})
    body = {**dict(KINDS)[kind](*systems), field: theirs["id"]}

    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/{kind}", json=body)

    assert r.status_code == 422 and r.json()["detail"] == "That system is not in this workspace"


def test_fields_outside_the_kind_are_ignored(org):
    ws2 = org.workspace("Second team")

    created = _create(org, "subnets", {"cidr": "10.9.0.0/24", "workspace_id": ws2, "id": "sub_mine", "port": "22"})

    assert created["workspace_id"] == org.ws_id and created["id"] != "sub_mine" and "port" not in created


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_another_teams_row_is_not_found(org, method):
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = lead2.ok("post", f"/v1/workspaces/{ws2}/environment/subnets", json={"cidr": "10.20.0.0/16"})

    r = org.lead.request(
        method.upper(), f"/v1/workspaces/{org.ws_id}/environment/subnets/{theirs['id']}", json={"name": "Mine"}
    )

    assert r.status_code == 404
    assert lead2.ok("get", f"/v1/workspaces/{ws2}/environment/subnets") == [theirs]


def _accept_reviewed(org: SmallOrg, edit: Callable[[dict[str, Any]], dict[str, Any]]) -> Any:
    """Upload the asset list, build its map proposal, and accept the reviewer's edited copy of it;
    returns what accepting made."""
    up = org.lead.post(
        f"/v1/workspaces/{org.ws_id}/environment/uploads", files={"file": ("cmdb.csv", io.BytesIO(CSV), "text/csv")}
    ).json()
    proposal = org.lead.ok("post", f"/v1/environment/uploads/{up['id']}/build-map")["proposal"]
    return org.lead.ok("post", f"/v1/environment/uploads/{up['id']}/proposal/accept", json={"proposal": edit(proposal)})


def _systems(org: SmallOrg) -> dict[str, Any]:
    return {x["label"]: x for x in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems")}


def _diagram_link(org: SmallOrg) -> Any:
    """A link a reviewed diagram proposal drew between DC-9 and FS-9 (not a trust)."""
    _accept_reviewed(org, lambda proposal: {**proposal, "links": [{"from": "DC-9", "to": "FS-9"}]})
    return next(e for e in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["edges"] if e["kind"] == "link")


@pytest.mark.regression
@pytest.mark.parametrize("kind", ["toaster", 42, ["vm"]], ids=["unknown", "a number", "a list"])
def test_a_reviewed_host_of_an_unknown_kind_becomes_a_plain_host(org, kind):
    """Regression for KD-10: a reviewer's edited map proposal created a system whose kind is
    outside SystemKind; only systems already on the map had their kind checked."""
    host = {"hostname": "ODD-9", "ip": "10.9.0.99", "kind": kind}

    _accept_reviewed(org, lambda proposal: {**proposal, "hosts": [*proposal["hosts"], host]})

    nodes = {n["label"]: n for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"]}
    assert nodes["ODD-9"]["kind"] == "host"


def test_a_diagram_link_is_not_listed_as_a_trust(org):
    _diagram_link(org)

    assert not _rows(org, "trusts")


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_a_diagram_link_cannot_be_edited_as_a_trust(org, method):
    link = _diagram_link(org)

    r = org.lead.request(
        method.upper(), f"/v1/workspaces/{org.ws_id}/environment/trusts/{link['id']}", json={"label": "x"}
    )

    assert r.status_code == 404
    assert any(e["id"] == link["id"] for e in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["edges"])


@pytest.mark.regression
@pytest.mark.parametrize(
    ("fields", "label", "field", "stored"),
    [
        ({"role": 42}, "ODD-9", "role", ""),
        ({"owner": ["IT"], "criticality": {"level": "high"}}, "ODD-9", "owner", ""),
        ({"hostname": 42}, "10.9.0.99", "role", ""),
        ({"subnet": ["10.9.0.0/24"]}, "ODD-9", "subnet_id", None),
        ({"runs_on": {"host": "DC-9"}}, "ODD-9", "runs_on_id", None),
    ],
    ids=["number", "list-and-object", "hostname-not-text", "subnet-not-text", "runs-on-not-text"],
)
def test_a_reviewed_host_field_that_is_not_text_counts_as_missing(org, fields, label, field, stored):
    """Regression (found while fixing KD-10): a reviewer's edited proposal with a field that is
    not text (a number, a list) failed the accept with a server error."""
    host = {"hostname": "ODD-9", "ip": "10.9.0.99", **fields}

    _accept_reviewed(org, lambda proposal: {**proposal, "hosts": [*proposal["hosts"], host]})

    assert _systems(org)[label][field] == stored


@pytest.mark.parametrize(
    ("edit", "made"),
    [
        ({"hosts": {"DC-9": {"ip": "10.9.0.10"}}}, {"systems_created": 0, "subnets": 0, "links": 0}),
        ({"hosts": ["DC-9", 42, None]}, {"systems_created": 0, "subnets": 0, "links": 0}),
        ({"links": ["DC-9", {"from": 9, "to": "FS-9"}]}, {"systems_created": 2, "subnets": 0, "links": 0}),
        ({"subnets": ["10.9.0.0/24", {"cidr": 42}, {"name": "x"}]}, {"systems_created": 2, "subnets": 0, "links": 0}),
    ],
    ids=["hosts-not-a-list", "hosts-not-objects", "links-not-objects", "subnets-not-objects"],
)
def test_a_reviewed_proposal_skips_rows_it_cannot_read(org, edit, made):
    result = _accept_reviewed(org, lambda proposal: {**proposal, **edit})

    assert {k: result[k] for k in made} == made


def test_a_reviewed_subnet_name_that_is_not_text_is_left_blank(org):
    _accept_reviewed(org, lambda proposal: {**proposal, "subnets": [{"cidr": "10.9.0.0/24", "name": ["Servers"]}]})

    assert [(r["cidr"], r["name"]) for r in _rows(org, "subnets")] == [("10.9.0.0/24", "")]


def test_a_grey_subnet_turns_its_systems_grey_and_deleting_it_turns_them_back(org, systems):
    assert _system(org, systems[0])["band"] == "blue"  # a system added by hand is inventory
    grey = _create(org, "subnets", {"cidr": "10.9.0.0/24", "band": "grey"})
    assert _system(org, systems[0])["band"] == "grey" and _system(org, systems[0])["subnet_id"] == grey["id"]

    org.lead.ok("delete", f"/v1/workspaces/{org.ws_id}/environment/subnets/{grey['id']}")

    assert _system(org, systems[0])["band"] == "blue"


@pytest.mark.regression
def test_deleting_a_subnet_takes_its_systems_out_of_it(org, systems):
    """Regression for KD-12: after a subnet was deleted, its systems still named it as their subnet."""
    subnet = _create(org, "subnets", {"cidr": "10.9.0.0/24"})

    org.lead.ok("delete", f"/v1/workspaces/{org.ws_id}/environment/subnets/{subnet['id']}")

    assert _system(org, systems[0])["subnet_id"] is None


def test_deleting_a_subnet_moves_its_systems_to_a_wider_one_that_holds_them(org, systems):
    wide = _create(org, "subnets", {"cidr": "10.9.0.0/16"})
    narrow = _create(org, "subnets", {"cidr": "10.9.0.0/24"})
    assert _system(org, systems[0])["subnet_id"] == narrow["id"]

    org.lead.ok("delete", f"/v1/workspaces/{org.ws_id}/environment/subnets/{narrow['id']}")

    assert _system(org, systems[0])["subnet_id"] == wide["id"]


def _move_subnet(org: SmallOrg, subnet: Any, cidr: str) -> None:
    org.lead.ok("patch", f"/v1/workspaces/{org.ws_id}/environment/subnets/{subnet['id']}", json={"cidr": cidr})


@pytest.mark.regression
def test_a_subnet_moved_off_its_systems_lets_them_go(org, systems):
    """Regression (found while fixing KD-12): a subnet edited to a CIDR that no longer holds its
    systems stayed their subnet."""
    subnet = _create(org, "subnets", {"cidr": "10.9.0.0/24"})

    _move_subnet(org, subnet, "10.8.0.0/24")

    assert _system(org, systems[0])["subnet_id"] is None


def test_a_subnet_moved_off_its_systems_hands_them_to_a_wider_one(org, systems):
    wide = _create(org, "subnets", {"cidr": "10.9.0.0/16"})
    narrow = _create(org, "subnets", {"cidr": "10.9.0.0/24"})

    _move_subnet(org, narrow, "10.8.0.0/24")

    assert _system(org, systems[0])["subnet_id"] == wide["id"]


def test_a_subnet_widened_keeps_its_systems(org, systems):
    subnet = _create(org, "subnets", {"cidr": "10.9.0.0/24"})

    _move_subnet(org, subnet, "10.9.0.0/23")

    assert _system(org, systems[0])["subnet_id"] == subnet["id"]


def test_a_subnet_moved_keeps_a_system_without_an_address_put_there_by_hand(org):
    subnet = _create(org, "subnets", {"cidr": "10.9.0.0/24"})
    printer = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": "PRN-1"})
    org.lead.ok("patch", f"/v1/systems/{printer['id']}", json={"subnet_id": subnet["id"]})

    _move_subnet(org, subnet, "10.8.0.0/24")

    assert _system(org, printer["id"])["subnet_id"] == subnet["id"]


def test_editing_a_subnet_re_bands_its_systems(org, systems):
    grey = _create(org, "subnets", {"cidr": "10.9.0.0/24", "band": "grey"})

    org.lead.ok("patch", f"/v1/workspaces/{org.ws_id}/environment/subnets/{grey['id']}", json={"band": "blue"})

    assert _system(org, systems[0])["band"] == "blue"


def test_intel_reads_a_teams_rows_but_cannot_add_one(org):
    created = _create(org, "subnets", {"cidr": "10.9.0.0/24"})

    listed = org.intel_lead.get(f"/v1/workspaces/{org.ws_id}/environment/subnets")
    added = org.intel_lead.post(f"/v1/workspaces/{org.ws_id}/environment/subnets", json={"cidr": "10.8.0.0/24"})

    assert listed.status_code == 200 and listed.json() == [created]
    assert added.status_code == 403  # Intel sees the workspace, so it is refused, not "not found"


def test_another_team_neither_reads_nor_adds_rows(org):
    _create(org, "subnets", {"cidr": "10.9.0.0/24"})
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])

    listed = lead2.get(f"/v1/workspaces/{org.ws_id}/environment/subnets")
    added = lead2.post(f"/v1/workspaces/{org.ws_id}/environment/subnets", json={"cidr": "10.8.0.0/24"})

    assert listed.status_code == 404 and added.status_code == 404


def test_a_service_account_with_systems_read_lists_rows_but_cannot_add_one(org):
    created = _create(org, "subnets", {"cidr": "10.9.0.0/24"})
    headers = org.bearer(org.api_client(["systems:read"]))

    listed = org.anon.get(f"/v1/workspaces/{org.ws_id}/environment/subnets", headers=headers)
    added = org.anon.post(
        f"/v1/workspaces/{org.ws_id}/environment/subnets", headers=headers, json={"cidr": "10.8.0.0/24"}
    )

    assert listed.status_code == 200 and listed.json() == [created]
    assert added.status_code == 403 and added.json()["detail"] == "Service accounts cannot act as workspace members"


@pytest.mark.regression
@pytest.mark.parametrize(("kind", "field"), [("services", "name"), ("baselines", "text")])
def test_a_row_without_its_text_field_is_saved_blank(org, kind, field):
    """Regression: a service sent without a name, or a baseline without its text, answered 500
    (the column can't be null); the form sends them blank, so the API saves them blank too."""
    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/{kind}", json={})

    assert r.status_code == 201 and r.json()[field] == ""


# A body of each kind with one field of the wrong type: the field named last.
WRONG_TYPES: list[tuple[str, dict[str, Any]]] = [
    ("subnets", {"cidr": 10}),
    ("subnets", {"cidr": "10.9.0.0/24", "is_blue": "maybe"}),
    ("subnets", {"cidr": "10.9.0.0/24", "band": "maybe"}),
    ("subnets", {"cidr": "10.9.0.0/24", "name": ["Servers"]}),
    ("services", {"name": {"en": "SMB"}}),
    ("services", {"name": "SMB", "port": [445]}),
    ("services", {"name": "SMB", "system_id": 7}),
    ("trusts", {"to_system_id": "sys_x", "from_system_id": ["sys_y"]}),
    ("baselines", {"text": 42}),
]


@pytest.mark.regression
@pytest.mark.parametrize(("kind", "body"), WRONG_TYPES, ids=[f"{k}-{list(b)[-1]}" for k, b in WRONG_TYPES])
def test_a_row_field_of_the_wrong_type_is_refused(org, kind, body):
    """Regression: a field of the wrong type (a number for a CIDR, a list for a port) answered 500,
    or was stored as sent, rather than 422."""
    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/{kind}", json=body)

    assert r.status_code == 422 and not _rows(org, kind)


@pytest.mark.regression
def test_an_edit_with_a_field_of_the_wrong_type_is_refused_and_changes_nothing(org):
    """Regression: an edit with a field of the wrong type answered 500."""
    created = _create(org, "subnets", {"cidr": "10.9.0.0/24", "name": "Servers"})

    r = org.lead.patch(
        f"/v1/workspaces/{org.ws_id}/environment/subnets/{created['id']}", json={"name": {"en": "Server VLAN"}}
    )

    assert r.status_code == 422 and _rows(org, "subnets") == [created]


LIMITS: list[tuple[str, str, int]] = [
    ("subnets", "name", 200),
    ("services", "name", 200),
    ("services", "port", 40),
    ("trusts", "label", 120),
]


def _at_length(org: SmallOrg, systems: tuple[str, str], kind: str, field: str, length: int) -> Any:
    body = dict(dict(KINDS)[kind](*systems), **{field: "x" * length})
    return org.lead.post(f"/v1/workspaces/{org.ws_id}/environment/{kind}", json=body)


@pytest.mark.parametrize(("kind", "field", "limit"), LIMITS, ids=[f"{k}-{f}" for k, f, _ in LIMITS])
def test_a_row_field_at_its_length_limit_is_saved(org, systems, kind, field, limit):
    r = _at_length(org, systems, kind, field, limit)

    assert r.status_code == 201 and r.json()[field] == "x" * limit


@pytest.mark.regression
@pytest.mark.parametrize(("kind", "field", "limit"), LIMITS, ids=[f"{k}-{f}" for k, f, _ in LIMITS])
def test_a_row_field_over_its_length_limit_is_refused(org, systems, kind, field, limit):
    """Regression: a value longer than its column was stored whole on SQLite and answered 500 on
    PostgreSQL."""
    r = _at_length(org, systems, kind, field, limit + 1)

    assert r.status_code == 422 and not _rows(org, kind)
