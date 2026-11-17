"""Values the extractor misread in pasted tool output (SPEC 4.3), which stay fixed."""

from __future__ import annotations

import pytest

from bluemeld.boards.extractor import extract_observables
from bluemeld.boards.suggestions import suggest_events

FALCON_DETECTION = (
    "Severity: High\n"
    "Host: WKS-OPS-11\n"
    "SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n"
    "MD-5: d41d8cd98f00b204e9800998ecf8427e\n"
)


def typed(text: str) -> set[tuple[str, str | None, str]]:
    return {(f.type, f.subtype, f.value) for f in extract_observables(text)}


def test_a_hash_algorithm_name_is_no_host():
    """Regression: "SHA-256" before a hash in a Falcon detection became a host named SHA-256."""
    hosts = {v for t, _, v in typed(FALCON_DETECTION) if t == "host"}

    assert hosts == {"WKS-OPS-11"}


@pytest.mark.parametrize("name", ["SHA-1", "SHA-384", "SHA-512", "SHA3-256", "sha-256"])
def test_no_hash_algorithm_name_is_a_host(name: str) -> None:
    """Regression: every hash algorithm name written with a dash looked like a machine name."""
    assert not any(
        t == "host" for t, _, _ in typed(f"{name}: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
    )


@pytest.mark.parametrize(
    ("text", "value", "subtype"),
    [
        ("blocked 10.4.0.0/16 at the edge", "10.4.0.0/16", "cidr"),
        ("scan of 10.4.2.9/24", "10.4.2.0/24", "cidr"),
        ("sweep across 2001:db8:4::/48", "2001:db8:4::/48", "ipv6"),
    ],
    ids=["ipv4", "host-bits-dropped", "ipv6"],
)
def test_a_cidr_is_a_range_not_its_network_address(text: str, value: str, subtype: str) -> None:
    """Regression: a pasted 10.4.0.0/16 became the address 10.4.0.0, a system on the map."""
    ips = {(st, v) for t, st, v in typed(text) if t == "ip"}

    assert ips == {(subtype, value)}


@pytest.mark.parametrize(
    "text",
    [
        r"copied to \\FS-PORT-03\Logistics$ at noon",
        r"USB\VID_0781&PID_5567\4C530001",
        r"PCI\VEN_8086&DEV_15BC&SUBSYS_00000000",
        r"HID\VID_046D&PID_C52B&MI_00\7&1A2B",
    ],
    ids=["unc-share", "usb-device", "pci-device", "hid-device"],
)
def test_a_share_or_device_path_names_no_account(text: str) -> None:
    r"""Regression: `\\FS-PORT-03\Logistics$` became the account PORT-03\logistics$, and device paths
    such as `USB\VID_0781` became accounts too."""
    assert not any(t == "user" for t, _, _ in typed(text))


def test_a_share_path_names_its_server():
    r"""Regression: the server of `\\FS-PORT-03\Logistics$` was lost to a made-up account."""
    assert ("host", "hostname", "FS-PORT-03") in typed(r"copied to \\FS-PORT-03\Logistics$")


def test_a_message_id_is_no_email_address():
    """Regression: `Message-ID: <…@…>`, `In-Reply-To` and `References` gave email addresses."""
    got = typed("Message-ID: <CAF123@mail.invoices.example>\nReferences: <x1@a.example>\nFrom: ap@invoices.example")

    assert {v for t, _, v in got if t == "email"} == {"ap@invoices.example"}


def test_a_reg_file_section_keeps_no_closing_bracket():
    r"""Regression: `[HKEY_LOCAL_MACHINE\SOFTWARE\…\Run]` kept its closing `]`."""
    got = typed("[HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run]\n")

    assert ("registry", "key", "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run") in got


@pytest.mark.parametrize(
    "text",
    [
        '10.4.2.17 - - "GET / HTTP/1.1" 200 "Mozilla/5.0 (Windows NT 10.0) Chrome/128.0.0.0 Safari/537.36"',
        "agent=curl/8.4.0.1 dst=203.0.113.44",
    ],
    ids=["browser", "tool"],
)
def test_a_product_version_is_no_ip(text: str) -> None:
    """Regression: `Chrome/128.0.0.0` in a user agent became the address 128.0.0.0."""
    assert not any(t == "ip" and v.startswith(("128.", "8.")) for t, _, v in typed(text))


def test_a_json_escaped_domain_account_keeps_its_user():
    r"""Regression: `"CAMPUS\\jdoe"` in JSON (the backslash escaped) gave the username `campus`."""
    got = typed('{"TargetUserName": "CAMPUS\\\\jdoe", "msg": "logon by CAMPUS\\\\jdoe"}')

    assert {v for t, _, v in got if t == "user"} == {"CAMPUS\\jdoe"}


@pytest.mark.parametrize("encoding", ["UTF-16", "UTF-8", "ISO-8859-1"])
def test_an_xml_encoding_is_no_host(encoding: str) -> None:
    """Regression: `encoding="UTF-16"` in Windows event XML became a host named UTF-16."""
    got = typed(f'<?xml version="1.0" encoding="{encoding}"?><Event><Computer>WKS-OPS-11</Computer></Event>')

    assert {v for t, _, v in got if t == "host"} == {"WKS-OPS-11"}


def test_an_xml_namespace_is_no_url():
    """Regression: the `xmlns` schema URL of Windows event XML became a URL, and an event's source."""
    got = typed('<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><EventID>4624</EventID></Event>')

    assert not any(t in {"url", "domain"} for t, _, _ in got)


@pytest.mark.parametrize(
    ("text", "key"),
    [
        (
            'reg add "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection"'
            " /v DisableRealtimeMonitoring /t REG_DWORD /d 1 /f",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection",
        ),
        (
            "[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection]\n",
            "HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection",
        ),
        (
            "TargetObject: HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection\n",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection",
        ),
        (
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection\\Disable Details=DWORD 1",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender\\Real-Time Protection\\Disable",
        ),
    ],
    ids=["reg-exe-quoted", "reg-file", "sysmon-line", "followed-by-a-field"],
)
def test_a_registry_key_with_spaces_is_read_whole_and_names_no_account(text: str, key: str) -> None:
    r"""Regression: `…\Windows Defender\Real-Time Protection` was cut at its first space, and its
    tail became the account DEFENDER\real-time."""
    got = typed(text)

    assert ("registry", "key", key) in got
    assert not any(t == "user" for t, _, _ in got)


@pytest.mark.parametrize(
    "text",
    [
        '10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /track/HLC-4420 HTTP/1.1" 200 512',
        '10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /landing?c=HLC-4420&u=7 HTTP/1.1" 200 512',
    ],
    ids=["path", "query"],
)
def test_a_code_in_a_url_path_is_no_host(text: str) -> None:
    """Regression: the campaign code HLC-4420 in a request path became a host, and an event's target."""
    assert not any(t == "host" for t, _, _ in typed(text))


@pytest.mark.parametrize(
    "text",
    [
        r"svchost.exe  1040 Services  0  12,345 K Running NT AUTHORITY\SYSTEM",
        r"svchost.exe  1240 Services  0  10,000 K Running NT AUTHORITY\LOCAL SERVICE",
        r"svchost.exe  1340 Services  0   9,000 K Running NT AUTHORITY\NETWORK SERVICE",
        r"MsMpEng.exe  2840 Services  0  99,000 K Running NT SERVICE\WinDefend",
        r"BUILTIN\Administrators",
        r"dwm.exe  1104 Console  1  60,000 K Running Window Manager\DWM-1",
        r"fontdrvhost.exe  884 Console  1  3,000 K Running Font Driver Host\UMFD-1",
    ],
    ids=["system", "local-service", "network-service", "nt-service", "builtin", "window-manager", "font-driver"],
)
def test_a_well_known_windows_principal_is_no_account(text: str) -> None:
    r"""Regression: `NT AUTHORITY\SYSTEM` in tasklist output became the account AUTHORITY\system,
    and `Window Manager\DWM-1` gave a host DWM-1."""
    got = typed(text)

    assert not any(t in {"user", "host"} for t, _, _ in got)


def test_a_user_agent_in_an_access_log_is_read():
    """Regression: the IOC user agent `WinHTTP/1.0 svc-telemetry/2.6` in an Apache combined log's
    last quoted field was missed (only a `User-Agent:` header was read)."""
    line = '10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /c HTTP/1.1" 200 5 "-" "WinHTTP/1.0 svc-telemetry/2.6"'

    assert ("user_agent", "ua", "WinHTTP/1.0 svc-telemetry/2.6") in typed(line)


def test_an_ecs_built_in_principal_names_no_one():
    """Regression: `user.name: SYSTEM` beside `user.domain: NT AUTHORITY` became the user `system`."""
    got = typed('{"user": {"name": "SYSTEM", "domain": "NT AUTHORITY"}}')

    assert not any(t == "user" for t, _, _ in got)


def test_a_splunk_logon_is_not_read_backwards():
    """Regression: a 4624 logon from 172.22.10.14 to FS-PORT-03 was suggested as FS-PORT-03 -> 172.22.10.14."""
    s = suggest_events(
        "2026-10-01T10:00:00Z EventCode=4624 ComputerName=FS-PORT-03 Account_Name=r.lopez"
        " Source_Network_Address=172.22.10.14 logon"
    )

    assert (s[0]["source"], s[0]["target"]) == (
        {"type": "ip", "value": "172.22.10.14"},
        {"type": "host", "value": "FS-PORT-03"},
    )


def test_an_access_log_client_is_the_source():
    """Regression: an Apache line's client address became the event's target, with no source."""
    s = suggest_events('10.4.2.17 - - [01/Oct/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 512 "-" "-"')

    assert (s[0]["source"], s[0]["target"]) == ({"type": "ip", "value": "10.4.2.17"}, None)


# ---- the stories' artifacts (ux-testing/), as a hunter pastes them -------------------------

# 03-watering-hole-worm/artifacts/engineering/T+0045-splunk-smb-eng-spread.txt
ENG_SMB_TABLE = (
    "_time                host        EventCode  Account_Name       Source_Address  Share_Name\n"
    "2026-10-02 15:03:22  FS-ENG-01   4624       CAMPUS\\theo.marsh  10.88.10.17     -\n"
    "2026-10-02 15:03:22  FS-ENG-01   5140       CAMPUS\\theo.marsh  10.88.10.17     \\\\*\\C$\n"
    "2026-10-02 15:03:55  LAB-ENG-01  4624       CAMPUS\\theo.marsh  10.88.10.17     -\n"
    "2026-10-02 15:03:56  LAB-ENG-01  5140       CAMPUS\\theo.marsh  10.88.10.17     \\\\*\\ADMIN$\n"
    "2026-10-02 15:04:31  LAB-ENG-01  4624       CAMPUS\\theo.marsh  fd88:10::17     -\n"
    "2026-10-02 15:05:02  FS-ENG-01   5140       CAMPUS\\theo.marsh  10.88.10.17     \\\\*\\C$\n"
)

# 03-watering-hole-worm/artifacts/finance-admin/T+0105-splunk-smb-fina-inbound.txt
FIN_SMB_TABLE = (
    "_time                host          EventCode  Account_Name      Source_Address  Share_Name\n"
    "2026-10-03 09:15:02  WKS-FINA-03   4624       CAMPUS\\h.vasquez  10.88.1.20      -\n"
    "2026-10-03 09:15:02  WKS-FINA-03   5140       CAMPUS\\h.vasquez  10.88.1.20      \\\\*\\ADMIN$\n"
    "2026-10-03 09:41:18  SRV-FINA-SQL  4624       CAMPUS\\h.vasquez  10.88.20.13     -\n"
    "2026-10-03 09:41:19  SRV-FINA-SQL  5140       CAMPUS\\h.vasquez  10.88.20.13     \\\\*\\C$\n"
    "2026-10-03 09:52:07  NAS-FINA-01   4624       CAMPUS\\h.vasquez  10.88.20.13     -\n"
    "2026-10-03 09:52:08  NAS-FINA-01   5140       CAMPUS\\h.vasquez  10.88.20.13     \\\\*\\C$\n"
)

# 03-watering-hole-worm/artifacts/student-services/T+0220-splunk-smb-portal.txt
STU_SMB_TABLE = (
    "_time                host            EventCode  Account_Name        Source_Address  Share_Name\n"
    "2026-10-04 11:07:53  SRV-STU-APP-01  4624       CAMPUS\\lab.student  10.88.31.23     -\n"
    "2026-10-04 11:07:53  SRV-STU-APP-01  5140       CAMPUS\\lab.student  10.88.31.23     \\\\*\\ADMIN$\n"
    "2026-10-04 11:08:40  SRV-STU-APP-01  7045       -                   -               -\n"
    "2026-10-04 11:22:30  SRV-STU-APP-01  4624       CAMPUS\\lab.student  10.88.31.24     -\n"
)

# 03-watering-hole-worm/artifacts/finance-admin/T+0145-kibana-discover-nas.txt
NAS_DISCOVER_GRID = (
    "@timestamp                host.name    event.code  source.ip    winlog.event_data.ShareNam"
    "e  process.name\n"
    "2026-10-03T09:52:08.110Z  NAS-FINA-01  5140        10.88.20.13  \\\\*\\C$                       -\n"
    "2026-10-03T09:52:44.900Z  NAS-FINA-01  4688        -            -                         "
    "   winsvc-telemetry.exe\n"
    "2026-10-03T10:21:03.400Z  NAS-FINA-01  4688        -            -                         "
    "   winsvc-telemetry.exe\n"
)

# 03-watering-hole-worm/artifacts/engineering/T+0005-splunk-proxy-driveby.txt
PROXY_TABLE = (
    "_time                src_ip       host                          uri_path                  "
    "     http_user_agent                                             action  bytes\n"
    "2026-10-02 14:11:58  10.88.10.17  tri-county-herald.example     /                         "
    "     Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0  ALLOW   48213\n"
    "2026-10-02 14:12:03  10.88.10.17  tri-county-herald.example     /local/power-outage-ring-r"
    "oad  Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0  ALLOW   71822\n"
    "2026-10-02 14:12:07  10.88.10.17  tri-county-herald.example     /wp-content/uploads/stats."
    "js   Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0  ALLOW   9044\n"
    "2026-10-02 14:12:09  10.88.10.17  dl.winsvc-telemetry.example   /pkg/check-update.ps1     "
    "     WinHTTP/1.0 svc-telemetry/2.6                               ALLOW   3317\n"
    "2026-10-02 14:12:14  10.88.10.17  dl.winsvc-telemetry.example   /pkg/winsvc-telemetry.exe "
    "     WinHTTP/1.0 svc-telemetry/2.6                               ALLOW   286720\n"
    "2026-10-02 14:20:11  10.88.10.17  cfg.winsvc-telemetry.example  /u/collect                "
    "     WinHTTP/1.0 svc-telemetry/2.6                               ALLOW   512\n"
    "2026-10-02 14:25:40  10.88.10.17  cfg.winsvc-telemetry.example  /u/collect                "
    "     WinHTTP/1.0 svc-telemetry/2.6                               ALLOW   512\n"
)

# 03-watering-hole-worm/artifacts/finance-admin/T+0125-kibana-ecs-srv-fina-sql.txt
SQL_ECS_DOCUMENT = (
    "{\n"
    '  "@timestamp": "2026-10-03T09:41:27.550Z",\n'
    '  "host": { "name": "SRV-FINA-SQL", "ip": ["10.88.21.11"] },\n'
    '  "event": { "category": "process", "action": "process-started", "code": "4688" },\n'
    '  "process": {\n'
    '    "name": "winsvc-telemetry.exe",\n'
    '    "executable": "C:\\\\ProgramData\\\\WinSvc\\\\winsvc-telemetry.exe",\n'
    '    "command_line": "winsvc-telemetry.exe --service",\n'
    '    "parent": { "name": "services.exe" },\n'
    '    "hash": { "sha256": "1ec6e61d3bec71d15f69a8891f647342a580ac757e0cabf617ea638af6ad2222" }\n'
    "  },\n"
    '  "user": { "name": "SYSTEM", "domain": "NT AUTHORITY" },\n'
    '  "winlog": {\n'
    '    "channel": "Security",\n'
    '    "event_data": {\n'
    '      "TargetUserName": "SYSTEM",\n'
    '      "IpAddress": "10.88.20.13",\n'
    '      "ServiceName": "WinSvcTelemetry"\n'
    "    }\n"
    "  },\n"
    '  "destination": { "ip": "203.0.113.47", "port": 443 }\n'
    "}\n"
)

# 01-apt-phishing/artifacts/corp-it/T+0025-kibana-dns-fallback.txt
DNS_ECS_DOCUMENTS = (
    "{\n"
    '  "@timestamp": "2026-06-15T09:05:41.220Z",\n'
    '  "host": { "name": "WKS-CORP-14", "ip": "172.22.10.14" },\n'
    '  "user": { "name": "j.harbor", "domain": "HALCYON" },\n'
    '  "source": { "ip": "172.22.10.14" },\n'
    '  "destination": { "ip": "198.51.100.23", "port": 53 },\n'
    '  "dns": { "question": { "name": "sync.port-authority-updates.example", "type": "TXT" },\n'
    '           "resolved_ip": "198.51.100.23" },\n'
    '  "network": { "protocol": "dns", "transport": "udp" },\n'
    '  "process": { "name": "svchost-helper.exe", "pid": 6632 }\n'
    "}\n"
    "{\n"
    '  "@timestamp": "2026-06-15T09:06:51.004Z",\n'
    '  "host": { "name": "WKS-CORP-14", "ip": "172.22.10.14" },\n'
    '  "user": { "name": "j.harbor", "domain": "HALCYON" },\n'
    '  "destination": { "ip": "198.51.100.23", "port": 53 },\n'
    '  "dns": { "question": { "name": "sync.port-authority-updates.example", "type": "TXT" } },\n'
    '  "network": { "protocol": "dns", "transport": "udp" }\n'
    "}\n"
)

# 01-apt-phishing/artifacts/corp-it/T+0020-splunk-proxy-beacon-cef.txt
PROXY_CEF = (
    "2026-06-15T08:43:12Z CEF:0|Halcyon|PROXY|2.1|100|allowed|3|src=172.22.10.14 dhost=cdn.vess"
    "el-tracking.example dst=203.0.113.50 dpt=443 app=https requestMethod=GET request=https://c"
    "dn.vessel-tracking.example/update bytesOut=412 bytesIn=1180 requestClientApplication=Mozil"
    "la/5.0 (Windows NT 10.0; Win64; x64) VesselSync/4.2 cs1Label=ja3 cs1=9e420aa60d9101fa1a916"
    "d30fe92781d\n"
    "2026-06-15T08:44:13Z CEF:0|Halcyon|PROXY|2.1|100|allowed|3|src=172.22.10.14 dhost=cdn.vess"
    "el-tracking.example dst=203.0.113.50 dpt=443 app=https requestMethod=POST request=https://"
    "cdn.vessel-tracking.example/submit bytesOut=980 bytesIn=240 requestClientApplication=Mozil"
    "la/5.0 (Windows NT 10.0; Win64; x64) VesselSync/4.2 cs1Label=ja3 cs1=9e420aa60d9101fa1a916"
    "d30fe92781d\n"
    "2026-06-15T08:45:14Z CEF:0|Halcyon|PROXY|2.1|100|allowed|3|src=172.22.10.14 dhost=cdn.vess"
    "el-tracking.example dst=203.0.113.50 dpt=443 app=https requestMethod=GET request=https://c"
    "dn.vessel-tracking.example/update bytesOut=410 bytesIn=1206 requestClientApplication=Mozil"
    "la/5.0 (Windows NT 10.0; Win64; x64) VesselSync/4.2 cs1Label=ja3 cs1=9e420aa60d9101fa1a916"
    "d30fe92781d\n"
)


def _ends(text: str) -> list[tuple[object, object]]:
    return [(s["source"], s["target"]) for s in suggest_events(text)]


@pytest.mark.parametrize(
    ("table", "first"),
    [
        (ENG_SMB_TABLE, ({"type": "ip", "value": "10.88.10.17"}, {"type": "host", "value": "FS-ENG-01"})),
        (FIN_SMB_TABLE, ({"type": "ip", "value": "10.88.1.20"}, {"type": "host", "value": "WKS-FINA-03"})),
        (STU_SMB_TABLE, ({"type": "ip", "value": "10.88.31.23"}, {"type": "host", "value": "SRV-STU-APP-01"})),
    ],
    ids=["eng-T+0045", "fin-T+0105", "stu-T+0220"],
)
def test_a_splunk_logon_and_share_table_runs_from_the_client_to_the_logging_host(table, first):
    """Regression: on Splunk's 4624 and 5140 rows the logging host became the source and the remote
    client (`Source_Address`) the target."""
    got = _ends(table)

    assert got[0] == first and got[1] == first


def test_a_splunk_share_access_in_key_value_form_runs_from_the_client():
    """Regression: the same 5140 in Splunk's raw key=value form was reversed too."""
    line = (
        "2026-10-02 15:03:22 host=FS-ENG-01 EventCode=5140 Account_Name=CAMPUS\\theo.marsh"
        " Source_Address=10.88.10.17 Source_Port=49733 Share_Name=\\\\*\\C$"
    )

    assert _ends(line) == [({"type": "ip", "value": "10.88.10.17"}, {"type": "host", "value": "FS-ENG-01"})]


def test_a_kibana_discover_grid_is_read_by_column():
    """Regression: Kibana's Discover grid (T+0145) was read line by line, so its share access had no
    client; its process rows happen on the NAS."""
    got = _ends(NAS_DISCOVER_GRID)

    assert got[0] == ({"type": "ip", "value": "10.88.20.13"}, {"type": "host", "value": "NAS-FINA-01"})
    assert got[1] == (None, {"type": "host", "value": "NAS-FINA-01"})


def test_a_splunk_table_user_agent_is_read_by_its_column():
    """Regression: the `http_user_agent` column of a Splunk table (T+0005) gave no user agent, and
    the C2's `WinHTTP/1.0 svc-telemetry/2.6` was missed."""
    got = typed(PROXY_TABLE)

    assert ("user_agent", "ua", "WinHTTP/1.0 svc-telemetry/2.6") in got
    assert ("user_agent", "ua", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0") in got


def test_an_ecs_system_account_is_no_one_and_no_principal():
    """Regression: `user.name: SYSTEM` beside `user.domain: NT AUTHORITY` (T+0125) still gave the user
    `system`, through `winlog.event_data.TargetUserName: SYSTEM`, and made it the event's principal."""
    [event] = suggest_events(SQL_ECS_DOCUMENT)

    assert not any(t == "user" for t, _, _ in typed(SQL_ECS_DOCUMENT))
    assert event["principal"] == {"type": "process", "subtype": "image", "value": "winsvc-telemetry.exe"}


def test_pretty_printed_documents_pasted_back_to_back_are_one_event_each():
    """Regression: two Kibana documents copied one after the other (T+0025), neither an array nor one
    per line, gave events with no source, target, principal or kind."""
    got = suggest_events(DNS_ECS_DOCUMENTS)

    assert [(e["kind"], e["source"], e["target"]) for e in got] == [
        ("connection", {"type": "ip", "value": "172.22.10.14"}, {"type": "ip", "value": "198.51.100.23"}),
        ("connection", {"type": "host", "value": "WKS-CORP-14"}, {"type": "ip", "value": "198.51.100.23"}),
    ]
    assert all(e["principal"] == {"type": "user", "subtype": "username", "value": "j.harbor"} for e in got)


def test_a_cef_request_client_application_is_a_user_agent():
    """Regression: CEF's user agent field, `requestClientApplication=` (T+0020), was not read."""
    got = typed(PROXY_CEF)

    assert ("user_agent", "ua", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) VesselSync/4.2") in got
