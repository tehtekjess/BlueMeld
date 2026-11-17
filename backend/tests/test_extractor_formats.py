"""The extractor and the timestamp reader on the formats tools export (SPEC 4.3): JSON and ECS
fields, CEF, Windows event XML, CIDR ranges, Apache access logs, month-first dates, and epoch times
under a time key. Hash algorithm names and CIDR network addresses are in
regression/test_extractor_misreads.py; Windows event XML and other tool output in
test_extractor_tools.py; the organization's internal domains in test_internal_domains_rules.py."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from bluemeld.boards.extractor import extract_observables
from bluemeld.boards.suggestions import suggest_events
from bluemeld.boards.timestamps import extract_times

pytestmark = pytest.mark.unit


def typed(text: str, known: set[str] | None = None) -> set[tuple[str, str | None, str]]:
    return {(f.type, f.subtype, f.value) for f in extract_observables(text, known)}


def times(text: str) -> list[tuple[str, str]]:
    return [(t.at.isoformat(), t.precision) for t in extract_times(text, default_year=2026)]


# ---- key-value fields ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        '{"user": "r.lopez", "host": "WKS-OPS-11"}',
        "{'user': 'r.lopez', 'host': 'WKS-OPS-11'}",
        '{"user.name": "r.lopez", "host.name": "WKS-OPS-11"}',
        '{"user": {"name": "r.lopez", "id": "S-1-5-21"}, "host": {"name": "WKS-OPS-11", "os": {"family": "windows"}}}',
        "CEF:0|Vendor|EDR|1.0|100|Logon|5|suser=r.lopez shost=WKS-OPS-11",
        '<Data Name="TargetUserName">r.lopez</Data><Data Name="WorkstationName">WKS-OPS-11</Data>',
    ],
    ids=["json", "python-dict", "ecs-dotted", "ecs-nested", "cef", "windows-xml"],
)
def test_user_and_host_fields_are_read_in_each_format(text):
    got = typed(text)

    assert ("user", "username", "r.lopez") in got
    assert ("host", "hostname", "WKS-OPS-11") in got


def test_ecs_names_a_users_account_under_winlog_event_data():
    got = typed('{"winlog": {"event_data": {"TargetUserName": "svc-backup", "SubjectUserName": "r.lopez"}}}')

    assert {("user", "username", "svc-backup"), ("user", "username", "r.lopez")} <= got


def test_cef_names_the_destination_user_and_host():
    got = typed("CEF:0|Vendor|FW|1.0|7|Session|3|duser=a.khan dhost=SRV-FILE-02 dst=10.4.1.10")

    assert ("user", "username", "a.khan") in got
    assert ("host", "hostname", "SRV-FILE-02") in got


def test_the_computer_element_of_windows_event_xml_is_a_host():
    got = typed("<System><EventID>4624</EventID><Computer>FILESRV</Computer></System>")

    assert ("host", "hostname", "FILESRV") in got


def test_a_json_escaped_domain_account_reads_as_one_backslash():
    got = typed('{"user": "CORP\\\\r.lopez"}')

    assert ("user", "domain_account", "CORP\\r.lopez") in got


def test_a_placeholder_user_in_windows_xml_names_nobody():
    got = typed('<Data Name="TargetUserName">-</Data><Data Name="IpAddress">10.4.2.17</Data>')

    assert {t for t, _, _ in got} == {"ip"}


# ---- more kinds of value ------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    ["dhcp ack 00:1a:2b:3c:4d:5e", "dhcp ack 00-1A-2B-3C-4D-5E", "arp 001a.2b3c.4d5e on Gi0/1"],
    ids=["colons", "dashes", "cisco"],
)
def test_a_mac_address_is_read_in_each_form(text):
    got = typed(text)

    assert ("mac", "mac", "00:1a:2b:3c:4d:5e") in got


@pytest.mark.parametrize(
    "text",
    [
        "at 12:34:56 the lease renewed",
        "fe80::1a:2b:3c:4d:5e",
        "aa:bb:cc:dd:ee:ff:00:11 fingerprint",
        "{6B29FC40-CA47-1067-B31D-00DD010662DA}",
        "00:1a-2b:3c-4d:5e",
    ],
    ids=["time", "ipv6", "longer-chain", "guid", "mixed-separators"],
)
def test_what_only_looks_like_a_mac_is_none(text):
    assert not any(t == "mac" for t, _, _ in typed(text))


@pytest.mark.parametrize("text", ["patch CVE-2024-3094 now", "patch cve-2024-3094 now"], ids=["upper", "lower"])
def test_a_cve_id_is_read(text):
    got = typed(text)

    assert ("cve", "cve", "CVE-2024-3094") in got
    assert not any(t == "host" for t, _, _ in got)


def test_message_ids_are_message_ids():
    got = typed(
        "Message-ID: <CAF123abc.456@mail.invoices.example>\n"
        "In-Reply-To: <x1@a.example>\n"
        "References: <x1@a.example> <x2@b.example>\n"
        "postfix/cleanup: 4F2A1: message-id=<20261001@relay.example>\n"
    )

    assert {v for t, _, v in got if t == "message_id"} == {
        "<CAF123abc.456@mail.invoices.example>",
        "<x1@a.example>",
        "<x2@b.example>",
        "<20261001@relay.example>",
    }


@pytest.mark.parametrize(
    ("text", "subtype"),
    [
        ("CEF:0|V|P|1|1|TLS|3|cs1Label=ja3 cs1=d41d8cd98f00b204e9800998ecf8427e", "ja3"),
        ("CEF:0|V|P|1|1|TLS|3|cs2=d41d8cd98f00b204e9800998ecf8427e cs2Label=ja3s", "ja3s"),
        ("CEF:0|V|P|1|1|TLS|3|cs1Label=note cs1=d41d8cd98f00b204e9800998ecf8427e", "md5"),
    ],
    ids=["label-before", "label-after", "no-hash-label"],
)
def test_a_cef_custom_field_hash_takes_its_label(text, subtype):
    assert ("hash", subtype, "d41d8cd98f00b204e9800998ecf8427e") in typed(text)


def test_a_domain_account_in_free_json_text_reads_as_one_backslash():
    got = typed('{"message": "An account was logged on: CAMPUS\\\\jdoe from LAB-PC-07"}')

    assert ("user", "domain_account", "CAMPUS\\jdoe") in got
    assert not any(t == "user" and v == "campus" for t, _, v in got)


# ---- pasted JSON records ------------------------------------------------------------------

KIBANA = """[
  {
    "@timestamp": "2026-10-01T10:00:00.000Z",
    "event": {"action": "connection_attempted", "created": "2026-10-01T10:00:09.000Z"},
    "host": {"name": "WKS-OPS-11"},
    "user": {"name": "r.lopez"},
    "source": {"ip": "10.4.2.17", "port": 51234},
    "destination": {"ip": "203.0.113.44", "port": 443}
  },
  {
    "@timestamp": "2026-10-01T10:05:00.000Z",
    "source": {"ip": "10.4.2.17"},
    "destination": {"ip": "198.51.100.23"}
  },
  {"message": "no time here"}
]"""


def test_pretty_printed_json_is_one_event_per_object_from_its_own_fields():
    s = suggest_events(KIBANA)

    assert [e["occurred_at"] for e in s] == ["2026-10-01T10:00:00Z", "2026-10-01T10:05:00Z"]
    assert s[0]["source"] == {"type": "ip", "value": "10.4.2.17"}
    assert s[0]["target"] == {"type": "ip", "value": "203.0.113.44"}
    assert s[0]["principal"] == {"type": "user", "subtype": "username", "value": "r.lopez"}
    assert s[1]["target"] == {"type": "ip", "value": "198.51.100.23"}
    assert KIBANA[s[0]["line_start"]] == "{" and KIBANA[s[1]["line_start"]] == "{"


def test_ndjson_is_one_event_per_line_from_its_nested_fields():
    text = (
        '{"ts": 1790848800, "source": {"ip": "10.4.2.17"}, "destination": {"ip": "203.0.113.44"}}\n'
        '{"ts": 1790849100, "destination": {"ip": "198.51.100.23"}, "source": {"ip": "10.4.2.17"}}\n'
    )

    s = suggest_events(text)

    assert [(e["source"], e["target"]) for e in s] == [
        ({"type": "ip", "value": "10.4.2.17"}, {"type": "ip", "value": "203.0.113.44"}),
        ({"type": "ip", "value": "10.4.2.17"}, {"type": "ip", "value": "198.51.100.23"}),
    ]
    assert [e["line_start"] for e in s] == [0, text.index("\n") + 1]


def test_one_pretty_printed_object_is_one_event():
    s = suggest_events('{\n  "@timestamp": "2026-10-01T10:00:00Z",\n  "host": {"name": "WKS-OPS-11"}\n}')

    assert len(s) == 1 and s[0]["target"] == {"type": "host", "value": "WKS-OPS-11"}


@pytest.mark.parametrize(
    ("text", "sources"),
    [
        ('{"a": 1}\n2026-10-01T10:00:00Z proxy src=10.4.2.17 dst=203.0.113.44', [{"type": "ip", "value": "10.4.2.17"}]),
        ("[1, 2]\n", []),
        ("[[[[", []),
    ],
    ids=["json-then-log", "array-of-numbers", "broken-json"],
)
def test_text_that_is_not_json_records_is_read_line_by_line(text, sources):
    assert [e["source"] for e in suggest_events(text)] == sources


# ---- registry keys ------------------------------------------------------------------------


def test_a_reg_exe_key_ends_before_its_switches():
    got = typed("reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run /v upd /d C:\\x.exe /f")

    assert ("registry", "key", "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run") in got


def test_a_registry_key_in_prose_ends_at_its_last_backslash_segment():
    got = typed("set HKCU\\Software\\Run to C:\\Users\\Public\\x.exe, then rebooted")

    assert ("registry", "key", "HKCU\\Software\\Run") in got
    assert ("process", "image", "x.exe") in got


# ---- ranges -------------------------------------------------------------------------------


def test_a_prefix_too_long_for_the_address_leaves_the_address():
    got = typed("odd 10.4.2.9/33 entry")

    assert ("ip", "ipv4", "10.4.2.9") in got


def test_an_event_never_takes_a_range_as_its_source_or_target():
    s = suggest_events("2026-10-01T10:00:00Z firewall blocked src=10.4.0.0/16 dst=203.0.113.44 dport=443")

    assert s[0]["source"] is None
    assert s[0]["target"] == {"type": "ip", "value": "203.0.113.44"}
    assert {"type": "ip", "subtype": "cidr", "value": "10.4.0.0/16"} in s[0]["observables"]


def test_ecs_source_and_destination_addresses_are_an_events_ends():
    s = suggest_events(
        '{"@timestamp": "2026-10-01T10:00:00Z", "destination.ip": "203.0.113.44", "source.ip": "10.4.2.17"}'
    )

    assert s[0]["source"] == {"type": "ip", "value": "10.4.2.17"}
    assert s[0]["target"] == {"type": "ip", "value": "203.0.113.44"}


def test_cef_source_and_destination_hosts_are_an_events_ends():
    s = suggest_events("2026-10-01T10:00:00Z CEF:0|V|P|1|1|Logon|3|dhost=SRV-FILE-02 shost=WKS-OPS-11")

    assert s[0]["source"] == {"type": "host", "value": "WKS-OPS-11"}
    assert s[0]["target"] == {"type": "host", "value": "SRV-FILE-02"}


# ---- timestamps ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            '10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 512',
            ("2026-10-01T10:00:00+00:00", "second"),
        ),
        ("[01/Oct/2026:12:00:00 +0200] GET /a", ("2026-10-01T10:00:00+00:00", "second")),
        ("Oct 01 2026 10:00:00 logon by r.lopez", ("2026-10-01T10:00:00+00:00", "second")),
        ("Oct 1, 2026 10:00 UTC", ("2026-10-01T10:00:00+00:00", "minute")),
    ],
    ids=["apache", "apache-offset", "month-first", "month-first-comma-minute"],
)
def test_a_timestamp_is_read(text, expected):
    assert times(text) == [expected]


@pytest.mark.parametrize(
    "text",
    [
        '{"timestamp": 1790848800, "event": "logon"}',
        '{"@timestamp": "1790848800000"}',
        "_time=1790848800.123 host=WKS-OPS-11",
        '{"ts":1790848800.250000,"uid":"C1"}',
        "time: 1790848800",
    ],
    ids=["seconds", "milliseconds", "splunk-time", "zeek-json", "time-key"],
)
def test_epoch_times_are_read_under_a_time_key(text):
    at = datetime.fromtimestamp(1790848800, tz=timezone.utc).isoformat()

    assert times(text) == [(at, "second")]


@pytest.mark.parametrize(
    "text",
    [
        "pid 1790848800 exited",
        "bytes_out=1790848800",
        "event_time=1790848800",
        "ts=17908488",
        "01/10/2026 10:00:00 logon",
        "10/01/2026 10:00 logon",
    ],
    ids=["bare-number", "other-key", "key-ending-in-time", "too-short", "day-first-date", "month-first-date"],
)
def test_ambiguous_numbers_and_dates_stay_unread(text):
    assert times(text) == []


def test_a_month_first_date_with_a_year_keeps_that_year():
    assert times("Oct 01 2024 10:00:00")[0][0].startswith("2024-10-01")
