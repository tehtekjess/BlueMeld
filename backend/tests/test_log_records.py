"""A pasted log read as records (SPEC 4.3): the lines that belong together make one event, so the machine
one line names and the time another gives come together."""

from __future__ import annotations

from typing import Final

import pytest
from hypothesis import given
from hypothesis import strategies as st

from bluemeld.boards.log_records import log_records
from bluemeld.boards.suggestions import suggest_events

pytestmark = pytest.mark.unit

DETECTION: Final = (
    "Detection ID: ldt:1a2b3c:88311\n"
    "Severity: Critical (90)  Tactic: Credential Access  Technique: T1003.001 LSASS Memory\n"
    "Host: WKS-CORP-14  (wks-corp-14.corp.example)\n"
    "User: CORP\\j.harbor\n"
    "Timestamp: 2026-06-15T10:15:07Z\n"
)
TICKET: Final = """<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event">
  <System>
    <Provider Name="Microsoft-Windows-Security-Auditing" />
    <EventID>4769</EventID>
    <TimeCreated SystemTime="2026-06-15T10:40:03.552Z" />
    <Computer>DC01.corp.example</Computer>
  </System>
  <EventData>
    <Data Name="TargetUserName">svc-sql@corp.example</Data>
    <Data Name="IpAddress">::ffff:10.4.2.17</Data>
    <Data Name="Status">-</Data>
  </EventData>
</Event>
"""

SYSMON: Final = "Provider=Microsoft-Windows-Sysmon"
CLIENT: Final = "10.4.2.17"
SERVER: Final = "203.0.113.50"


def _lines(text: str) -> list[str]:
    return [r.line for r in log_records(text) if r.line]


# ---- a detection's fields -------------------------------------------------------------------


def test_a_detections_fields_are_one_event_on_its_host():
    """Regression: the line with the time made an event with no machine, and the host's line none."""
    [event] = suggest_events(f"The sensor raised this:\n\n{DETECTION}\nProcess tree:\n  explorer.exe\n")

    assert (event["occurred_at"], event["kind"]) == ("2026-06-15T10:15:07Z", "credential")
    assert (event["source"], event["target"]) == (None, {"type": "host", "value": "WKS-CORP-14"})
    assert event["principal"] == {"type": "user", "subtype": "domain_account", "value": "CORP\\j.harbor"}
    assert event["description_analyst"] == "  ".join(DETECTION.splitlines())
    assert event["line_start"] == len("The sensor raised this:\n\n")


def test_format_list_output_is_one_event_a_record():
    listed = (
        "   TimeCreated  : 2026-10-03 09:41:22Z\n   Id           : 7045\n   Message      : A service was installed\n"
        "   TimeCreated  : 2026-10-03 09:41:25Z\n   Id           : 4688\n   Message      : A new process\n"
    )

    assert [(e["occurred_at"], e["kind"]) for e in suggest_events(listed)] == [
        ("2026-10-03T09:41:22Z", "persistence"),
        ("2026-10-03T09:41:25Z", "execution"),
    ]


def test_fields_with_two_times_stay_lines():
    """Nothing says which of the two the event happened at."""
    text = "Host: WKS-1\nFirst seen: 2026-06-15T10:00:00Z\nLast seen: 2026-06-15T11:00:00Z\n"

    assert _lines(text) == text.splitlines()


@pytest.mark.parametrize(
    "text",
    [
        "Host: WKS-1\n2026-06-15T10:00:00Z beacon\nUser: j.harbor",
        "Host: WKS-1\n\nTimestamp: 2026-06-15T10:00:00Z",
        "Host: WKS-1\nProcess tree:\nTimestamp: 2026-06-15T10:00:00Z",
        "https://a.example/x\n08:41 seen\nC:\\Temp\\a.exe 2026-06-15T10:00:00Z",
    ],
    ids=["a log line between", "a blank line between", "a heading between", "no field"],
)
def test_only_lines_in_a_row_that_start_with_a_field_are_joined(text):
    assert _lines(text) == [line for line in text.splitlines() if line]


# ---- a Windows event as XML -----------------------------------------------------------------


def test_a_windows_event_over_many_lines_is_one_event():
    """Regression: it made an event of its time alone, with no machine, and with Sysmon's own time two."""
    [event] = suggest_events(TICKET)

    assert (event["occurred_at"], event["kind"]) == ("2026-06-15T10:40:03Z", "auth")
    assert event["source"] == {"type": "ip", "value": "10.4.2.17"}
    assert event["target"] == {"type": "host", "value": "dc01.corp.example"}
    assert event["description_analyst"] == (
        "Provider=Microsoft-Windows-Security-Auditing EventID=4769 Computer=DC01.corp.example"
        " TargetUserName=svc-sql@corp.example IpAddress=::ffff:10.4.2.17"
    )


def test_the_lines_around_windows_events_are_read_as_well():
    before, after = "2026-06-15T10:39:00Z WKS-1 beacon\n", "2026-06-15T10:41:00Z WKS-1 beacon\n"

    events = suggest_events(before + TICKET + TICKET + after)

    assert [e["occurred_at"][11:16] for e in events] == ["10:39", "10:40", "10:40", "10:41"]
    assert [e["line_start"] for e in events] == [
        0,
        len(before),
        len(before + TICKET),
        len(before + TICKET + TICKET),
    ]


def test_a_windows_events_values_are_written_as_fields():
    xml = (
        "<Event><System><EventID Qualifiers='0'>4104</EventID></System><EventData>"
        "<Data Name='ScriptBlockText'>if (1 &lt; 2) {\n  Host: WKS-9\n}</Data><Data Name='Path'></Data>"
        "<Data Name='CommandLine'>&quot;C:\\a b.exe&quot; /q</Data></EventData></Event>"
    )

    assert _lines(xml) == [
        'EventID=4104 ScriptBlockText="if (1 < 2) { Host: WKS-9 }" CommandLine="C:\\a b.exe" /q',
    ]


@pytest.mark.parametrize(
    "text",
    ["<Event>\n<Name>boot</Name>\n</Event>", "<Event>\n<EventID>4769</EventID>\n<Computer>DC01</Computer>"],
    ids=["another tool's", "cut off"],
)
def test_other_xml_is_read_line_by_line(text):
    assert _lines(text) == text.splitlines()


# ---- the ends of a whole record -------------------------------------------------------------


@pytest.mark.parametrize(
    ("record", "source", "target"),
    [
        # a link in the command line of a program that started is no other end
        (f"{SYSMON} EventID=1 Computer=WKS-1 Image=C:\\a.exe CommandLine=a.exe https://b.example/x", None, "WKS-1"),
        (f"{SYSMON} EventID=3 Computer=WKS-1 SourceIp={CLIENT} DestinationIp={SERVER}", CLIENT, SERVER),
        ("EventID=4648 Computer=WKS-1 IpAddress=- TargetServerName=FS-1", "WKS-1", "FS-1"),
        (f"Host: WKS-1  Image: C:\\a.exe  RemoteAddress: {SERVER}  RemotePort: 443", "WKS-1", SERVER),
        ("Host: WKS-1 (10.4.2.17)  Destination: 198.51.100.77:443", "WKS-1", "198.51.100.77"),
        ("Host: WKS-1  Destination: [2001:db8::50]:443", "WKS-1", "2001:db8::50"),
        # where a logon came from is its source
        ("logon  Host: WKS-1  RemoteIP: 10.4.2.99", "10.4.2.99", "WKS-1"),
    ],
    ids=["sysmon-1", "sysmon-3", "4648", "sensor-remote", "port", "port-ipv6", "logon-remote"],
)
def test_a_records_fields_name_its_ends(record, source, target):
    [event] = suggest_events(f"2026-06-15T10:00:00Z {record}", {"WKS-1", "FS-1"})

    assert [end and end["value"] for end in (event["source"], event["target"])] == [source, target]


@pytest.mark.parametrize(
    ("line", "kind"),
    [
        ("Tactic: Execution  Technique: T1204.002 User Execution", "execution"),
        ("Tactic / Technique:  Impact / Data Encrypted for Impact (T1486)", "execution"),
        ("Tactic / Tech:   Lateral Movement / SMB (T1021.002)", "movement"),
        ('{"threat.tactic.name": ["Command and Control"]}', "connection"),
        ("mitre_tactic=credential-access powershell", "credential"),
        ("Tactic: Exfiltration  Action: file quarantined", "exfil"),
        # no tactic is stated
        ("their tactic: executed powershell", "execution"),
    ],
)
def test_a_record_that_states_its_tactic_is_of_that_kind(line, kind):
    [event] = suggest_events(f"2026-06-15T10:00:00Z {line}")

    assert event["kind"] == kind


# ---- every line, once -----------------------------------------------------------------------

LINES: Final = st.lists(
    st.sampled_from(
        [*DETECTION.splitlines(), *TICKET.splitlines(), "", "2026-06-15T10:00:00Z beacon", "<Event>", "</Event>"]
    ),
    max_size=30,
)


@given(LINES)
def test_records_start_where_lines_do_in_order(lines):
    text = "\n".join(lines)
    starts = {sum(len(line) + 1 for line in lines[:i]) for i in range(len(lines) + 1)}

    offsets = [r.offset for r in log_records(text) if r.line]

    assert set(offsets) <= starts
    assert offsets == sorted(offsets)


@given(st.lists(st.sampled_from([*DETECTION.splitlines(), "", "2026-06-15T10:00:00Z beacon"]), max_size=20))
def test_no_line_is_lost_or_read_twice(lines):
    records = log_records("\n".join(lines))

    assert [word for r in records for word in r.line.split()] == [word for line in lines for word in line.split()]
