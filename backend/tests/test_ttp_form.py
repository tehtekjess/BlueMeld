"""A TTP report's form (SPEC 4.14): the core checks a report must pass, what autofill takes from the
selected events and cards when a report is drafted, and the rules for editing its tactic and its
template values."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import Board, new_board
from small_org import SmallOrg, connection


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def board(org) -> Board:
    return new_board(org.lead, org.ws_id, complete=False)


def _report(org: SmallOrg, inv_id: str, **body: Any) -> Any:
    return org.lead.ok("post", f"/v1/investigations/{inv_id}/ttp-reports", json=body)


def _edit(org: SmallOrg, ttp_id: str, **changes: Any) -> Any:
    return org.lead.patch(f"/v1/ttp-reports/{ttp_id}", json=changes)


def _blocking(report: Any) -> set[str]:
    return {g["code"] for g in report["gaps"] if g["blocking"]}


def _connection(org: SmallOrg, board: Board, at: str, host: str, **extra: Any) -> Any:
    return connection(org.lead, board["id"], at, host, **extra)


def _connection_to(org: SmallOrg, board: Board, address: str) -> Any:
    """A connection from WKS-OPS-11 to `address`, which the event also names as an observable."""
    body = {
        "occurred_at": "2026-09-20T10:00:00Z",
        "kind": "connection",
        "source": {"type": "host", "value": "WKS-OPS-11"},
        "target": {"type": "ip", "value": address},
        "observables": [{"type": "ip", "value": address}],
    }
    return org.lead.ok("post", f"/v1/investigations/{board['id']}/events", json=body)


def _field_values(report: Any, key: str) -> list[str]:
    return [v["value"] for v in next(f for f in report["fields"] if f["key"] == key)["values"]]


# ---- the core checks ------------------------------------------------------------------------


def test_a_technique_with_several_tactics_needs_a_tactic(org, board):
    report = _report(org, board["id"], attack_id="T1078")

    assert (report["tactic"], "core_tactic" in _blocking(report)) == (None, True)


def test_a_picked_tactic_fills_the_tactic_item(org, board):
    report = _report(org, board["id"], attack_id="T1078", tactic="persistence")

    assert (report["tactic"], "core_tactic" in _blocking(report)) == ("persistence", False)


def test_a_technique_with_one_tactic_takes_it(org, board):
    report = _report(org, board["id"], attack_id="T1071.001")

    assert report["tactic"] == "command-and-control"


@pytest.mark.parametrize(("length", "gap"), [(9, True), (10, False)])
def test_a_behavior_needs_ten_characters(org, board, length, gap):
    report = _report(org, board["id"], attack_id="T1071.001", behavior="x" * length)

    assert ("core_behavior" in _blocking(report)) is gap


# ---- autofill ---------------------------------------------------------------------------------


def test_autofill_takes_the_time_range_and_the_first_events_precision(org, board):
    first = _connection(org, board, "2026-09-20T10:00:00Z", "WKS-1", precision="minute")
    last = _connection(org, board, "2026-09-21T10:00:00Z", "WKS-2", precision="second")

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[last["id"], first["id"]])

    assert (report["first_seen"], report["last_seen"], report["precision"]) == (
        "2026-09-20T10:00:00Z",
        "2026-09-21T10:00:00Z",
        "minute",
    )


def test_autofill_writes_an_empty_behavior_from_the_events_descriptions(org, board):
    one = _connection(org, board, "2026-09-20T10:00:00Z", "WKS-1", description_analyst="One.")
    two = _connection(org, board, "2026-09-21T10:00:00Z", "WKS-2", description_analyst="Two.")

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[one["id"], two["id"]])

    assert report["behavior"] == "One. Two."


def test_autofill_keeps_the_behavior_to_2000_characters(org, board):
    one = _connection(org, board, "2026-09-20T10:00:00Z", "WKS-1", description_analyst="a" * 1500)
    two = _connection(org, board, "2026-09-21T10:00:00Z", "WKS-2", description_analyst="b" * 1500)

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[one["id"], two["id"]])

    assert len(report["behavior"]) == 2000


DETECTION = (
    "Host: WKS-OPS-11\nUser: CORP\\r.lopez\nTactic: Execution\nTimestamp: 2026-10-01T10:00:00Z\n\nProcess: a.exe\n"
)
# longer than a suggested event's description
PROXY = f"2026-10-01T10:00:00Z proxy src=WKS-OPS-11 dst=198.51.100.140 agent={'x' * 600}\n"
KIBANA = '[{"@timestamp": "2026-10-01T10:00:00Z", "source": {"ip": "10.0.0.1"}, "message": "beacon"}]'
MAIL = (
    "From: billing@invoices.example\nTo: r.lopez@corp.example\nSubject: Overdue\n"
    "Date: Thu, 01 Oct 2026 09:41:12 +0000\n\nPlease pay.\n"
)


def _saved(org: SmallOrg, board: Board, text: str, **edits: Any) -> list[str]:
    """The text saved as findings with the events suggested for it, each changed as `edits` says; their ids."""
    findings = f"/v1/investigations/{board['id']}/findings"
    suggested = org.lead.ok("post", f"{findings}/preview", json={"text": text})["events"]
    events = [{k: v for k, v in {**e, **edits}.items() if k != "line_start"} for e in suggested]
    saved = org.lead.ok("post", findings, json={"source": "Splunk", "text": text, "events": events})
    return list(saved["event_ids"])


@pytest.mark.parametrize("text", [DETECTION, PROXY, KIBANA], ids=["a detection", "a log line", "json"])
def test_a_behavior_is_left_empty_when_the_events_only_repeat_their_log(org, board, text):
    """Regression: a report made from suggested events began with a page of raw log."""
    report = _report(org, board["id"], attack_id="T1071.001", event_ids=_saved(org, board, text))

    assert (report["behavior"], "core_behavior" in _blocking(report)) == ("", True)


def test_a_mails_delivery_is_described_in_the_behavior(org, board):
    report = _report(org, board["id"], attack_id="T1566.001", event_ids=_saved(org, board, MAIL))

    assert report["behavior"] == 'Email from billing@invoices.example to r.lopez@corp.example: "Overdue"'


def test_what_a_person_wrote_on_an_event_is_kept_beside_log_text(org, board):
    raw = _saved(org, board, DETECTION)
    told = _saved(org, board, PROXY, description_analyst="It called the server.")

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[*raw, *told])

    assert report["behavior"] == "It called the server."


def test_a_written_behavior_is_kept(org, board):
    one = _connection(org, board, "2026-09-20T10:00:00Z", "WKS-1", description_analyst="One.")

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[one["id"]], behavior="Our own words here")

    assert report["behavior"] == "Our own words here"


def test_an_internal_address_never_fills_an_ioc_field(org, board):
    event = _connection_to(org, board, "10.20.30.40")

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[event["id"]])

    assert _field_values(report, "c2_ip") == []


def test_an_external_address_fills_the_ioc_field(org, board):
    event = _connection_to(org, board, "203.0.113.40")

    report = _report(org, board["id"], attack_id="T1071.001", event_ids=[event["id"]])

    assert _field_values(report, "c2_ip") == ["203.0.113.40"]


def test_autofill_links_the_selected_cards_evidence(org, board):
    report = _report(org, board["id"], attack_id="T1071.001", card_ids=[board["card"]["id"]])

    assert [e["id"] for e in report["evidence"]] == [board["evidence"]["id"]]


# ---- editing the tactic and the template values ----------------------------------------------


def test_a_tactic_outside_the_technique_is_refused_with_its_message(org, board):
    report = _report(org, board["id"], attack_id="T1071.001")

    r = _edit(org, report["id"], tactic="impact")

    assert (r.status_code, r.json()["detail"]) == (422, "T1071.001 is not in tactic impact")


def test_changing_the_technique_keeps_a_tactic_it_shares(org, board):
    report = _report(org, board["id"], attack_id="T1078", tactic="persistence")

    edited = _edit(org, report["id"], attack_id="T1133").json()

    assert edited["tactic"] == "persistence"


def test_changing_the_technique_resets_a_tactic_it_lacks(org, board):
    report = _report(org, board["id"], attack_id="T1078", tactic="defense-evasion")

    edited = _edit(org, report["id"], attack_id="T1133").json()

    assert (edited["tactic"], "core_tactic" in _blocking(edited)) == (None, True)


def test_changing_to_a_one_tactic_technique_takes_its_tactic(org, board):
    report = _report(org, board["id"], attack_id="T1078", tactic="defense-evasion")

    edited = _edit(org, report["id"], attack_id="T1071.001").json()

    assert edited["tactic"] == "command-and-control"


def test_a_choice_must_be_one_of_its_options(org, board):
    report = _report(org, board["id"], attack_id="T1133", tactic="persistence")

    r = _edit(org, report["id"], template_values={"service": "Telnet"})

    assert (r.status_code, r.json()["detail"]) == (422, "Remote service is one of VPN, RDP gateway, Citrix, SSH, Other")


def test_a_choice_among_its_options_is_kept(org, board):
    report = _report(org, board["id"], attack_id="T1133", tactic="persistence")

    edited = _edit(org, report["id"], template_values={"service": "VPN"}).json()

    assert edited["template_values"] == {"service": "VPN"}


@pytest.mark.parametrize("empty", [None, ""], ids=["null", "empty"])
def test_an_empty_template_value_removes_it(org, board, empty):
    report = _report(org, board["id"], attack_id="T1078", tactic="persistence")
    _edit(org, report["id"], template_values={"logon_type": "10"})

    edited = _edit(org, report["id"], template_values={"logon_type": empty}).json()

    assert "logon_type" not in edited["template_values"]


def test_a_text_template_value_is_kept_to_2000_characters(org, board):
    report = _report(org, board["id"], attack_id="T1078", tactic="persistence")

    edited = _edit(org, report["id"], template_values={"logon_type": "x" * 2001}).json()

    assert len(edited["template_values"]["logon_type"]) == 2000
