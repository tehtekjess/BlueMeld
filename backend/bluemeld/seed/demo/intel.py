"""The Fusion cell's work in the demo: the curated INVOICE SPIDER actor, the IOCs it vetted from
investigation #1, the advisory delivered to both teams, and the actor's published brief."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from sqlalchemy.orm import Session

from ...bulletins.models import Bulletin
from ...bulletins.service import deliver
from ...observables import service as obs_service
from ...observables.models import IocAction
from ...ttp import actors as actor_service
from ...ttp import briefs
from ...ttp.models import ThreatActor
from .common import Demo, observable

# investigation #1's values the Fusion cell confirms as IOCs, in this order
VETTED_IOCS: Final[Sequence[tuple[str, str]]] = (
    ("ip", "203.0.113.44"),
    ("domain", "cdn-update-service.net"),
    ("ip", "198.51.100.23"),
    ("ip", "198.51.100.7"),
    ("file", "Invoice_4471.docm"),
    ("email", "billing@invoices-portal.example"),
    ("email_subject", "Invoice 4471 overdue"),
    ("hash", "a0e9f5d64349fb13191bc781f81f42e1"),
    ("url", "http://cdn-update-service.net/update/stage2.bin"),
)

SPIDER_BRIEF: Final = (
    "INVOICE SPIDER sends invoice-themed macro documents to finance staff. On opening, encoded PowerShell fetches "
    "a second stage and beacons every 60 seconds over HTTPS. Within two hours the operators enumerate domain admins, "
    "move to the finance file server over SMB with the victim's account, archive the share with a password, and "
    "send it out over 443/tcp. Expect the same lure at other finance teams."
)


def create_invoice_spider(db: Session, demo: Demo) -> ThreatActor:
    """The curated actor investigation #1's reports are attributed to."""
    return actor_service.create(
        db,
        demo.people["ian"],
        {
            "name": "INVOICE SPIDER",
            "kind": "cluster",
            "aliases": ["Invoice-lure cluster"],
            "description": (
                "Invoice-themed macro lures against finance staff, followed by quick movement to file servers and "
                "data theft over HTTPS."
            ),
        },
    )


def vet_iocs(db: Session, demo: Demo) -> None:
    """Ivy confirms investigation #1's IOCs."""
    for type_, value in VETTED_IOCS:
        obs_service.set_ioc(
            db,
            demo.people["ivy"],
            demo.org,
            observable(db, demo.ws["blue-1"].id, type_, value),
            action=IocAction.YES,
            note="Confirmed by the Fusion cell",
        )


def seed_advisory(db: Session, demo: Demo) -> None:
    """An advisory from investigation #1's reports, delivered to both teams."""
    bul = Bulletin(
        org_id=demo.org.id,
        title="Invoice-themed macro lure leading to finance data theft",
        body=(
            "A macro-enabled invoice attachment led to PowerShell beaconing, movement to a finance file server, and "
            "exfiltration within three hours."
        ),
        what_to_look_for=(
            "Office applications spawning PowerShell with encoded commands; HTTPS beaconing at a 60-second "
            "interval; 7-Zip archives with passwords created on file servers."
        ),
        technique_ids=["T1566.001", "T1059.001", "T1071.001", "T1560.001"],
        released_indicators_json=[
            {"type": "ip", "subtype": "ipv4", "value": "203.0.113.44", "note": "C2"},
            {"type": "domain", "subtype": "fqdn", "value": "cdn-update-service.net", "note": "C2"},
            {"type": "ip", "subtype": "ipv4", "value": "198.51.100.23", "note": "exfiltration"},
        ],
        target_class="Finance departments",
        tlp="AMBER",
        created_by=demo.users["ian"].id,
        all_workspaces=True,
    )
    db.add(bul)
    db.flush()
    deliver(db, bul, demo.people["ian"])


def publish_spider_brief(db: Session, demo: Demo, spider: ThreatActor) -> None:
    """Ian writes and publishes INVOICE SPIDER's first brief."""
    brief = briefs.live(db, spider)
    brief.brief_text = SPIDER_BRIEF
    brief.brief_tlp = "AMBER"
    briefs.publish_brief(db, demo.people["ian"], spider, "First brief after the Blue team 1 intrusion.")
