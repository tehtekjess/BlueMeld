"""Links between boards (SPEC 2, Investigation links): related, same campaign, or duplicate; who
may link and unlink, and what a link may not be; and what consolidating a duplicate moves (4.12)."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, Board, new_board
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def alice(org: SmallOrg) -> UserClient:
    """An investigator (not a lead) of the team."""
    return org.person("alice@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _board(c: UserClient, ws_id: str, title: str, **body: Any) -> Any:
    return c.ok("post", f"/v1/workspaces/{ws_id}/investigations", json={"title": title, **body})["investigation"]


def _link(c: UserClient, inv_id: str, **body: Any) -> Any:
    return c.post(f"/v1/investigations/{inv_id}/links", json=body)


def _links(org: SmallOrg, inv_id: str) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/investigations/{inv_id}")["links"])


@pytest.fixture
def boards(org) -> tuple[Any, Any]:
    return _board(org.lead, org.ws_id, "Beacon"), _board(org.lead, org.ws_id, "Phish")


def test_the_team_links_two_boards_and_both_show_it(org, boards):
    a, b = boards

    r = _link(org.lead, a["id"], to_id=b["id"], relation="same_campaign", note="Same C2")

    assert r.status_code == 201 and r.json()["relation"] == "same_campaign" and r.json()["to_id"] == b["id"]
    out = _links(org, a["id"])[0]
    assert (out["direction"], out["other"]["id"], out["note"]) == ("out", b["id"], "Same C2")
    assert _links(org, b["id"])[0]["direction"] == "in"


def test_a_board_is_linked_by_its_number(org, boards):
    a, b = boards

    r = _link(org.lead, a["id"], to_number=b["number"])

    assert r.status_code == 201 and r.json() == {"id": r.json()["id"], "relation": "related", "to_id": b["id"]}


def test_linking_again_with_the_same_relation_returns_the_same_link(org, boards):
    a, b = boards
    first = _link(org.lead, a["id"], to_id=b["id"]).json()

    again = _link(org.lead, a["id"], to_id=b["id"]).json()
    other = _link(org.lead, a["id"], to_id=b["id"], relation="same_campaign").json()

    assert again["id"] == first["id"] and other["id"] != first["id"]
    assert len(_links(org, a["id"])) == 2


@pytest.mark.parametrize(
    ("body", "status", "detail"),
    [
        (
            {"to_id": "{b}", "relation": "sibling"},
            422,
            "The relation must be one of related, same_campaign, duplicate_of",
        ),
        ({"to_id": "{a}"}, 422, "A board cannot be linked to itself"),
        ({"relation": "related"}, 422, "Give the board to link to: its id (to_id) or its number (to_number)"),
        ({"to_number": "999"}, 404, "There is no board with that number"),
        ({"to_id": "inv_unknown"}, 404, "The investigation was not found"),
    ],
    ids=["unknown relation", "itself", "no target", "unknown number", "unknown board"],
)
def test_a_link_needs_another_known_board_and_a_known_relation(org, boards, body, status, detail):
    a, b = boards
    sent = {k: v.format(a=a["id"], b=b["id"]) for k, v in body.items()}

    r = _link(org.lead, a["id"], **sent)

    assert r.status_code == status and r.json()["detail"] == detail
    assert not _links(org, a["id"])


def test_a_board_opened_with_a_link_is_linked_at_once(org, boards):
    a, _ = boards

    b = _board(org.lead, org.ws_id, "Follow-up", link_to=a["id"], link_relation="same_campaign")

    assert [(x["relation"], x["other"]["id"]) for x in _links(org, b["id"])] == [("same_campaign", a["id"])]


def test_a_lead_marks_a_duplicate_by_consolidating_it(org, boards):
    a, b = boards

    r = _link(org.lead, b["id"], to_id=a["id"], relation="duplicate_of")

    assert r.status_code == 201 and r.json() == {"ok": True, "merged": True}
    assert [x["relation"] for x in _links(org, b["id"])] == ["duplicate_of"]


def test_an_investigator_may_not_mark_a_duplicate(org, alice, boards):
    a, b = boards

    r = _link(alice, b["id"], to_id=a["id"], relation="duplicate_of")

    assert r.status_code == 403 and r.json()["detail"] == "Only a lead or Intel can mark a duplicate"


def test_a_duplicate_link_cannot_be_deleted(org, boards):
    a, b = boards
    _link(org.lead, b["id"], to_id=a["id"], relation="duplicate_of")
    link = _links(org, b["id"])[0]

    r = org.lead.delete(f"/v1/links/{link['id']}")

    assert r.status_code == 409 and r.json()["detail"] == "Merges cannot be undone by deleting the link"
    assert len(_links(org, b["id"])) == 1


def test_a_duplicate_link_leaves_the_board_merged_into_the_other(org, boards):
    a, b = boards

    _link(org.lead, b["id"], to_id=a["id"], relation="duplicate_of")

    merged = org.lead.ok("get", f"/v1/investigations/{b['id']}")["investigation"]
    assert (merged["raw_status"], merged["merged_into_id"]) == ("merged", a["id"])


def test_a_board_is_not_merged_into_itself(org, boards):
    a, _ = boards

    r = org.lead.post(f"/v1/investigations/{a['id']}/merge", json={"into_id": a["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "Boards must be different and in the same workspace")


def test_intel_does_not_merge_boards_of_two_workspaces(org, boards):
    a, _ = boards
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = _board(lead2, ws2, "Theirs")

    r = org.intel_lead.post(f"/v1/intel/investigations/{a['id']}/merge", json={"into_id": theirs["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "Boards must be different and in the same workspace")


def test_an_investigator_removes_a_link_and_it_is_audited(org, alice, boards):
    a, b = boards
    link = _link(org.lead, a["id"], to_id=b["id"]).json()

    r = alice.delete(f"/v1/links/{link['id']}")

    assert r.status_code == 200 and not _links(org, a["id"]) and not _links(org, b["id"])
    entry = org.admin.ok("get", "/v1/admin/audit?action=link.deleted")[0]
    assert entry["target_id"] == a["id"] and entry["detail"] == {"relation": "related"}


def test_an_unknown_link_is_not_found(org):
    assert org.lead.delete("/v1/links/999999").status_code == 404


def test_another_team_neither_links_nor_unlinks_our_boards(org, boards):
    a, b = boards
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = _board(lead2, ws2, "Theirs")
    link = _link(org.lead, a["id"], to_id=b["id"]).json()

    from_ours = _link(lead2, a["id"], to_id=b["id"], relation="same_campaign")
    to_ours = _link(lead2, theirs["id"], to_id=a["id"])
    unlink = lead2.delete(f"/v1/links/{link['id']}")

    assert (from_ours.status_code, to_ours.status_code, unlink.status_code) == (404, 404, 404)
    assert len(_links(org, a["id"])) == 1


def test_a_team_links_only_within_its_workspace_but_intel_links_across(org, boards):
    a, _ = boards
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = _board(lead2, ws2, "Theirs")

    by_team = _link(org.lead, a["id"], to_id=theirs["id"])
    by_intel = _link(org.intel_lead, a["id"], to_id=theirs["id"], relation="same_campaign")

    assert by_team.status_code == 404
    assert by_intel.status_code == 201 and _links(org, a["id"])[0]["created_by_kind"] == "user"


def test_management_may_not_link_boards(org, boards):
    a, b = boards

    assert _link(org.mgmt, a["id"], to_id=b["id"]).status_code == 404


def test_a_service_account_links_boards_with_links_write(org, boards):
    a, b = boards
    headers = org.bearer(org.api_client(["links:write", "reports:read"]))

    r = org.anon.post(f"/v1/investigations/{a['id']}/links", headers=headers, json={"to_id": b["id"]})

    assert r.status_code == 201 and _links(org, a["id"])[0]["created_by_kind"] == "client"


def test_a_service_account_without_links_write_may_not_link(org, boards):
    a, b = boards
    headers = org.bearer(org.api_client(["reports:read"]))

    r = org.anon.post(f"/v1/investigations/{a['id']}/links", headers=headers, json={"to_id": b["id"]})

    assert (
        r.status_code == 403
        and r.json()["detail"] == "The token lacks the links:write scope; give the API client that scope"
    )


# ---- what a merge moves (SPEC 4.12) ---------------------------------------------------------


def _merge(org: SmallOrg, duplicate: str, survivor: str) -> Any:
    return org.lead.ok("post", f"/v1/investigations/{duplicate}/merge", json={"into_id": survivor})


def _survivor_and_duplicate(org: SmallOrg, *, complete: bool = False, **duplicate: Any) -> tuple[Board, Board]:
    """Two boards of the team: the survivor, and its duplicate (built as `new_board` builds it)."""
    survivor = new_board(org.lead, org.ws_id, title="Survivor", complete=complete)
    return survivor, new_board(org.lead, org.ws_id, title="Duplicate", complete=complete, **duplicate)


def test_a_merge_moves_hypotheses_remediations_and_requests(org):
    keep, dup = (b["id"] for b in _survivor_and_duplicate(org))
    hypothesis = org.lead.ok("post", f"/v1/investigations/{dup}/hypotheses", json={"text": "A second foothold"})
    remediation = org.lead.ok("post", f"/v1/investigations/{dup}/remediations", json={"text": "Reimage it"})
    request = org.lead.ok("post", f"/v1/investigations/{dup}/action-requests", json=URGENT_BLOCK_REQUEST)
    ticket = org.lead.ok("post", f"/v1/investigations/{dup}/assistance-requests", json={"question": "How?"})

    _merge(org, dup, keep)

    moved = {
        path: {x["id"] for x in org.lead.ok("get", f"/v1/investigations/{keep}/{path}")}
        for path in ("hypotheses", "remediations", "action-requests", "assistance-requests")
    }
    assert moved == {
        "hypotheses": {hypothesis["id"]},
        "remediations": {remediation["id"]},
        "action-requests": {request["id"]},
        "assistance-requests": {ticket["id"]},
    }


def test_a_merge_adds_the_duplicates_members_to_the_survivor(org, alice):
    keep = new_board(org.lead, org.ws_id, title="Survivor", complete=False)["id"]
    dup = new_board(alice, org.ws_id, title="Duplicate", complete=False)["id"]

    _merge(org, dup, keep)

    assert "Alice" in {m["name"] for m in org.lead.ok("get", f"/v1/investigations/{keep}/members")}


def test_a_merge_combines_the_evidence_of_an_observable_both_boards_had(org):
    keep, dup = _survivor_and_duplicate(org)
    for b in (keep, dup):
        body = {"type": "ip", "value": "198.51.100.99", "evidence_ids": [b["evidence"]["id"]]}
        org.lead.ok("post", f"/v1/investigations/{b['id']}/observables", json=body)

    _merge(org, dup["id"], keep["id"])

    observables = org.lead.ok("get", f"/v1/investigations/{keep['id']}/observables")
    assert [set(o["evidence_ids"]) for o in observables if o["value"] == "198.51.100.99"] == [
        {keep["evidence"]["id"], dup["evidence"]["id"]}
    ]


def test_a_merge_keeps_the_chips_of_the_duplicates_cards(org):
    keep, dup = _survivor_and_duplicate(org)

    _merge(org, dup["id"], keep["id"])

    card = next(c for c in org.lead.ok("get", f"/v1/investigations/{keep['id']}/cards") if c["id"] == dup["card"]["id"])
    assert {"WKS-OPS-11", "198.51.100.99"} <= {chip["value"] for chip in card["chips"]}


def test_a_merge_drops_the_duplicates_chart_position(org):
    keep, dup = (b["id"] for b in _survivor_and_duplicate(org))
    positions = [{"node_id": dup, "x": 0.2, "y": 0.3}, {"node_id": keep, "x": 0.5, "y": 0.5}]
    org.lead.ok("put", f"/v1/workspaces/{org.ws_id}/chart/positions", json={"positions": positions})

    _merge(org, dup, keep)

    assert set(org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/chart")["positions"]) == {keep}


def test_the_merge_card_names_the_duplicate_and_the_reports_that_moved(org):
    keep, dup = _survivor_and_duplicate(org, complete=True)
    number = org.lead.ok("get", f"/v1/investigations/{dup['id']}")["investigation"]["number"]

    out = _merge(org, dup["id"], keep["id"])

    cards = org.lead.ok("get", f"/v1/investigations/{keep['id']}/cards")
    body = next(c for c in cards if c["meta"].get("type") == "merge")["body"]
    pair = " / ".join(sorted([keep["ttp"]["id"], dup["ttp"]["id"]]))
    assert body.startswith(f"#{number} Duplicate was consolidated into this board")
    assert "1 TTP report(s) moved with it." in body and "These TTP drafts look like duplicates" in body
    assert (pair in body, out["likely_duplicate_ttps"]) == (True, [f"T1071.001: {pair}"])


def test_drafts_on_other_systems_are_not_likely_duplicates(org):
    keep, dup = _survivor_and_duplicate(org, complete=True, host="WKS-FIN-03", ip="198.51.100.97")

    out = _merge(org, dup["id"], keep["id"])

    assert out["likely_duplicate_ttps"] == []
