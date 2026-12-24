"""Extractor: observable chips (typed like the tag menu), timestamps, event suggestions."""

from __future__ import annotations

import pytest

from bluemeld.boards.event_kinds import guess_kind
from bluemeld.boards.extractor import extract_observables, normalize
from bluemeld.boards.suggestions import colocated_pairs, suggest_events
from bluemeld.boards.timestamps import extract_times
from bluemeld.observables.taxonomy import refang

pytestmark = pytest.mark.unit


def kinds(text: str, known: set[str] | None = None) -> set[tuple[str, str]]:
    return {(f.type, f.value) for f in extract_observables(text, known)}


def typed(text: str, known: set[str] | None = None) -> set[tuple[str, str | None, str]]:
    return {(f.type, f.subtype, f.value) for f in extract_observables(text, known)}


def test_defanged_indicators():
    got = kinds("C2 at hxxps://evil[.]example[.]com/a.php and 203.0.113[.]44, mail from bad[@]phish.co")
    assert ("url", "https://evil.example.com/a.php") in got
    assert ("ip", "203.0.113.44") in got
    assert ("email", "bad@phish.co") in got
    assert refang("hxxp://x[.]y") == "http://x.y"


def test_ips_hashes_and_domains():
    got = typed(
        "dst=10.4.2.17 bad=999.1.1.1 v6 2001:db8::1 clock 14:31:07 "
        "md5 d41d8cd98f00b204e9800998ecf8427e sha1 da39a3ee5e6b4b0d3255bfef95601890afd80709 "
        "sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 "
        "open Invoice_4471.docm and report.pdf; resolve cdn-update-service.net"
    )
    assert ("ip", "ipv4", "10.4.2.17") in got and ("ip", "ipv6", "2001:db8::1") in got
    assert not any(v.startswith("999.") for _, _, v in got)
    assert not any(t == "ip" and v.startswith("14:") for t, _, v in got)
    assert {st for t, st, _ in got if t == "hash"} == {"md5", "sha1", "sha256"}
    assert ("domain", "fqdn", "cdn-update-service.net") in got
    assert ("file", "filename", "Invoice_4471.docm") in got and ("file", "filename", "report.pdf") in got
    assert not any(t == "domain" and v.endswith((".pdf", ".docm")) for t, _, v in got)


def test_hash_subtype_from_context():
    got = typed(
        "tls ja3=d41d8cd98f00b204e9800998ecf8427e ja4=t13d1516h2_8daaf6152771_b186095e22b6"
        " md5=0cc175b9c0f1b6a831c399e269772661"
    )
    assert ("hash", "ja3", "d41d8cd98f00b204e9800998ecf8427e") in got
    assert ("hash", "ja4", "t13d1516h2_8daaf6152771_b186095e22b6") in got
    assert ("hash", "md5", "0cc175b9c0f1b6a831c399e269772661") in got


def test_hosts_users_processes():
    got = typed(
        "WKS-FIN-07 ran C:\\Windows\\System32\\rundll32.exe as CORP\\J.Moreno; host=web01 user=svc-backup; "
        "Accepted password for admin2 from 10.0.0.5; computer: dc01",
        {"dc01"},
    )
    assert (
        ("host", "hostname", "WKS-FIN-07") in got
        and ("host", "hostname", "WEB01") in got
        and ("host", "hostname", "DC01") in got
    )
    assert (
        ("user", "domain_account", "CORP\\j.moreno") in got
        and ("user", "username", "svc-backup") in got
        and ("user", "username", "admin2") in got
    )
    assert ("process", "image", "rundll32.exe") in got
    assert not any(t == "user" and "System32" in v for t, _, v in got)


def test_email_artifact():
    mail = (
        "From: Accounts <billing@invoices-portal.example>\n"
        "To: j.moreno@corp.example\n"
        "Subject: Invoice 4471 overdue\n"
        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)\n"
        "Click https://invoices-portal.example/view?id=4471 to review.\n"
    )
    got = typed(mail)
    assert ("email", "address", "billing@invoices-portal.example") in got and (
        "email",
        "address",
        "j.moreno@corp.example",
    ) in got
    assert ("email_subject", "subject", "Invoice 4471 overdue") in got
    assert ("user_agent", "ua", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)") in got
    assert ("url", "url", "https://invoices-portal.example/view?id=4471") in got


def test_registry_and_http_host():
    got = typed(
        "reg add HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\upd /d c:\\x.exe;"
        " proxy dst=203.0.113.44 host=cdn-update-service.net"
    )
    assert ("registry", "key", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\upd") in got
    assert ("domain", "fqdn", "cdn-update-service.net") in got  # a public HTTP Host is a domain, not a machine name


def test_normalize():
    assert normalize("domain", "Evil.COM.") == "evil.com"
    assert normalize("host", "wks-fin-07") == "WKS-FIN-07"
    assert normalize("host", "Web01.Corp.Local") == "web01.corp.local"
    assert normalize("user", "corp\\J.Moreno") == "CORP\\j.moreno"
    assert normalize("url", "HXXPS://Evil[.]COM/Path") == "https://evil.com/Path"


def test_times():
    ts = extract_times(
        "a 2026-10-05T14:31:07Z b 2026-10-05 16:31:07+02:00 c Oct  5 14:40:02 d 2026-10-06", default_year=2026
    )
    iso = [(t.at.isoformat(), t.precision) for t in ts]
    assert ("2026-10-05T14:31:07+00:00", "second") in iso
    assert iso.count(("2026-10-05T14:31:07+00:00", "second")) == 2  # offset converted to UTC
    assert ("2026-10-05T14:40:02+00:00", "second") in iso
    assert ("2026-10-06T00:00:00+00:00", "day") in iso
    assert extract_times("2026-10-05T14:31Z")[0].precision == "minute"


def test_suggest_events_src_dst_arrow_and_kind():
    text = (
        "2026-09-21T15:47:19Z src=10.4.2.17 dst=10.4.1.10 SMB \\\\FS-01\\ADMIN$ user=CORP\\j.moreno EventID=4624\n"
        "no timestamp on this line 10.1.1.1\n"
        "2026-09-21T16:22:30Z FS-01 -> 198.51.100.23 bytes_out=431967232 exfil\n"
        "2026-09-21T09:14:55Z WKS-HR-02 schtasks /create /tn UpdateCheck\n"
    )
    s = suggest_events(text)
    assert len(s) == 3
    assert s[0]["source"] == {"type": "ip", "value": "10.4.2.17"} and s[0]["target"] == {
        "type": "ip",
        "value": "10.4.1.10",
    }
    principal, src, dst, target = s[0]["principal"], s[1]["source"], s[1]["target"], s[2]["target"]
    assert principal is not None and src is not None and dst is not None and target is not None
    assert s[0]["kind"] == "movement" and principal["value"] == "CORP\\j.moreno"
    assert src["value"] == "FS-01" and dst["value"] == "198.51.100.23" and s[1]["kind"] == "exfil"
    assert s[2]["kind"] == "persistence" and target["value"] == "WKS-HR-02" and s[2]["source"] is None


def test_guess_kind():
    assert guess_kind("4625 failed password for x") == "auth"
    assert guess_kind("powershell -enc AAA spawned") == "execution"
    assert guess_kind("nltest /dclist") == "discovery"
    assert guess_kind("host isolated by EDR") == "containment"
    assert guess_kind("MAIL-01 accepted message from 198.51.100.7") == "delivery"
    assert guess_kind("nothing to see") == "other"


@pytest.mark.parametrize(
    ("line", "kind"),
    [
        ("Technique: T1003.001 OS Credential Dumping", "credential"),
        ("Behavior: read the memory of lsass.exe", "credential"),
        ("EventID=10 TargetImage=C:\\Windows\\system32\\lsass.exe", "credential"),
        ("Image: helper.exe kerberoast [arguments truncated]", "credential"),
        # a sign-in that LSASS handled is a sign-in, and a ticket request is a ticket request
        ("EventID=4624 LogonType=3 ProcessName=C:\\Windows\\System32\\lsass.exe", "auth"),
        ("EventID=4769 TicketEncryptionType=0x17 ServiceName=svc-sql", "auth"),
    ],
)
def test_guess_kind_tells_stolen_credentials_from_used_ones(line, kind):
    assert guess_kind(line) == kind


def test_colocated_host_and_destination():
    pairs = colocated_pairs(
        "2026-09-21T14:31:07Z proxy src=10.4.2.17 dst=203.0.113.44 host=cdn-update-service.net method=GET"
    )
    assert (("domain", "cdn-update-service.net"), ("ip", "203.0.113.44")) in pairs


ADDRESSES = [f"10.4.{i // 200}.{i % 200 + 1}" for i in range(150)]
MAIL_HEADERS = "From: ap@invoices.example\nTo: r.chen@corp.example\nDate: Thu, 25 Sep 2026 08:41:12 +0000\n\n"


@pytest.mark.parametrize(
    ("text", "kept"),
    [
        (f"2026-10-01T10:00:00Z scan of {' '.join(ADDRESSES)}", ADDRESSES[:100]),
        (MAIL_HEADERS + " ".join(ADDRESSES), ["ap@invoices.example", "r.chen@corp.example", *ADDRESSES[:98]]),
    ],
    ids=["log-line", "email-delivery"],
)
def test_a_suggested_event_names_its_first_100_values_in_reading_order(text, kept):
    [event] = suggest_events(text)

    assert [o["value"] for o in event["observables"]] == kept


def test_a_destination_no_ip_observable_can_hold_pairs_with_no_domain():
    """IPv4 written inside IPv6 is refused as an `ip` value (SPEC 4.3), so it is no merge evidence."""
    pairs = colocated_pairs("2026-09-21T14:31:07Z proxy dst=::ffff:203.0.113.44 host=cdn-update-service.net")

    assert pairs == []


def test_path_folders_are_not_domain_accounts():
    got = typed(r"Image=C:\Program Files\Microsoft Office\WINWORD.EXE opened Invoice_4471.docm user=CORP\j.moreno")
    assert ("user", "domain_account", r"CORP\j.moreno") in got
    assert not any(t == "user" and ("microsoft" in v.lower() or "winword" in v.lower()) for t, _, v in got)


def test_a_pasted_email_is_one_delivery_event():
    assert extract_times("Date: Thu, 25 Sep 2026 10:41:12 +0200")[0].at.isoformat() == "2026-09-25T08:41:12+00:00"
    mail = (
        "Received: from mx.invoice-settlement.example ([198.51.100.7]) by MAIL-01; Thu, 25 Sep 2026 08:41:10 +0000\n"
        "Date: Thu, 25 Sep 2026 08:41:12 +0000\n"
        "From: Accounts <ap@invoice-settlement.example>\n"
        "To: r.chen@corp.example\n"
        "Subject: Remittance advice 88213\n"
        "Please review https://invoice-settlement.example/remit?id=88213\n"
        "2026-09-25T09:00:00Z proxy src=WKS-FIN-07 dst=203.0.113.44\n"
    )
    sug = suggest_events(mail, set())
    assert [s["kind"] for s in sug] == ["delivery", "connection"]
    d = sug[0]
    assert d["source"] == {"type": "ip", "value": "198.51.100.7"} and d["occurred_at"] == "2026-09-25T08:41:10Z"
    assert d["description_analyst"].startswith(
        'Email from ap@invoice-settlement.example to r.chen@corp.example: "Remittance advice 88213",'
        " linking to https://"
    )
    no_relay = suggest_events(
        "Date: 2026-09-25T08:41:12Z\nFrom: ap@invoice-settlement.example\nTo: r.chen@corp.example\n", set()
    )
    assert no_relay[0]["source"] == {"type": "domain", "value": "invoice-settlement.example"}


FOLDED_MAIL = (
    "Received: from mx3.invoice-settlement.example\n"
    " ([198.51.100.7]) by MAIL-01 with ESMTPS id 4F2A9C\n"
    "\tfor <r.chen@corp.example>; Thu, 25 Sep 2026 08:41:10 +0000\n"
    "Date: Thu, 25 Sep 2026 08:41:04 +0000\n"
    "From: Accounts <ap@invoice-settlement.example>\n"
    "To: r.chen@corp.example\n"
    "Subject: Remittance advice\n"
    " 88213\n"
    "\n"
)


@pytest.mark.regression
def test_a_mail_header_folded_over_several_lines_is_part_of_the_one_delivery():
    """Regression: the folded end of a Received header, which carries its time, was suggested as an event of its own."""
    [delivery] = suggest_events(FOLDED_MAIL + "Please review the advice.\n")

    assert (delivery["kind"], delivery["occurred_at"]) == ("delivery", "2026-09-25T08:41:10Z")
    assert delivery["source"] == {"type": "ip", "value": "198.51.100.7"}
    assert '"Remittance advice 88213"' in delivery["description_analyst"]
    assert delivery["line_start"] == 0


@pytest.mark.parametrize("text", ["\nThe proxy has it\n", "See the proxy\n", "\nLogs:\n"])
def test_an_indented_log_line_in_a_mails_text_is_still_an_event(text):
    """Only a header's own lines are folded into it: not what follows the mail's text, nor a `Logs:` in it."""
    log = "  2026-09-25T09:00:00Z proxy src=WKS-FIN-07 dst=203.0.113.44\n"
    mail = FOLDED_MAIL.rstrip("\n") + "\n" + text + log

    events = suggest_events(mail)

    assert [(e["kind"], e["occurred_at"]) for e in events] == [
        ("delivery", "2026-09-25T08:41:10Z"),
        ("connection", "2026-09-25T09:00:00Z"),
    ]
    assert mail[events[1]["line_start"] :] == log
    assert events[1]["description_analyst"] == log.strip()


def test_a_mail_pasted_with_every_line_indented_keeps_its_headers_apart():
    mail = "  From: ap@invoices.example\n  To: r.chen@corp.example\n  Date: Thu, 25 Sep 2026 08:41:12 +0000\n"

    [delivery] = suggest_events(mail)

    assert delivery["description_analyst"] == "Email from ap@invoices.example to r.chen@corp.example"


def test_indented_lines_of_a_log_are_never_joined():
    lines = [f"  2026-09-25T09:0{i}:00Z proxy dst=203.0.113.44\n" for i in range(2)]

    events = suggest_events("Result: 2 hits\n" + "".join(lines))

    assert [e["occurred_at"] for e in events] == ["2026-09-25T09:00:00Z", "2026-09-25T09:01:00Z"]
