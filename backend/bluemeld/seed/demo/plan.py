"""Blue team 1's plan, its top (SPEC 2.21): a working theory in its third version with a change Lee suggested
waiting for approval, and what the team knows, its facts and assumptions, one assumption ruled out."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import timedelta
from typing import Final

from sqlalchemy.orm import Session

from ...db import utcnow
from ...plan import service as plan
from ...plan.models import KnownKind
from .common import Demo

CURRENT_THEORY: Final = (
    "A phishing email opened on WKS-FIN-07 on 21 September ran PowerShell that still calls 203.0.113.44 every "
    "minute. Using j.moreno's account, the actor reached FS-01, archived the finance share and sent 412 MB to "
    "198.51.100.23. The scheduled task on WKS-HR-02 two days later is probably a second foothold, reached over RDP "
    "from WKS-OPS-11."
)

# (who wrote it, how many hours ago, the working theory), oldest first; the last is the current one
THEORIES: Final[Sequence[tuple[str, int, str]]] = (
    ("ian", 30, "A phishing email opened on WKS-FIN-07 ran PowerShell that calls 203.0.113.44 every minute."),
    (
        "mara",
        20,
        "A phishing email opened on WKS-FIN-07 on 21 September ran PowerShell that still calls 203.0.113.44 every "
        "minute. Using j.moreno's account, the actor reached FS-01 and sent 412 MB of the finance share to "
        "198.51.100.23.",
    ),
    ("mara", 1, CURRENT_THEORY),
)

SUGGESTION: Final = (
    CURRENT_THEORY + " The Kerberoasting from WKS-FIN-03 on 22 September means the actor may now hold the svc-backup "
    "and svc-sql passwords."
)

# (kind, who added it, how many hours ago, the text, its source), oldest first
ONE_ACTOR: Final = "Only one actor is in the network."
KNOWN: Final[Sequence[tuple[str, str, int, str, str]]] = (
    (
        KnownKind.FACT,
        "lee",
        26,
        "j.moreno's account signed in to FS-01 over SMB at 15:47 on 21 September.",
        "An event on investigation\u00a0#1",
    ),
    (
        KnownKind.FACT,
        "alice",
        25,
        "j.moreno opened Invoice_4471.docm on WKS-FIN-07 at 14:03 on 21 September.",
        "TTP report: Spearphishing Attachment, investigation\u00a0#1",
    ),
    (
        KnownKind.FACT,
        "alice",
        24,
        "WKS-FIN-07 calls 203.0.113.44 every 60 seconds over HTTPS.",
        "The answer to “Is any machine calling out at regular intervals?”",
    ),
    (KnownKind.ASSUMPTION, "ian", 23, "The actor was not inside before 21 September.", ""),
    (KnownKind.ASSUMPTION, "lee", 22, "The actor came in through the VPN.", ""),
    (KnownKind.ASSUMPTION, "mara", 21, ONE_ACTOR, ""),
    (KnownKind.ASSUMPTION, "mara", 20, "The backups were not touched.", ""),
    (
        KnownKind.FACT,
        "lee",
        3,
        "412 MB left FS-01 for 198.51.100.23 at 16:22 on 21 September.",
        "TTP report: Exfiltration Over Alternative Protocol, investigation\u00a0#1",
    ),
    (
        KnownKind.FACT,
        "alice",
        2,
        "A scheduled task named UpdateCheck was created on WKS-HR-02 at 09:14 on 23 September.",
        "",
    ),
    (KnownKind.ASSUMPTION, "lee", 2, "The scheduled task on WKS-HR-02 belongs to the same actor.", ""),
    (
        KnownKind.FACT,
        "lee",
        1,
        "WKS-FIN-03 requested RC4 service tickets for svc-backup and svc-sql at 11:02 on 22 September.",
        "The answer to “Which accounts requested RC4 service tickets since 21 September?”",
    ),
)

# the assumption Ian ruled out, and how many hours ago
RULED_OUT: Final = ("The actor came in through the VPN.", 6)


def seed_plan(db: Session, demo: Demo) -> None:
    """Blue team 1's working theory, its earlier versions and Lee's suggested change, and what it knows."""
    ws, now = demo.ws["blue-1"], utcnow()
    for who, hours, text in THEORIES:
        plan.write_theory(db, demo.people[who], ws, text).written_at = now - timedelta(hours=hours)
    plan.write_theory(db, demo.people["lee"], ws, SUGGESTION).written_at = now - timedelta(minutes=10)
    for kind, who, hours, text, source in KNOWN:
        item = plan.add_known(db, demo.people[who], ws, kind=kind, text=text, source=source)
        item.added_at = item.updated_at = now - timedelta(hours=hours)
        if text == RULED_OUT[0]:
            plan.edit_known(db, demo.people["ian"], ws, item, wanted=plan.KnownEdit(ruled_out=True))
            item.ruled_out_at = item.updated_at = now - timedelta(hours=RULED_OUT[1])
