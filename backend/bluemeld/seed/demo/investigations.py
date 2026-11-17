"""The demo's other boards: #2 a scheduled task with a draft TTP, an action request and a Gold
question; #3 password spraying with its TTP in the Fusion cell queue; #4 Kerberoasting at TLP:RED
with Management; #6 an RDP logon adjacent to #2; and Blue team 2's one board."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...actions import assistance, decisions
from ...actions import service as actions
from ...boards import service as boards
from ...boards.models import Investigation
from ...reports import pipeline
from ...ttp import actors as actor_service
from ...ttp import links as ttp_links
from ...ttp.models import TTPReport, TTPReportObservable
from .common import Board, Demo, observable, to_management


def seed_scheduled_task(db: Session, demo: Demo) -> Investigation:
    """#2, open: a scheduled task on an HR workstation, its TTP still a draft."""
    alice = demo.people["alice"]
    b2 = boards.create_investigation(
        db,
        alice,
        demo.ws["blue-1"],
        "Suspicious scheduled task on WKS-HR-02",
        origin="observation",
        origin_detail="alert",
    )
    board = Board(db, alice, b2)
    card, ev = board.excerpt(
        "2026-09-23T09:14:55Z WKS-HR-02 EventID=4698 task=\\Microsoft\\Windows\\UpdateCheck "
        'action="C:\\Users\\Public\\upd.exe" user=CORP\\h.ali\n'
        "2026-09-23T09:15:30Z WKS-HR-02 upd.exe connect dst=203.0.113.80 dport=8443",
        "Task Scheduler and EDR network event",
    )
    board.tag("host", "WKS-HR-02", [ev.id])
    boards.add_hypothesis(db, alice, b2, "Persistence via a scheduled task that launches a second-stage binary")
    task = board.event(
        {
            "occurred_at": "2026-09-23T09:14:55Z",
            "kind": "persistence",
            "target": {"type": "host", "value": "WKS-HR-02"},
            "principal": {"type": "user", "value": "CORP\\h.ali"},
            "description_analyst": "Scheduled task UpdateCheck created, running C:\\Users\\Public\\upd.exe as h.ali.",
            "evidence_ids": [ev.id],
            "card_id": card.id,
        }
    )
    board.ttp(
        "T1053.005",
        events=[task],
        cards=[card],
        confidence="medium",
        template_values={"task_name": "\\Microsoft\\Windows\\UpdateCheck"},
    )
    boards.post_card(
        db, alice, b2, "Next: pull the task XML and the hash of upd.exe. @coach what should I look at first?"
    )
    actions.raise_request(
        db,
        alice,
        b2,
        {
            "action_key": "isolate_host_edr",
            "target": "WKS-HR-02",
            "scope": "Network-contain",
            "justification": "Unknown binary persisted by a scheduled task and calling out to 203.0.113.80.",
            "evidence_ids": [ev.id],
            "urgency": "urgent",
        },
    )
    assistance.ask_gold(
        db,
        alice,
        b2,
        platform="CrowdStrike",
        question="How do I pull the full process tree for upd.exe from Falcon for the last 24 hours?",
        card_id=card.id,
    )
    return b2


def seed_password_spraying(db: Session, demo: Demo) -> None:
    """#3: password spraying against the VPN, its TTP waiting in the Fusion cell queue under an
    actor the team proposed."""
    lee = demo.people["lee"]
    sprayer = actor_service.create(
        db,
        lee,
        {
            "name": "VPN sprayer (192.0.2.x)",
            "kind": "cluster",
            "description": "Proposed by Blue team 1: low-and-slow password spraying from 192.0.2.0/24.",
        },
        demo.ws["blue-1"].id,
    )
    b3 = boards.create_investigation(
        db, lee, demo.ws["blue-1"], "Password spraying against the VPN gateway", origin="hypothesis"
    )
    board = Board(db, lee, b3)
    card, ev = board.excerpt(
        "2026-09-22T02:10:00Z VPN-GW auth failure user=a.smith src=192.0.2.200\n"
        "2026-09-22T02:10:02Z VPN-GW auth failure user=b.jones src=192.0.2.200\n"
        "2026-09-22T02:10:04Z VPN-GW auth failure user=c.wu src=192.0.2.200\n"
        "2026-09-22T02:14:40Z VPN-GW auth success user=d.ortiz src=192.0.2.200",
        "VPN gateway authentication log",
    )
    board.tag("host", "VPN-GW", [ev.id])
    board.tag("ip", "192.0.2.200", [ev.id])
    board.tag("user", "d.ortiz", [ev.id])
    spray = board.event(
        {
            "occurred_at": "2026-09-22T02:10:00Z",
            "kind": "auth",
            "source": {"type": "ip", "value": "192.0.2.200"},
            "target": {"type": "host", "value": "VPN-GW"},
            "description_analyst": "120 failed logons across 118 accounts from 192.0.2.200 in four minutes.",
            "description_management": (
                "Someone on the internet tried one or two common passwords against many staff accounts on the VPN."
            ),
            "evidence_ids": [ev.id],
        }
    )
    board.event(
        {
            "occurred_at": "2026-09-22T02:14:40Z",
            "kind": "auth",
            "source": {"type": "ip", "value": "192.0.2.200"},
            "target": {"type": "host", "value": "VPN-GW"},
            "principal": {"type": "user", "value": "d.ortiz"},
            "description_analyst": "Successful VPN logon for d.ortiz from the spraying source.",
            "evidence_ids": [ev.id],
        }
    )
    b3.summary = (
        "A single external address sprayed common passwords at the VPN on 22 September and one account (d.ortiz) "
        "signed in successfully."
    )
    spray_ttp = board.ttp(
        "T1110.003",
        events=[spray],
        cards=[card],
        actor=sprayer,
        confidence="medium",
        management_text="Someone tried common passwords against many VPN accounts; one account signed in.",
        template_values={"attempts": 120, "accounts_targeted": 118},
    )
    pipeline.submit(db, lee, demo.org, spray_ttp)


def seed_kerberoasting(db: Session, demo: Demo) -> Investigation:
    """#4: Kerberoasting, its TTP with Management at TLP:RED (only cleared viewers see it), and a
    lockout request the Fusion cell endorsed."""
    lee = demo.people["lee"]
    b4 = boards.create_investigation(db, lee, demo.ws["blue-1"], "Kerberoasting from WKS-FIN-03", origin="hypothesis")
    board = Board(db, lee, b4)
    _, ev = board.excerpt(
        "2026-09-22T11:02:10Z DC-01 EventID=4769 service=svc-backup ticket_encryption=0x17 client=10.4.2.13 "
        "user=CORP\\p.nguyen\n"
        "2026-09-22T11:02:11Z DC-01 EventID=4769 service=svc-sql ticket_encryption=0x17 client=10.4.2.13 "
        "user=CORP\\p.nguyen",
        "DC-01: RC4 service-ticket requests",
    )
    for account in ("svc-backup", "svc-sql"):
        board.tag("user", account, [ev.id])
    roast = board.event(
        {
            "occurred_at": "2026-09-22T11:02:10Z",
            "kind": "auth",
            "source": {"type": "host", "value": "WKS-FIN-03"},
            "target": {"type": "host", "value": "DC-01"},
            "principal": {"type": "user", "value": "CORP\\p.nguyen"},
            "description_analyst": (
                "Burst of RC4 (0x17) service-ticket requests for svc-backup and svc-sql from WKS-FIN-03."
            ),
            "description_management": (
                "A finance workstation asked the domain controller for service passwords in a way attackers use "
                "to crack them offline."
            ),
            "evidence_ids": [ev.id],
        }
    )
    b4.summary = (
        "WKS-FIN-03 requested RC4 service tickets for svc-backup and svc-sql on 22 September, consistent with "
        "Kerberoasting."
    )
    kerb = board.ttp(
        "T1558.003",
        events=[roast],
        confidence="medium",
        management_text=(
            "A finance workstation requested service-account tickets in a pattern used to steal passwords. Reset "
            "the two service-account passwords today."
        ),
        template_values={"encryption": "RC4 (0x17)"},
    )
    _service_accounts_only(db, demo, board, kerb)
    ar = actions.raise_request(
        db,
        lee,
        b4,
        {
            "action_key": "lockout_user",
            "target": "svc-backup",
            "scope": "Disable and rotate",
            "justification": "Ticket for svc-backup requested with RC4; password may be cracked offline.",
            "evidence_ids": [ev.id],
            "urgency": "routine",
            "ttp_report_id": kerb.id,
        },
    )
    decisions.endorse(db, demo.people["ivy"], ar, "Endorse; rotation is low-risk if backups are paused for an hour.")
    to_management(db, demo, kerb, tlp="RED")
    return b4


def _service_accounts_only(db: Session, demo: Demo, board: Board, report: TTPReport) -> None:
    """Replace the report's autofilled observables with the two service accounts: the requesting
    account is not a service account."""
    for row in list(
        db.scalars(select(TTPReportObservable).where(TTPReportObservable.ttp_report_id == report.id)).all()
    ):
        db.delete(row)
    db.flush()
    for account in ("svc-backup", "svc-sql"):
        ttp_links.add_observable(
            db,
            board.p,
            report,
            {
                "observable_id": observable(db, demo.ws["blue-1"].id, "user", account).id,
                "field_key": "service_accounts",
            },
        )


def seed_rdp(db: Session, demo: Demo) -> Investigation:
    """#6, adjacent to #2: an RDP logon to the same HR workstation shortly before the task."""
    alice = demo.people["alice"]
    b6 = boards.create_investigation(
        db, alice, demo.ws["blue-1"], "RDP from an operations workstation to WKS-HR-02", origin="observation"
    )
    board = Board(db, alice, b6)
    card, ev = board.excerpt(
        "2026-09-23T08:52:10Z WKS-HR-02 EventID=4624 logon_type=10 src=10.4.3.41 user=CORP\\h.ali",
        "WKS-HR-02 security log: RDP logon",
    )
    board.event(
        {
            "occurred_at": "2026-09-23T08:52:10Z",
            "kind": "auth",
            "source": {"type": "ip", "value": "10.4.3.41"},
            "target": {"type": "host", "value": "WKS-HR-02"},
            "principal": {"type": "user", "value": "CORP\\h.ali"},
            "description_analyst": (
                "RDP logon to WKS-HR-02 from WKS-OPS-11 as h.ali, twenty minutes before the scheduled task appeared."
            ),
            "evidence_ids": [ev.id],
            "card_id": card.id,
        }
    )
    return b6


def seed_blue_team_2(db: Session, demo: Demo) -> None:
    """Blue team 2's one board."""
    bob = demo.people["bob"]
    b5 = boards.create_investigation(
        db, bob, demo.ws["blue-2"], "Unusual outbound DNS volume from WEB-01", origin="observation"
    )
    boards.post_card(
        db,
        bob,
        b5,
        "DNS query volume from WEB-01 is 40x baseline since 06:00. Long random subdomains under tx.example-cdn.net.",
    )
