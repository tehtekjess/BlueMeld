"""The link chart: what connects Blue team 1's boards, one named campaign with a drafted theory,
and the open questions around it."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from ...boards import service as boards
from ...boards.models import Investigation
from ...linkchart import campaigns as campaign_service
from ...linkchart import questions as question_service
from ...ttp.models import ThreatActor
from .common import Board, Demo, observable


@dataclass(frozen=True)
class LinkedBoards:
    """The boards the link chart connects: the intrusion (#1), the scheduled task (#2),
    Kerberoasting (#4) and the RDP logon (#6)."""

    intrusion: Investigation
    task: Investigation
    kerberoasting: Investigation
    rdp: Investigation


def seed_linkchart(db: Session, demo: Demo, linked: LinkedBoards, spider: ThreatActor) -> None:
    """The evidence that ties the boards together, the campaign, and four questions (one answered)."""
    _connections(db, demo, linked)
    lee, ws1 = demo.people["lee"], demo.ws["blue-1"]
    foothold = campaign_service.create(
        db,
        lee,
        ws1,
        campaign_service.NewCampaign(
            name="Invoice lure to an HR foothold",
            board_ids=[linked.intrusion.id, linked.task.id, linked.rdp.id],
            confidence="likely",
            threat_actor_id=spider.id,
        ),
    )
    campaign_service.request_draft(db, lee, foothold)
    c2_ip = observable(db, ws1.id, "ip", "203.0.113.44")
    spray_ip = observable(db, ws1.id, "ip", "192.0.2.200")
    question_service.create(
        db,
        demo.people["ivy"],
        ws1,
        {
            "anchor_kind": "observable",
            "anchor_id": c2_ip.id,
            "text": "Does 203.0.113.44 show up in WEB-01's proxy logs?",
            "for_kind": "team",
        },
    )
    question_service.create(
        db,
        lee,
        ws1,
        {
            "anchor_kind": "campaign",
            "anchor_id": foothold.id,
            "text": "Which account moved from WKS-OPS-11 to WKS-HR-02, and how did they get h.ali's password?",
            "for_kind": "user",
            "for_user_id": demo.people["alice"].id,
        },
    )
    question_service.create(
        db,
        lee,
        ws1,
        {
            "anchor_kind": "investigation",
            "anchor_id": linked.kerberoasting.id,
            "text": "Did d.ortiz's VPN session reach WKS-FIN-03 before the ticket requests?",
            "for_kind": "team",
        },
    )
    asked = question_service.create(
        db,
        lee,
        ws1,
        {
            "anchor_kind": "observable",
            "anchor_id": spray_ip.id,
            "text": "Has 192.0.2.200 shown up at any other team?",
            "for_kind": "intel",
        },
    )
    question_service.answer(
        db,
        demo.people["ivy"],
        asked,
        status="answered",
        text=(
            "Yes. The same address sprayed another team's VPN on 21 September. We can't say which team; it is now on "
            "the VPN sprayer actor."
        ),
        evidence_ids=[],
    )


def _connections(db: Session, demo: Demo, linked: LinkedBoards) -> None:
    """The same C2 domain on #2, the C2 address mentioned on #6, the sprayed account on #4, and a
    link from #2 to #6."""
    alice, lee = demo.people["alice"], demo.people["lee"]
    task = Board(db, alice, linked.task)
    _, dns = task.excerpt(
        "2026-09-23T09:15:02Z WKS-HR-02 DNS query cdn-update-service.net type=A process=upd.exe", "WKS-HR-02 DNS log"
    )
    task.tag("domain", "cdn-update-service.net", [dns.id])  # the same C2 domain as #1
    Board(db, alice, linked.rdp).excerpt(
        "2026-09-23T08:40:12Z proxy src=10.4.3.41 dst=203.0.113.44 method=POST uri=/beacon bytes=512",
        "Proxy log for WKS-OPS-11",
    )  # mentioned, not yet tagged
    kerberoasting = Board(db, lee, linked.kerberoasting)
    _, vpn = kerberoasting.excerpt(
        "2026-09-22T10:31:44Z VPN-GW session start user=d.ortiz src=192.0.2.200 assigned=10.4.2.13", "VPN session log"
    )
    kerberoasting.tag("user", "d.ortiz", [vpn.id])  # the sprayed account that signed in
    boards.add_link(
        db,
        alice,
        linked.task,
        linked.rdp,
        relation="same_campaign",
        note="The RDP session to WKS-HR-02 came twenty minutes before the task.",
    )
    db.flush()
