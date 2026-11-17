"""Investigation #1, the full story: a phishing attachment on a finance workstation, beaconing,
movement to the finance file server, and data theft. Its first note (edited once, so it has an
edit history), log excerpts, observables (one tagged from the tag menu), hypotheses, timeline, the
checks that found nothing (or couldn't be run), and
summaries."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Final, NamedTuple

from sqlalchemy.orm import Session

from ...boards import service as boards
from ...boards.models import Card, CheckOutcome, CheckReason, Event, Evidence, Investigation
from ...boards.searches import TimeSpan
from .common import T0, Board, Demo, at_minutes

TITLE: Final = "Finance workstation beaconing to cdn-update-service[.]net"
# How far back the proxy search for other downloads of the stage two reached, before the phishing message.
PROXY_LOOKBACK: Final = timedelta(days=7)
# Alice's first note as she posted it, and as she corrected it once the proxy log showed the interval.
FIRST_NOTE_POSTED: Final = "IDS alert on WKS-FIN-07: repeated HTTPS to 203.0.113.44 every ~30s. Pulling proxy now."
FIRST_NOTE: Final = "IDS alert on WKS-FIN-07: repeated HTTPS to 203.0.113.44 every ~60s. Pulling proxy and Sysmon now."

# (key, log text, caption), posted and promoted to evidence in this order
EXCERPTS: Final[Sequence[tuple[str, str, str]]] = (
    (
        "mail",
        "2026-09-21T13:58:40Z MAIL-01 accepted message from=<billing@invoices-portal.example> relay=198.51.100.7 "
        'to=<j.moreno@corp.example> subject="Invoice 4471 overdue" attachment=Invoice_4471.docm',
        "Mail gateway log: the phishing message",
    ),
    (
        "sys",
        "2026-09-21T14:03:12Z WKS-FIN-07 Sysmon EventID=1 "
        "Image=C:\\Program Files\\Microsoft Office\\WINWORD.EXE opened Invoice_4471.docm user=CORP\\j.moreno\n"
        "2026-09-21T14:03:15Z WKS-FIN-07 Sysmon EventID=1 Image=powershell.exe ParentImage=WINWORD.EXE "
        'CommandLine="powershell -nop -w hidden -enc SQBFAFgA" user=CORP\\j.moreno',
        "Sysmon: Word spawning encoded PowerShell",
    ),
    (
        "proxy",
        "2026-09-21T14:31:07Z proxy src=10.4.2.17 dst=203.0.113.44 host=cdn-update-service.net method=GET "
        "uri=/update/stage2.bin bytes_in=4096 status=200 ja3=a0e9f5d64349fb13191bc781f81f42e1\n"
        "2026-09-21T14:40:00Z proxy src=10.4.2.17 dst=203.0.113.44 host=cdn-update-service.net method=POST "
        "uri=/beacon interval=60s",
        "Proxy: stage-two download and beaconing",
    ),
    (
        "disc",
        '2026-09-21T15:12:44Z WKS-FIN-07 Sysmon EventID=1 CommandLine="net group \\"domain admins\\" /domain" '
        "user=CORP\\j.moreno\n"
        '2026-09-21T15:13:02Z WKS-FIN-07 CommandLine="nltest /dclist:corp"',
        "Discovery commands",
    ),
    (
        "smb",
        "2026-09-21T15:47:19Z src=10.4.2.17 dst=10.4.1.10 SMB \\\\FS-01\\ADMIN$ logon user=CORP\\j.moreno "
        "logon_type=3 EventID=4624",
        "FS-01 security log: network logon over SMB",
    ),
    (
        "zip",
        "2026-09-21T16:05:02Z FS-01 Sysmon EventID=1 Image=C:\\ProgramData\\7z.exe "
        'CommandLine="7z a -p c:\\programdata\\f.7z D:\\Shares\\Finance\\*" user=CORP\\j.moreno',
        "7-Zip archiving the finance share",
    ),
    (
        "exf",
        "2026-09-21T16:22:30Z firewall src=10.4.1.10 dst=198.51.100.23 dport=443 bytes_out=431967232 action=allow",
        "Firewall: 412 MB out from FS-01",
    ),
)

# (type, value, the excerpts that show it, subtype), confirmed in this order
OBSERVABLES: Final[Sequence[tuple[str, str, Sequence[str], str | None]]] = (
    ("host", "WKS-FIN-07", ["sys"], None),
    ("host", "FS-01", ["smb"], None),
    ("host", "MAIL-01", ["mail"], None),
    ("user", "CORP\\j.moreno", ["sys", "smb"], None),
    ("email", "billing@invoices-portal.example", ["mail"], None),
    ("email", "j.moreno@corp.example", ["mail"], None),
    ("email_subject", "Invoice 4471 overdue", ["mail"], None),
    ("file", "Invoice_4471.docm", ["mail", "sys"], "filename"),
    ("ip", "203.0.113.44", ["proxy"], None),
    ("domain", "cdn-update-service.net", ["proxy"], None),
    ("hash", "a0e9f5d64349fb13191bc781f81f42e1", ["proxy"], "ja3"),
    ("url", "http://cdn-update-service.net/update/stage2.bin", ["proxy"], None),
    ("ip", "198.51.100.23", ["exf"], None),
    ("ip", "198.51.100.7", ["mail"], None),
    ("process", "powershell.exe", ["sys"], None),
    ("process", "winword.exe", ["sys"], None),
    ("process", "7z.exe", ["zip"], None),
    ("file", "f.7z", ["zip"], "filename"),
)

# the command line Alice tags from the Sysmon card with the tag menu
TAGGED_COMMAND: Final = "powershell -nop -w hidden -enc SQBFAFgA"

Endpoint = tuple[str, str] | None  # (observable type, value)


class StoryEvent(NamedTuple):
    """One event of the story, for the timeline."""

    key: str
    minutes: float  # after T0
    kind: str
    source: Endpoint
    target: Endpoint
    principal: Endpoint
    analyst: str  # the description for analysts
    management: str  # the description for Management
    excerpts: Sequence[str]  # the evidence, by excerpt key


STORY: Final[Sequence[StoryEvent]] = (
    StoryEvent(
        "mail",
        0,
        "delivery",
        ("ip", "198.51.100.7"),
        ("host", "MAIL-01"),
        None,
        "Message with macro attachment Invoice_4471.docm accepted by MAIL-01 for j.moreno.",
        "An email with a malicious attachment reached the company's mail server, addressed to a finance employee.",
        ["mail"],
    ),
    StoryEvent(
        "exec",
        4.53,
        "execution",
        None,
        ("host", "WKS-FIN-07"),
        ("user", "CORP\\j.moreno"),
        "WINWORD.EXE spawned powershell.exe with an encoded command after j.moreno opened the attachment.",
        "The employee opened the attachment on their finance workstation, which quietly ran hidden code.",
        ["sys"],
    ),
    StoryEvent(
        "stage2",
        32.45,
        "connection",
        ("host", "WKS-FIN-07"),
        ("domain", "cdn-update-service.net"),
        ("process", "powershell.exe"),
        "powershell.exe spawned by WINWORD.EXE fetched /update/stage2.bin from cdn-update-service[.]net; 4 KB down.",
        "Hidden code launched by the opened attachment contacted an outside server to download its next stage.",
        ["proxy"],
    ),
    StoryEvent(
        "beacon",
        41.33,
        "connection",
        ("host", "WKS-FIN-07"),
        ("ip", "203.0.113.44"),
        None,
        "Beaconing every 60 s to 203.0.113.44 over HTTPS POST /beacon.",
        "The infected workstation began checking in with the attacker's server every minute.",
        ["proxy"],
    ),
    StoryEvent(
        "disc",
        74.07,
        "discovery",
        None,
        ("host", "WKS-FIN-07"),
        ("user", "CORP\\j.moreno"),
        'net group "domain admins" /domain and nltest /dclist from j.moreno\'s session.',
        "The attacker looked up the network's administrator accounts and servers.",
        ["disc"],
    ),
    StoryEvent(
        "smb",
        108.65,
        "movement",
        ("host", "WKS-FIN-07"),
        ("host", "FS-01"),
        ("user", "CORP\\j.moreno"),
        "SMB logon to \\\\FS-01\\ADMIN$ as CORP\\j.moreno (logon type 3).",
        "Using the employee's account, the attacker moved from the workstation to the finance file server.",
        ["smb"],
    ),
    StoryEvent(
        "zip",
        126.37,
        "execution",
        None,
        ("host", "FS-01"),
        ("user", "CORP\\j.moreno"),
        "7z.exe archived D:\\Shares\\Finance into c:\\programdata\\f.7z with a password.",
        "The attacker packed the finance share into a password-protected archive.",
        ["zip"],
    ),
    StoryEvent(
        "exfil",
        143.83,
        "exfil",
        ("host", "FS-01"),
        ("ip", "198.51.100.23"),
        None,
        "FS-01 sent 412 MB over 443/tcp to 198.51.100.23.",
        "About 400 MB of finance files were sent from the file server to an outside server.",
        ["exf"],
    ),
)

SUMMARY: Final = (
    "On 21 September a phishing attachment opened on WKS-FIN-07 ran encoded PowerShell that beaconed to "
    "203.0.113.44. Using j.moreno's account the actor moved to FS-01, archived the finance share, and sent 412 MB "
    "to 198.51.100.23."
)
MANAGEMENT_SUMMARY: Final = (
    "A finance employee opened a malicious email attachment on 21 September. Over the next two and a half hours "
    "the attacker used that employee's account to reach the finance file server and copy about 400 MB of finance "
    "files out of the company. The outside servers are now blocked and the workstation is isolated."
)
ASSESSMENT: Final = (
    "Targeted data theft against finance: a tailored invoice lure, quick discovery of admin groups, a direct move "
    "to the finance share, and a password-protected archive."
)


@dataclass(frozen=True)
class Intrusion:
    """Investigation #1 as later parts of the seed use it: its excerpt cards and evidence by
    excerpt key, and its timeline events by story key."""

    board: Investigation
    cards: Mapping[str, Card]
    evidence: Mapping[str, Evidence]
    events: Mapping[str, Event]


def seed_intrusion(db: Session, demo: Demo) -> Intrusion:
    """Alice's board for the intrusion, up to its summaries and assessment."""
    alice = demo.people["alice"]
    b1 = boards.create_investigation(db, alice, demo.ws["blue-1"], TITLE, origin="observation", origin_detail="alert")
    board = Board(db, alice, b1)
    _first_note(board)
    cards: dict[str, Card] = {}
    evidence: dict[str, Evidence] = {}
    for key, text, caption in EXCERPTS:
        cards[key], evidence[key] = board.excerpt(text, caption)
    for type_, value, shown_in, subtype in OBSERVABLES:
        board.tag(type_, value, [evidence[k].id for k in shown_in], subtype=subtype)
    _tag_command(db, board, cards["sys"], evidence["sys"])
    boards.add_hypothesis(db, alice, b1, "Commodity loader beaconing; probably opportunistic")
    boards.add_hypothesis(
        db, demo.people["lee"], b1, "Targeted intrusion: phishing to finance, then data theft from the finance share"
    )
    events = {row.key: _story_event(board, row, evidence) for row in STORY}
    _log_checks(board)
    b1.summary = SUMMARY
    b1.management_summary = MANAGEMENT_SUMMARY
    b1.assessment = ASSESSMENT
    b1.assessment_confidence = "high"
    return Intrusion(board=b1, cards=cards, evidence=evidence, events=events)


def _log_checks(board: Board) -> None:
    """What the team looked for and didn't find: no other workstation fetched the stage two, and the
    payroll servers couldn't be searched for the loader."""
    boards.log_check(
        board.db,
        board.p,
        board.inv,
        boards.Check(
            what="Looked for the stage-two download from any other finance workstation",
            platform="Splunk",
            outcome=CheckOutcome.NOTHING_FOUND,
            query='index=proxy uri="/update/stage2.bin" NOT src=10.4.2.17 | stats count by src',
            span=TimeSpan(T0 - PROXY_LOOKBACK, T0 + timedelta(hours=3)),
            data_source="proxy logs",
        ),
    )
    boards.log_check(
        board.db,
        board.p,
        board.inv,
        boards.Check(
            what="Looked for the same loader on the payroll servers",
            platform="CrowdStrike",
            outcome=CheckOutcome.COULD_NOT_CHECK,
            data_source="EDR telemetry",
            reason=CheckReason.NO_TELEMETRY,
            reason_text="The payroll servers have no Falcon sensor yet",
        ),
    )


def _first_note(board: Board) -> None:
    """The board's first note, posted and then corrected once, so its card has an edit history."""
    note = boards.post_card(board.db, board.p, board.inv, FIRST_NOTE_POSTED)
    boards.update_card(board.db, board.p, board.inv, note, body=FIRST_NOTE)
    boards.unlock_card(board.db, note, board.p)


def _tag_command(db: Session, board: Board, card: Card, ev: Evidence) -> None:
    """The tag menu: select the command line on the Sysmon card, press Alt+T, pick Command line."""
    at = boards.card_text(db, card).index(TAGGED_COMMAND)
    boards.confirm_observable(
        db,
        board.p,
        board.inv,
        type_="command",
        value=TAGGED_COMMAND,
        subtype="cmdline",
        evidence_ids=[ev.id],
        card_id=card.id,
        span=(at, at + len(TAGGED_COMMAND)),
        text=TAGGED_COMMAND,
        deconflict=False,
    )


def _story_event(board: Board, row: StoryEvent, evidence: Mapping[str, Evidence]) -> Event:
    """A story event on the timeline, created as the seed."""
    data: dict[str, object] = {
        "occurred_at": at_minutes(row.minutes),
        "precision": "second",
        "kind": row.kind,
        "description_analyst": row.analyst,
        "description_management": row.management,
        "evidence_ids": [evidence[k].id for k in row.excerpts],
        "confidence": "high",
    }
    for field, endpoint in (("source", row.source), ("target", row.target), ("principal", row.principal)):
        if endpoint:
            data[field] = {"type": endpoint[0], "value": endpoint[1]}
    return boards.create_event(board.db, board.p, board.inv, data, created_via="seed")
