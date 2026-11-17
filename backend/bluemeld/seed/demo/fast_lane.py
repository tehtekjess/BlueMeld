"""The fast lane while investigation #1 is open: block the C2 address and isolate the workstation,
each raised, endorsed, approved and executed, so the board carries two containment events."""

from __future__ import annotations

from datetime import timedelta
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...actions import decisions, execution
from ...actions import service as actions
from ...boards.models import Event, EventKind
from .common import T0, Demo
from .intrusion import Intrusion

CONTAINED_AFTER_MINUTES: Final = 150  # the first containment event, after T0
CONTAINMENT_GAP_MINUTES: Final = 3  # between the two containment events


def seed_fast_lane(db: Session, demo: Demo, story: Intrusion) -> None:
    """Both requests, through to execution, then their containment events placed on the
    exercise timeline."""
    people = demo.people
    proxy, sysmon = story.evidence["proxy"], story.evidence["sys"]
    ar = actions.raise_request(
        db,
        people["alice"],
        story.board,
        {
            "action_key": "block_ip_firewall",
            "target": "203.0.113.44",
            "scope": "Perimeter firewall, all egress",
            "justification": "Active C2 beaconing from WKS-FIN-07 (proxy log).",
            "evidence_ids": [proxy.id],
            "urgency": "urgent",
        },
    )
    decisions.endorse(db, people["ivy"], ar, "Proxy evidence is clear; beaconing is ongoing.")
    decisions.approve(db, people["mara"], ar, decisions.Approval(note="Approved; block immediately."))
    execution.mark_executed(
        db, people["gus"], ar, "Rule 4471 added on pfSense at the perimeter; confirmed no further hits."
    )
    ar2 = actions.raise_request(
        db,
        people["alice"],
        story.board,
        {
            "action_key": "isolate_host_edr",
            "target": "WKS-FIN-07",
            "scope": "Network-contain; keep the sensor connected",
            "justification": "Host is running the loader.",
            "evidence_ids": [sysmon.id],
            "urgency": "urgent",
        },
    )
    decisions.endorse(db, people["ivy"], ar2)
    narrower = "Network-contain only; do not reimage until memory is captured"
    decisions.approve(db, people["mara"], ar2, decisions.Approval(approved_scope=narrower))
    execution.mark_executed(db, people["gus"], ar2, "Contained in Falcon; memory capture queued.")
    containment = db.scalars(
        select(Event).where(Event.investigation_id == story.board.id, Event.kind == EventKind.CONTAINMENT)
    ).all()
    for i, ev in enumerate(containment):
        ev.occurred_at = T0 + timedelta(minutes=CONTAINED_AFTER_MINUTES + CONTAINMENT_GAP_MINUTES * i)
        ev.evidence_ids = [proxy.id] if i == 0 else [sysmon.id]
        ev.description_management = (
            "The workstation was cut off from the network and the attacker's server was blocked."
        )
    db.flush()
