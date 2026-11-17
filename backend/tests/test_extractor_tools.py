"""The extractor and event suggestions on tool output (SPEC 4.3): Windows event XML, user agents in
access logs and JSON, built-in Windows principals, share paths, Splunk's Windows fields, access log
lines, tables pasted from Splunk or Kibana, and a story's ECS proxy document."""

from __future__ import annotations

import pytest

from bluemeld.boards.extractor import extract_observables
from bluemeld.boards.grids import grid_rows
from bluemeld.boards.suggestions import suggest_events

pytestmark = pytest.mark.unit


def typed(text: str) -> set[tuple[str, str | None, str]]:
    return {(f.type, f.subtype, f.value) for f in extract_observables(text)}


# ---- Windows event XML --------------------------------------------------------------------

EVENT_4769 = (
    '<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><System>'
    '<EventID>4769</EventID><TimeCreated SystemTime="2026-10-01T10:00:00.123Z" />'
    "<Computer>DC-01.corp.example</Computer></System><EventData>"
    '<Data Name="TargetUserName">r.lopez@CORP.EXAMPLE</Data><Data Name="ServiceName">svc-sql</Data>'
    '<Data Name="IpAddress">::ffff:10.4.2.17</Data><Data Name="IpPort">51234</Data></EventData></Event>'
)
EVENT_4688 = (
    "<Event><System><EventID>4688</EventID><TimeCreated SystemTime='2026-10-01T10:05:00.000Z'/>"
    "<Computer>WKS-OPS-11.corp.example</Computer></System><EventData>"
    "<Data Name='SubjectUserName'>r.lopez</Data><Data Name='SubjectDomainName'>CORP</Data>"
    "<Data Name='NewProcessName'>C:\\Windows\\System32\\cmd.exe</Data>"
    "<Data Name='CommandLine'>cmd.exe /c whoami</Data></EventData></Event>"
)


def test_a_kerberos_ticket_event_names_its_account_machine_and_client():
    got = typed(EVENT_4769)

    assert ("user", "upn", "r.lopez@corp.example") in got
    assert ("host", "fqdn", "dc-01.corp.example") in got
    assert ("ip", "ipv4", "10.4.2.17") in got


def test_a_kerberos_ticket_event_runs_from_the_client_to_the_domain_controller():
    s = suggest_events(EVENT_4769)

    assert s[0]["occurred_at"] == "2026-10-01T10:00:00Z"
    assert s[0]["source"] == {"type": "ip", "value": "10.4.2.17"}
    assert s[0]["target"] == {"type": "host", "value": "dc-01.corp.example"}


def test_a_process_creation_event_happens_on_its_computer_as_its_subject():
    s = suggest_events(EVENT_4688)

    assert s[0]["target"] == {"type": "host", "value": "wks-ops-11.corp.example"}
    assert s[0]["principal"] == {"type": "user", "subtype": "username", "value": "r.lopez"}
    assert {"type": "process", "subtype": "image", "value": "cmd.exe"} in s[0]["observables"]


# ---- user agents, principals and event ends in tool output ---------------------------------

UA = "WinHTTP/1.0 svc-telemetry/2.6"


@pytest.mark.parametrize(
    "text",
    [
        f'10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 512 "http://ref.example/" "{UA}"',
        f'http_user_agent="{UA}" dest=203.0.113.44',
        f'useragent="{UA}" dest=203.0.113.44',
        f'{{"user_agent": "{UA}"}}',
        f'{{"user_agent.original": "{UA}"}}',
        f'{{"user_agent": {{"original": "{UA}", "name": "WinHTTP"}}}}',
    ],
    ids=["apache-combined", "splunk-http-user-agent", "splunk-useragent", "json", "ecs-dotted", "ecs-object"],
)
def test_a_user_agent_is_read_in_each_field_form(text):
    assert ("user_agent", "ua", UA) in typed(text)


@pytest.mark.parametrize(
    "text",
    ['10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 5 "-" "-"', 'useragent="-"'],
    ids=["apache-dash", "splunk-dash"],
)
def test_a_dash_is_no_user_agent(text):
    assert not any(t == "user_agent" for t, _, _ in typed(text))


@pytest.mark.parametrize(
    "text",
    [
        '{"user": {"name": "SYSTEM", "domain": "NT AUTHORITY"}, "host": {"name": "WKS-OPS-11"}}',
        '{"user.name": "LOCAL SERVICE", "user.domain": "NT AUTHORITY"}',
        '{"winlog": {"event_data": {"SubjectUserName": "SYSTEM", "SubjectDomainName": "NT AUTHORITY"}}}',
        '<Data Name="SubjectUserName">DWM-1</Data><Data Name="SubjectDomainName">Window Manager</Data>',
    ],
    ids=["ecs-object", "ecs-dotted", "winlog", "windows-xml"],
)
def test_an_account_in_a_well_known_domain_field_names_no_one(text):
    assert not any(t == "user" or (t == "host" and v == "DWM-1") for t, _, v in typed(text))


def test_a_share_written_properly_names_no_account():
    r"""A share path written with both backslashes, `\\FS-PORT-03\Logistics$`, names its server only."""
    got = typed("net use Z: \\\\FS-PORT-03\\Logistics$")

    assert ("host", "hostname", "FS-PORT-03") in got
    assert not any(t == "user" for t, _, _ in got)


def test_an_account_beside_another_domain_is_kept():
    got = typed(
        '<Data Name="SubjectUserName">SYSTEM</Data><Data Name="SubjectDomainName">NT AUTHORITY</Data>'
        '<Data Name="TargetUserName">r.lopez</Data><Data Name="TargetDomainName">CORP</Data>'
    )

    assert {v for t, _, v in got if t == "user"} == {"r.lopez"}


def test_the_reporting_host_is_a_process_events_source_when_it_goes_out():
    s = suggest_events(
        '{"@timestamp": "2026-10-01T10:00:00Z", "event": {"category": "process"}, "host": {"name": "WKS-OPS-11"},'
        ' "process": {"name": "powershell.exe"}, "winlog": {"event_data": {"IpAddress": "10.4.2.99"}},'
        ' "destination": {"ip": "203.0.113.44"}}'
    )

    assert s[0]["source"] == {"type": "host", "value": "WKS-OPS-11"}
    assert s[0]["target"] == {"type": "ip", "value": "203.0.113.44"}


SPLUNK_4624 = (
    "10/01/2026 10:00:00 AM LogName=Security EventCode=4624 ComputerName=FS-PORT-03 "
    "Account_Name=FS-PORT-03$ Account_Name=r.lopez Logon_Type=3 Workstation_Name=WKS-07 "
    "Source_Network_Address=172.22.10.14 Source_Port=51234 timestamp=2026-10-01T10:00:00Z logon"
)


def test_a_splunk_windows_logon_runs_from_its_client_to_its_computer():
    s = suggest_events(SPLUNK_4624)

    assert s[0]["source"] == {"type": "host", "value": "WKS-07"}
    assert s[0]["target"] == {"type": "host", "value": "FS-PORT-03"}
    assert s[0]["principal"] == {"type": "user", "subtype": "username", "value": "r.lopez"}


@pytest.mark.parametrize("empty", ["-", "::1", "127.0.0.1"])
def test_an_empty_or_loopback_source_field_is_passed_over(empty):
    s = suggest_events(
        f"2026-10-01T10:00:00Z EventCode=4648 Source_Network_Address={empty} Workstation_Name=WKS-07"
        " Target_Server_Name=FS-PORT-03 logon"
    )

    assert s[0]["source"] == {"type": "host", "value": "WKS-07"}
    assert s[0]["target"] == {"type": "host", "value": "FS-PORT-03"}


@pytest.mark.parametrize(
    ("line", "target"),
    [
        ('10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 512 "-" "curl/8.4.0"', None),
        (
            'intranet.halcyon.local:443 10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 512 "-" "-"',
            {"type": "host", "value": "intranet.halcyon.local"},
        ),
    ],
    ids=["combined", "vhost-combined"],
)
def test_an_access_log_line_runs_from_its_client(line, target):
    s = suggest_events(line)

    assert s[0]["source"] == {"type": "ip", "value": "10.4.2.17"}
    assert s[0]["target"] == target


# ---- pasted tables (Splunk `| table`, Kibana Discover) -------------------------------------

TABLE = (
    "_time                host        EventCode  Account_Name       Source_Address  Share_Name\n"
    "2026-10-02 15:03:22  FS-ENG-01   5140       CAMPUS\\theo.marsh  10.88.10.17     \\\\*\\C$\n"
)


def test_a_table_row_is_read_by_its_columns():
    row = grid_rows(TABLE)[0]

    assert {c.key: c.value for c in row.cells} == {
        "_time": "2026-10-02 15:03:22",
        "host": "FS-ENG-01",
        "eventcode": "5140",
        "account_name": "CAMPUS\\theo.marsh",
        "source_address": "10.88.10.17",
        "share_name": "\\\\*\\C$",
    }


def test_a_cell_keeps_its_spaces_and_its_place_in_the_text():
    text = (
        "_time                http_user_agent                  src_ip\n"
        "2026-10-02 14:12:09  WinHTTP/1.0 svc-telemetry/2.6    10.88.10.17\n"
    )
    row = grid_rows(text)[0]
    ua = next(c for c in row.cells if c.key == "http_user_agent")

    assert ua.value == "WinHTTP/1.0 svc-telemetry/2.6"
    assert text[ua.start : ua.end] == ua.value


@pytest.mark.parametrize(
    "text",
    [
        "the host and the src were both seen\n2026-10-02 15:03:22  something happened\n",
        "_time  Share_Name\n2026-10-02 15:03:22  \\\\*\\C$\n",
        "_time                host\n2026-10-02 15:03:22 FS-ENG-01 shifted left\n",
    ],
    ids=["prose", "one-known-column", "misaligned-row"],
)
def test_text_that_is_no_table_is_not_read_as_one(text):
    assert not grid_rows(text)


def test_a_blank_line_or_a_comment_ends_a_table():
    text = TABLE + "\n# the worm reached FS-ENG-01\n2026-10-02 15:04:00  LAB-ENG-01  4624  x  10.88.10.18  -\n"

    assert len(grid_rows(text)) == 1


def test_a_built_in_account_in_a_table_names_no_one():
    text = "_time                host          Account_Name\n2026-10-03 09:41:27  SRV-FINA-SQL  SYSTEM\n"

    assert not any(t == "user" for t, _, _ in typed(text))


def test_a_src_user_column_names_an_account():
    got = typed("_time                src_user\n2026-10-02 15:03:22  r.lopez\n")

    assert ("user", "username", "r.lopez") in got


def test_a_proxy_table_row_runs_from_its_client_to_the_web_host():
    s = suggest_events(
        "_time                src_ip       host                         uri_path\n"
        "2026-10-02 14:12:09  10.88.10.17  dl.winsvc-telemetry.example  /pkg/check-update.ps1\n"
    )

    assert (s[0]["source"], s[0]["target"]) == (
        {"type": "ip", "value": "10.88.10.17"},
        {"type": "domain", "value": "dl.winsvc-telemetry.example"},
    )


# ---- a story's proxy document (ux-testing/03-watering-hole-worm) ----------------------------

# student-services/T+0235-kibana-proxy-kiosk.txt
KIOSK_ECS_DOCUMENT = (
    "{\n"
    '  "@timestamp": "2026-10-05T09:12:44.903Z",\n'
    '  "event": { "category": "web", "action": "http_request", "outcome": "allowed" },\n'
    '  "source": { "ip": "10.88.40.11", "domain": "KIOSK-STU-01" },\n'
    '  "destination": { "ip": "203.0.113.47", "port": 443 },\n'
    '  "url": { "full": "https://cfg.winsvc-telemetry.example/u/collect", "domain": "cfg.winsvc'
    '-telemetry.example", "path": "/u/collect" },\n'
    '  "http": { "request": { "method": "POST", "bytes": 512 }, "response": { "status_code": 200 } },\n'
    '  "user_agent": { "original": "WinHTTP/1.0 svc-telemetry/2.6" },\n'
    '  "tls": { "client": { "ja3": "e54d45f4a3b687d10ec10ade31d1e098" } }\n'
    "}\n"
)


def test_a_proxy_document_reads_its_ecs_user_agent():
    assert ("user_agent", "ua", "WinHTTP/1.0 svc-telemetry/2.6") in typed(KIOSK_ECS_DOCUMENT)


def test_a_proxy_document_runs_from_its_source_to_its_destination():
    s = suggest_events(KIOSK_ECS_DOCUMENT)

    assert [(e["source"], e["target"]) for e in s] == [
        ({"type": "ip", "value": "10.88.40.11"}, {"type": "ip", "value": "203.0.113.47"})
    ]
