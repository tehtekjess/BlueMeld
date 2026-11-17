"""What a TTP report links to (SPEC 2, TTP report): systems in their roles, observables filed
under template fields or as general support, evidence, and cited events; only the team edits
them, and only while the report is a draft or returned and its board is open."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg, connection

UNDER_REVIEW = "The report is under review or accepted; the team edits it when it is returned or reopened"
BOARD_CLOSED = "The board is closed"
LINKS = ("systems", "observables", "evidence", "events")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def board(org) -> Any:
    """A board with a T1071.001 report citing WKS-OPS-11 beaconing to 198.51.100.99 at 10:00 on 20 September."""
    return new_board(org.lead, org.ws_id)


@pytest.fixture
def other_team(org) -> tuple[str, UserClient]:
    ws2 = org.workspace("Second team")
    return ws2, org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])


def _ttp(org: SmallOrg, board: Any) -> Any:
    return org.lead.ok("get", f"/v1/ttp-reports/{board['ttp']['id']}")


def _path(board: Any, tail: str = "") -> str:
    return f"/v1/ttp-reports/{board['ttp']['id']}{tail}"


def _filed(report: Any) -> set[tuple[str, str]]:
    return {(o["value"], o["field_key"]) for o in report["observables"]}


# ---- systems ------------------------------------------------------------------------------


def test_the_team_names_systems_by_id_or_by_identifier(org, board):
    wks = _ttp(org, board)["systems"][0]["system_id"]

    report = org.lead.ok(
        "put",
        _path(board, "/systems"),
        json={
            "systems": [
                {"system_id": wks, "role": "source"},
                {"type": "host", "value": "FS-01", "role": "target"},
                {"kind": "host", "value": "FS-01", "role": "target"},
            ]
        },
    )

    assert sorted((s["label"], s["role"]) for s in report["systems"]) == [("FS-01", "target"), ("WKS-OPS-11", "source")]


def test_naming_no_systems_clears_them(org, board):
    assert org.lead.ok("put", _path(board, "/systems"), json={"systems": []})["systems"] == []


@pytest.mark.parametrize(
    ("row", "detail"),
    [
        ({"type": "host", "value": "FS-01", "role": "victim"}, "The role must be source, target or affected"),
        ({"type": "host", "value": "FS-01"}, "The role must be source, target or affected"),
        ({"role": "affected"}, "Give a system_id or an identifier {type, value}"),
        ({"type": "host", "role": "affected"}, "Give a system_id or an identifier {type, value}"),
        ({"system_id": "sys_unknown", "role": "affected"}, "That system is not in this workspace"),
    ],
    ids=["unknown role", "no role", "no system", "no value", "unknown system"],
)
def test_a_system_row_needs_a_role_and_a_system_of_the_team(org, board, row, detail):
    before = _ttp(org, board)["systems"]

    r = org.lead.put(_path(board, "/systems"), json={"systems": [row]})

    assert r.status_code == 422 and r.json()["detail"] == detail
    assert _ttp(org, board)["systems"] == before


def test_a_system_of_another_team_cannot_be_named(org, board, other_team):
    ws2, lead2 = other_team
    theirs = lead2.ok("post", f"/v1/workspaces/{ws2}/systems", json={"label": "THEIR-01"})

    r = org.lead.put(_path(board, "/systems"), json={"systems": [{"system_id": theirs["id"], "role": "target"}]})

    assert r.status_code == 422 and r.json()["detail"] == "That system is not in this workspace"


def test_a_merged_system_is_named_as_the_system_it_became(org, board):
    survivor = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": "FS-01"})
    alias = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": "FS-01-OLD"})
    org.lead.ok("post", f"/v1/systems/{survivor['id']}/merge", json={"system_ids": [alias["id"]]})

    report = org.lead.ok(
        "put", _path(board, "/systems"), json={"systems": [{"system_id": alias["id"], "role": "target"}]}
    )

    assert [(s["system_id"], s["label"]) for s in report["systems"]] == [(survivor["id"], "FS-01")]


# ---- observables --------------------------------------------------------------------------


def test_a_new_observable_is_filed_under_its_field_beside_the_others(org, board):
    report = org.lead.ok(
        "post", _path(board, "/observables"), json={"type": "domain", "value": "bad.example", "field_key": "c2_domain"}
    )

    assert _filed(report) == {("bad.example", "c2_domain"), ("198.51.100.99", "c2_ip"), ("WKS-OPS-11", "")}


def test_an_observable_confirmed_from_the_report_lands_on_its_board(org, board):
    org.lead.ok(
        "post", _path(board, "/observables"), json={"type": "domain", "value": "bad.example", "field_key": "c2_domain"}
    )

    on_board = {o["value"] for o in org.lead.ok("get", f"/v1/investigations/{board['id']}/observables")}

    assert "bad.example" in on_board


def test_filing_on_a_report_with_ioc_flags_the_value(org, board):
    org.lead.ok(
        "post",
        _path(board, "/observables"),
        json={"type": "domain", "value": "bad.example", "field_key": "c2_domain", "ioc": True},
    )

    on_board = {o["value"]: o for o in org.lead.ok("get", f"/v1/investigations/{board['id']}/observables")}

    assert on_board["bad.example"]["ioc"] == "candidate"


def test_filing_a_supporting_observable_under_its_field_moves_it(org, board):
    host = next(o for o in _ttp(org, board)["observables"] if o["value"] == "198.51.100.99")
    org.lead.ok("delete", _path(board, f"/observables/{host['observable_id']}"))
    org.lead.ok("post", _path(board, "/observables"), json={"observable_id": host["observable_id"]})
    assert ("198.51.100.99", "") in _filed(_ttp(org, board))

    report = org.lead.ok(
        "post", _path(board, "/observables"), json={"observable_id": host["observable_id"], "field_key": "c2_ip"}
    )

    assert ("198.51.100.99", "c2_ip") in _filed(report) and ("198.51.100.99", "") not in _filed(report)


def test_a_single_valued_field_lets_go_of_its_old_value(org, board):
    report = org.lead.ok(
        "post", _path(board, "/observables"), json={"type": "ip", "value": "198.51.100.100", "field_key": "c2_ip"}
    )

    assert [v for v, k in _filed(report) if k == "c2_ip"] == ["198.51.100.100"]


def test_a_multi_valued_field_keeps_every_value(org, board):
    org.intel_lead.ok(
        "put",
        "/v1/intel/ttp-templates/T1071.001",
        json={
            "fields": [
                {"key": "c2_ip", "label": "C2 addresses", "kind": "observable", "types": ["ip"], "multiple": True}
            ]
        },
    )

    report = org.lead.ok(
        "post", _path(board, "/observables"), json={"type": "ip", "value": "198.51.100.100", "field_key": "c2_ip"}
    )

    assert sorted(v for v, k in _filed(report) if k == "c2_ip") == ["198.51.100.100", "198.51.100.99"]


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        (
            {"type": "ip", "value": "198.51.100.7", "field_key": "c2_server"},
            "c2_server is not an observable field of this template",
        ),
        (
            {"type": "ip", "value": "198.51.100.7", "field_key": "beacon_interval"},
            "beacon_interval is not an observable field of this template",
        ),
        ({"type": "domain", "value": "bad.example", "field_key": "c2_ip"}, "C2 address takes ip, not domain"),
        ({"observable_id": "obs_unknown"}, "That observable is not in this workspace"),
    ],
    ids=["unknown field", "not an observable field", "wrong type", "unknown observable"],
)
def test_an_observable_goes_only_under_a_field_that_takes_it(org, board, body, detail):
    before = _filed(_ttp(org, board))

    r = org.lead.post(_path(board, "/observables"), json=body)

    assert r.status_code == 422 and r.json()["detail"] == detail
    assert _filed(_ttp(org, board)) == before


def test_another_teams_observable_cannot_be_filed(org, board, other_team):
    ws2, lead2 = other_team
    theirs_board = new_board(lead2, ws2, complete=False)
    theirs = lead2.ok(
        "post", f"/v1/investigations/{theirs_board['id']}/observables", json={"type": "ip", "value": "198.51.100.8"}
    )

    r = org.lead.post(_path(board, "/observables"), json={"observable_id": theirs["id"]})

    assert r.status_code == 422 and r.json()["detail"] == "That observable is not in this workspace"


def test_filing_with_ioc_flags_the_observable(org, board):
    report = org.lead.ok(
        "post",
        _path(board, "/observables"),
        json={"type": "domain", "value": "bad.example", "field_key": "c2_domain", "ioc": True},
    )

    assert next(o for o in report["observables"] if o["value"] == "bad.example")["ioc"] != "unassessed"


def test_unfiling_from_one_field_keeps_the_others(org, board):
    ip = next(o for o in _ttp(org, board)["observables"] if o["value"] == "198.51.100.99")
    org.lead.ok("post", _path(board, "/observables"), json={"observable_id": ip["observable_id"]})

    report = org.lead.ok("delete", _path(board, f"/observables/{ip['observable_id']}?field_key=c2_ip"))

    assert ("198.51.100.99", "") in _filed(report) and ("198.51.100.99", "c2_ip") not in _filed(report)


def test_unfiling_without_a_field_takes_it_off_the_report(org, board):
    ip = next(o for o in _ttp(org, board)["observables"] if o["value"] == "198.51.100.99")

    report = org.lead.ok("delete", _path(board, f"/observables/{ip['observable_id']}"))

    assert "198.51.100.99" not in {v for v, _ in _filed(report)}


# ---- evidence and events ------------------------------------------------------------------


@pytest.fixture
def adjacent(org) -> Any:
    """Another board of the team, with its own evidence."""
    return new_board(org.lead, org.ws_id, title="Second beacon", host="WKS-OPS-12", ip="198.51.100.98", complete=False)


def test_evidence_from_another_board_of_the_team_is_linked_once(org, board, adjacent):
    org.lead.ok("post", _path(board, "/evidence"), json={"id": adjacent["evidence"]["id"]})

    report = org.lead.ok("post", _path(board, "/evidence"), json={"id": adjacent["evidence"]["id"]})

    assert [e["id"] for e in report["evidence"]].count(adjacent["evidence"]["id"]) == 1


def test_evidence_of_another_team_cannot_be_linked(org, board, other_team):
    ws2, lead2 = other_team
    theirs = new_board(lead2, ws2, complete=False)

    r = org.lead.post(_path(board, "/evidence"), json={"id": theirs["evidence"]["id"]})

    assert r.status_code == 422 and r.json()["detail"] == f"Evidence {theirs['evidence']['id']} is not on this board"


def test_unknown_evidence_cannot_be_linked(org, board):
    r = org.lead.post(_path(board, "/evidence"), json={"id": "ev_unknown"})

    assert r.status_code == 422 and r.json()["detail"] == "Evidence ev_unknown is not on this board"


def test_evidence_is_unlinked(org, board):
    report = org.lead.ok("delete", _path(board, f"/evidence/{board['evidence']['id']}"))

    assert board["evidence"]["id"] not in {e["id"] for e in report["evidence"]}


def test_citing_an_adjacent_boards_event_brings_its_evidence_systems_and_time(org, board, adjacent):
    early = connection(
        org.lead, adjacent["id"], "2026-09-19T08:00:00Z", "WKS-OPS-12", evidence_ids=[adjacent["evidence"]["id"]]
    )
    late = connection(org.lead, adjacent["id"], "2026-09-21T18:00:00Z", "WKS-OPS-13")

    org.lead.ok("post", _path(board, "/events"), json={"id": early["id"]})
    report = org.lead.ok("post", _path(board, "/events"), json={"id": late["id"]})

    assert {early["id"], late["id"]} <= {e["id"] for e in report["events"]}
    assert adjacent["evidence"]["id"] in {e["id"] for e in report["evidence"]}
    assert {"WKS-OPS-12", "WKS-OPS-13"} <= {s["label"] for s in report["systems"] if s["role"] == "source"}
    assert (report["first_seen"], report["last_seen"]) == ("2026-09-19T08:00:00Z", "2026-09-21T18:00:00Z")


def test_an_event_inside_the_time_range_leaves_it_as_it_is(org, board, adjacent):
    org.lead.ok(
        "post",
        _path(board, "/events"),
        json={"id": connection(org.lead, adjacent["id"], "2026-09-19T08:00:00Z", "WKS-1")["id"]},
    )
    org.lead.ok(
        "post",
        _path(board, "/events"),
        json={"id": connection(org.lead, adjacent["id"], "2026-09-21T08:00:00Z", "WKS-2")["id"]},
    )
    inside = connection(org.lead, adjacent["id"], "2026-09-20T12:00:00Z", "WKS-3")

    report = org.lead.ok("post", _path(board, "/events"), json={"id": inside["id"]})

    assert (report["first_seen"], report["last_seen"]) == ("2026-09-19T08:00:00Z", "2026-09-21T08:00:00Z")


def test_an_event_of_unknown_time_leaves_the_time_range_as_it_is(org, board, adjacent):
    undated = connection(org.lead, adjacent["id"], None, "WKS-OPS-14")

    report = org.lead.ok("post", _path(board, "/events"), json={"id": undated["id"]})

    assert (report["first_seen"], report["last_seen"]) == ("2026-09-20T10:00:00Z", "2026-09-20T10:00:00Z")
    assert undated["id"] in {e["id"] for e in report["events"]}


def test_citing_an_event_twice_cites_it_once(org, board):
    report = org.lead.ok("post", _path(board, "/events"), json={"id": board["event"]["id"]})

    assert [e["id"] for e in report["events"]] == [board["event"]["id"]]


@pytest.mark.parametrize("event_id", ["evt_unknown", "{theirs}"], ids=["unknown", "another team's"])
def test_only_the_teams_events_are_cited(org, board, other_team, event_id):
    ws2, lead2 = other_team
    theirs = new_board(lead2, ws2, complete=False)
    their_event = connection(lead2, theirs["id"], "2026-09-24T10:00:00Z", "THEIR-01")

    r = org.lead.post(_path(board, "/events"), json={"id": event_id.format(theirs=their_event["id"])})

    assert r.status_code == 422 and r.json()["detail"] == "That event is not on this board"


def test_an_uncited_event_leaves_its_evidence_and_systems(org, board):
    before = _ttp(org, board)

    report = org.lead.ok("delete", _path(board, f"/events/{board['event']['id']}"))

    assert report["events"] == []
    assert report["evidence"] == before["evidence"] and report["systems"] == before["systems"]


# ---- who edits, and when -------------------------------------------------------------------


Ids = dict[str, str]
EDITS: list[tuple[str, str, Callable[[Ids], Any]]] = [
    ("put", "/systems", lambda ids: {"systems": []}),
    ("post", "/observables", lambda ids: {"type": "domain", "value": "bad.example"}),
    ("delete", "/observables/{obs}", lambda ids: None),
    ("post", "/evidence", lambda ids: {"id": ids["ev"]}),
    ("delete", "/evidence/{ev}", lambda ids: None),
    ("post", "/events", lambda ids: {"id": ids["evt"]}),
    ("delete", "/events/{evt}", lambda ids: None),
]


def _edit(c: UserClient, board: Any, method: str, tail: str, body: Callable[[Ids], Any]) -> Any:
    report = c.get(_path(board)).json()
    ids = {"obs": report["observables"][0]["observable_id"], "ev": board["evidence"]["id"], "evt": board["event"]["id"]}
    return c.request(method.upper(), _path(board, tail.format(**ids)), json=body(ids))


@pytest.mark.parametrize(("method", "tail", "body"), EDITS, ids=[f"{m} {t}" for m, t, _ in EDITS])
def test_a_report_under_review_refuses_link_edits(org, board, method, tail, body):
    org.lead.ok("post", _path(board, "/submit"))

    r = _edit(org.lead, board, method, tail, body)

    assert r.status_code == 409 and r.json()["detail"] == UNDER_REVIEW


@pytest.mark.parametrize(("method", "tail", "body"), EDITS, ids=[f"{m} {t}" for m, t, _ in EDITS])
def test_the_intel_cell_does_not_edit_the_teams_links(org, board, method, tail, body):
    r = _edit(org.intel_lead, board, method, tail, body)

    assert r.status_code == 403 and r.json()["detail"] == "Only the workspace's hunters can do this"


def _close(org: SmallOrg, board: Any) -> None:
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close", json={"reason": "hunt finished"})


@pytest.mark.regression
@pytest.mark.parametrize(("method", "tail", "body"), EDITS, ids=[f"{m} {t}" for m, t, _ in EDITS])
def test_a_closed_boards_draft_refuses_link_edits(org, board, method, tail, body):
    """Regression for SPEC A.1 #2: the API let the team edit a draft TTP report whose board was
    closed, which the board page does not offer."""
    _close(org, board)
    before = _ttp(org, board)

    r = _edit(org.lead, board, method, tail, body)

    assert r.status_code == 409 and r.json()["detail"] == BOARD_CLOSED
    after = _ttp(org, board)
    assert [after[k] for k in LINKS] == [before[k] for k in LINKS]


@pytest.mark.regression
@pytest.mark.parametrize(
    "fields",
    [{"behavior": "Beacons every minute"}, {"confidence": "high"}, {"template_values": {"beacon_interval": "60"}}],
    ids=["text", "confidence", "template value"],
)
def test_a_closed_boards_draft_refuses_field_edits(org, board, fields):
    """Regression for SPEC A.1 #2: the API let the team edit a draft TTP report whose board was
    closed, which the board page does not offer."""
    _close(org, board)
    before = _ttp(org, board)

    r = org.lead.patch(_path(board), json=fields)

    assert r.status_code == 409 and r.json()["detail"] == BOARD_CLOSED
    assert {k: _ttp(org, board)[k] for k in fields} == {k: before[k] for k in fields}


def test_a_closed_boards_draft_may_still_be_withdrawn(org, board):
    _close(org, board)

    r = org.lead.post(_path(board, "/withdraw"), json={"reason": "No longer needed"})

    assert r.status_code == 200 and r.json()["raw_status"] == "withdrawn"
