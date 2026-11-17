"""Deconfliction before a board is opened (SPEC 4.7): up to five boards of the workspace, ranked by
shared observables and then by how alike their text is, each with the reason it matched."""

from __future__ import annotations

from typing import Any

from small_org import SmallOrg

DECONFLICT = "/v1/workspaces/{ws}/investigations/deconflict"


def _board(org: SmallOrg, title: str) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})["investigation"]["id"]
    )


def _tag(org: SmallOrg, inv_id: str, value: str) -> Any:
    return org.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": "ip", "value": value})


def test_deconfliction_ranks_shared_observables_first_and_returns_five(app, db):
    org = SmallOrg(app, db)
    for n in range(6):
        _board(org, f"Beacon from staging {n}")
    shared = _board(org, "Unrelated title")
    _tag(org, shared, "198.51.100.7")

    got = org.lead.ok(
        "post", DECONFLICT.format(ws=org.ws_id), json={"title": "Beacon from staging", "text": "dst=198.51.100.7"}
    )

    assert len(got) == 5
    assert (got[0]["investigation"]["id"], got[0]["reason"], got[0]["shared_observables"]) == (
        shared,
        "observables",
        ["198.51.100.7"],
    )
    assert {g["reason"] for g in got[1:]} == {"text"}


def test_deconfliction_gives_both_reasons_and_skips_merged_boards_and_common_values(app, db):
    org = SmallOrg(app, db)
    both = _board(org, "Beacon from staging")
    _tag(org, both, "198.51.100.7")
    merged = _board(org, "Beacon from staging again")
    org.lead.ok("post", f"/v1/investigations/{merged}/merge", json={"into_id": both})
    common = _tag(org, _board(org, "Zzz"), "198.51.100.9")
    org.lead.ok("patch", f"/v1/observables/{common['id']}", json={"common": True})
    closed = _board(org, "Beacon from staging closed")
    org.lead.ok("post", f"/v1/investigations/{closed}/close", json={})

    got = org.lead.ok(
        "post",
        DECONFLICT.format(ws=org.ws_id),
        json={"title": "Beacon from staging", "text": "dst=198.51.100.7 and 198.51.100.9"},
    )

    assert {g["investigation"]["id"]: g["reason"] for g in got} == {both: "observables+text", closed: "text"}
