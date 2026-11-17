"""Relations between two values ("resolves to", "parent of", "contains", "related to"): recording
one from either value, the evidence and note it carries, removing it, the audit trail, how a
board's values list them, and how one joins two boards on the mind map (SPEC 4.4, 4.8)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest

from bluemeld.db import utcnow
from bluemeld.observables.models import ObservableRelation
from bluemeld.serialize import iso

from conftest import UserClient, inv_by_prefix
from helpers import new_board
from small_org import SmallOrg

DOMAIN = "cdn-update.example"
# one asset-list row naming a host and its address
ASSET_ROW = b"hostname,ip\nWEB-01,10.4.2.20\n"
ADDRESS = "203.0.113.44"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _tag(c: UserClient, inv_id: str, type_: str, value: str) -> Any:
    return c.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": type_, "value": value})


def _relate(c: UserClient, a: str, b: str, **body: Any) -> Any:
    return c.post(f"/v1/observables/{a}/relations", json={"to_id": b, "verb": "resolves_to", **body})


def _row(c: UserClient, inv_id: str, value: str) -> Any:
    return next(o for o in c.ok("get", f"/v1/investigations/{inv_id}/observables") if o["value"] == value)


@pytest.fixture
def two_boards(org: SmallOrg) -> tuple[Any, Any, Any, Any]:
    """Board one tagged the domain, board two the address: nothing yet joins them."""
    one = new_board(org.lead, org.ws_id, "DNS for an odd domain", complete=False)
    two = new_board(org.lead, org.ws_id, "Firewall hits on an address", complete=False)
    return one, two, _tag(org.lead, one["id"], "domain", DOMAIN), _tag(org.lead, two["id"], "ip", ADDRESS)


def test_a_relation_lists_on_both_values_with_its_direction_and_note(org, two_boards):
    one, two, domain, address = two_boards

    r = _relate(org.lead, domain["id"], address["id"], note="Passive DNS, 2 Oct")

    assert r.status_code == 201
    out = _row(org.lead, one["id"], DOMAIN)["relations"]
    back = _row(org.lead, two["id"], ADDRESS)["relations"]
    assert [(x["verb"], x["direction"], x["other"]["value"], x["note"]) for x in out] == [
        ("resolves_to", "out", ADDRESS, "Passive DNS, 2 Oct")
    ]
    assert [(x["direction"], x["other"]["value"], x["id"]) for x in back] == [("in", DOMAIN, out[0]["id"])]
    assert org.lead.ok("get", f"/v1/observables/{address['id']}")["relations"][0]["direction"] == "in"


def test_relating_again_adds_evidence_and_a_new_note_cut_to_size(org, two_boards):
    one, _, domain, address = two_boards
    first = _relate(org.lead, domain["id"], address["id"], note="first").json()

    again = _relate(org.lead, domain["id"], address["id"], evidence_ids=[one["evidence"]["id"]], note="x" * 2500)

    assert again.json()["id"] == first["id"]
    rel = _row(org.lead, one["id"], DOMAIN)["relations"][0]
    assert rel["evidence_ids"] == [one["evidence"]["id"]] and rel["note"] == "x" * 2000


def test_evidence_must_be_live_on_the_teams_boards(org, two_boards):
    one, _, domain, address = two_boards
    other_ws = org.workspace("Second team")
    bob = org.person("bob@other.test", [{"role": "lead", "workspace_id": other_ws}])
    elsewhere = new_board(bob, other_ws, complete=False)["evidence"]["id"]
    gone = new_board(org.lead, org.ws_id, "Tombstoned", complete=False)["evidence"]["id"]
    org.lead.ok("post", f"/v1/evidence/{gone}/tombstone", json={"reason": "wrong host"})

    for ids in ([elsewhere], [gone], ["ev_nothing"]):
        r = _relate(org.lead, domain["id"], address["id"], evidence_ids=ids)
        assert (r.status_code, r.json()["detail"]) == (422, "Evidence must come from this team's boards")
    assert not _row(org.lead, one["id"], DOMAIN)["relations"]


def test_adding_and_removing_a_relation_are_audited(org, two_boards):
    _, _, domain, address = two_boards
    rel = _relate(org.lead, domain["id"], address["id"]).json()

    org.lead.ok("delete", f"/v1/observable-relations/{rel['id']}")

    added = org.admin.ok("get", "/v1/admin/audit?action=observable.related")[0]
    removed = org.admin.ok("get", "/v1/admin/audit?action=observable.unrelated")[0]
    assert added["target_id"] == domain["id"] and added["detail"] == {"to": address["id"], "verb": "resolves_to"}
    assert removed["target_id"] == domain["id"] and removed["detail"] == {"to": address["id"], "verb": "resolves_to"}
    assert not org.lead.ok("get", f"/v1/observables/{domain['id']}")["relations"]


def _chart(org: SmallOrg) -> Any:
    return org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/chart")


def test_a_relation_between_values_on_two_boards_joins_them_on_the_mind_map(org, two_boards):
    one, two, domain, address = two_boards
    before = _chart(org)
    assert not before["observables"] and not before["groups"]  # each value is on one board only

    _relate(org.lead, domain["id"], address["id"])

    chart = _chart(org)
    assert {o["value"] for o in chart["observables"]} == {DOMAIN, ADDRESS}
    assert [(r["from"], r["to"], r["label"]) for r in chart["relations"]] == [
        (domain["id"], address["id"], "resolves to")
    ]
    assert [sorted(g["board_ids"]) for g in chart["groups"]] == [sorted([one["id"], two["id"]])]


def test_a_relation_between_two_values_of_one_board_is_not_drawn(org):
    board = new_board(org.lead, org.ws_id, "Both on one board", complete=False)
    domain, address = _tag(org.lead, board["id"], "domain", DOMAIN), _tag(org.lead, board["id"], "ip", ADDRESS)

    _relate(org.lead, domain["id"], address["id"])

    chart = _chart(org)
    assert not chart["relations"] and not chart["groups"]
    assert not {DOMAIN, ADDRESS} & {o["value"] for o in chart["observables"]}


def test_relating_again_without_a_note_keeps_the_note(org, two_boards):
    one, _, domain, address = two_boards
    _relate(org.lead, domain["id"], address["id"], note="Passive DNS")

    _relate(org.lead, domain["id"], address["id"], evidence_ids=[one["evidence"]["id"]])

    assert _row(org.lead, one["id"], DOMAIN)["relations"][0]["note"] == "Passive DNS"


@pytest.mark.parametrize(
    "body, detail",
    [
        ({"verb": "owns"}, "The relation must be one of resolves_to, parent_of, contains, related_to"),
        ({"to_self": True}, "Relate two different observables in one workspace"),
    ],
    ids=["unknown verb", "itself"],
)
def test_a_relation_needs_a_known_verb_and_two_values(org, two_boards, body, detail):
    _, _, domain, address = two_boards
    to = domain["id"] if body.pop("to_self", False) else address["id"]

    r = org.lead.post(f"/v1/observables/{domain['id']}/relations", json={"to_id": to, "verb": "resolves_to", **body})

    assert (r.status_code, r.json()["detail"]) == (422, detail)


def test_a_relation_out_of_reach_is_as_unknown_as_one_that_never_was(app, db, demo, client_for, org):
    """Regression: deleting another organization's relation said "The workspace was not found",
    and a missing one "The relation was not found": the difference told them apart."""
    lee = client_for("lee")
    board = inv_by_prefix(demo, "Suspicious scheduled task")
    values = lee.ok("get", f"/v1/investigations/{board.id}/observables")
    rel = _relate(lee, values[0]["id"], values[1]["id"]).json()

    theirs = org.lead.delete(f"/v1/observable-relations/{rel['id']}")
    missing = org.lead.delete("/v1/observable-relations/999999")

    assert (theirs.status_code, theirs.json()["detail"]) == (404, "The relation was not found")
    assert (missing.status_code, missing.json()["detail"]) == (404, "The relation was not found")


def test_gold_reading_a_board_for_a_question_sees_no_links_to_other_values(demo, client_for):
    """Regression: a board's values carried their links to Gold, who reads the board only for an
    Ask Gold question; the other value, its IOC note and the link's note could come from boards
    Gold can't read."""
    lee, gus = client_for("lee"), client_for("gus")
    board = inv_by_prefix(demo, "Suspicious scheduled task")  # an open Ask Gold ticket: Gold reads it
    values = lee.ok("get", f"/v1/investigations/{board.id}/observables")
    elsewhere = lee.ok("get", f"/v1/workspaces/{demo['ws']['blue-1'].id}/observables", params={"q": "192.0.2.200"})[0]
    _relate(lee, values[0]["id"], elsewhere["id"], note="seen on the VPN board")

    gold_sees = gus.ok("get", f"/v1/investigations/{board.id}/observables")

    assert [o["relations"] for o in gold_sees] == [[] for _ in gold_sees]
    assert lee.ok("get", f"/v1/investigations/{board.id}/observables")[0]["relations"][0]["note"] == (
        "seen on the VPN board"
    )


def test_an_asset_list_never_replaces_a_persons_note(org):
    """Regression: an asset-list row naming a host and its address on two systems recorded "Named on
    one row of an asset list" over the note an analyst had written on the same relation."""
    web = org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/systems",
        json={"label": "WEB-01", "identifiers": [{"type": "host", "value": "WEB-01"}]},
    )
    org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/systems", json={"identifiers": [{"type": "ip", "value": "10.4.2.20"}]}
    )
    found = {
        o["value"]: o["id"]
        for o in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/observables", params={"q": ""})
        if o["value"] in {"web-01", "WEB-01", "10.4.2.20"}
    }
    name = next(v for k, v in found.items() if k.lower() == "web-01")
    _relate(org.lead, name, found["10.4.2.20"], note="Seen in the proxy log, ticket 123")

    org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/environment/systems/import",
        files={"file": ("assets.csv", ASSET_ROW, "text/csv")},
    )

    page = org.lead.ok("get", f"/v1/observables/{name}")
    assert web["id"] and [r["note"] for r in page["relations"]] == ["Seen in the proxy log, ticket 123"]


def test_the_search_for_a_value_puts_the_value_itself_first(org):
    """Regression: the search listed newest first, so twenty newer values that contained the value
    hid it from the Link dialog's twenty rows."""
    board = new_board(org.lead, org.ws_id, "Many subdomains", complete=False)
    exact = _tag(org.lead, board["id"], "domain", "evil.example")
    for i in range(3):
        _tag(org.lead, board["id"], "domain", f"evil.example.n{i}.test")
    for i in range(3):
        _tag(org.lead, board["id"], "domain", f"x{i}.evil.example")

    rows = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/observables", params={"q": "EVIL.example"})

    assert rows[0]["id"] == exact["id"]
    assert {r["value"] for r in rows[1:4]} == {f"evil.example.n{i}.test" for i in range(3)}


def test_a_chart_before_the_relation_was_made_does_not_join_the_boards(org, db, two_boards):
    one, two, domain, address = two_boards
    rel = _relate(org.lead, domain["id"], address["id"]).json()
    db.get(ObservableRelation, rel["id"]).created_at = utcnow() + timedelta(days=1)
    db.commit()

    then = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/chart", params={"at": iso(utcnow())})
    today = _chart(org)

    assert not then["groups"] and not then["relations"]
    assert [sorted(g["board_ids"]) for g in today["groups"]] == [sorted([one["id"], two["id"]])]


def test_a_relation_to_a_common_value_joins_nothing(org, two_boards):
    _, _, domain, address = two_boards
    _relate(org.lead, domain["id"], address["id"])

    org.lead.ok("patch", f"/v1/observables/{address['id']}", json={"common": True})

    chart = _chart(org)
    assert not chart["groups"] and not chart["relations"] and not chart["observables"]
