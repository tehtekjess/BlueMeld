"""What every part of the demo seed shares: the exercise clock, the organization being built,
and a board being worked on."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Final, TypeVar

from sqlalchemy.orm import Session

from ...boards import service as boards
from ...boards.models import Card, Event, Evidence, Investigation
from ...core.models import Organization, User, Workspace
from ...core.principal import Principal
from ...observables import service as obs_service
from ...observables.models import Mark, Observable
from ...reports import pipeline
from ...reports.models import Version
from ...serialize import iso
from ...ttp import service as ttp_service
from ...ttp.models import ThreatActor, TTPReport

T0: Final = datetime(2026, 9, 21, 13, 58, 40, tzinfo=timezone.utc)  # the phishing message arrives

RowT = TypeVar("RowT")


def at_minutes(minutes: float) -> str:
    """The exercise time `minutes` after T0, as the API writes times (whole seconds, "Z")."""
    return iso((T0 + timedelta(minutes=minutes)).replace(microsecond=0))


def found(row: RowT | None, what: str) -> RowT:
    """A row the seed made a moment ago; if it is missing, the seed itself is broken."""
    if row is None:
        raise LookupError(f"The demo seed could not find {what}.")
    return row


def observable(db: Session, ws_id: str, type_: str, value: str) -> Observable:
    """An observable the seed confirmed earlier in the workspace."""
    return found(obs_service.find(db, ws_id, type_, value), f"the observable {type_} {value}")


@dataclass(frozen=True)
class Demo:
    """The demo organization as the seed builds it: its workspaces by slug, and its users and
    their principals by the part of their email before the @ (`alice`, `lee`, ...)."""

    org: Organization
    ws: Mapping[str, Workspace]
    users: Mapping[str, User]
    people: Mapping[str, Principal]


@dataclass(frozen=True)
class Board:
    """An investigation being seeded, and the person working on it."""

    db: Session
    p: Principal
    inv: Investigation

    def excerpt(self, text: str, caption: str = "") -> tuple[Card, Evidence]:
        """Post `text` as a card and promote it to evidence."""
        card = boards.post_card(self.db, self.p, self.inv, text, kind="excerpt")
        ev = boards.promote_evidence(self.db, self.p, self.inv, card, caption=caption)
        return card, ev

    def tag(self, type_: str, value: str, evidence_ids: Iterable[str] = (), *, subtype: str | None = None) -> str:
        """Confirm an observable as observed, without overlap notices; returns its id."""
        return boards.confirm_observable(
            self.db,
            self.p,
            self.inv,
            type_=type_,
            value=value,
            subtype=subtype,
            mark=Mark.OBSERVED,
            evidence_ids=list(evidence_ids),
            deconflict=False,
        ).observable_id

    def event(self, data: Mapping[str, object]) -> Event:
        """Add a timeline event, as the API would from `data`."""
        return boards.create_event(self.db, self.p, self.inv, data)

    def ttp(
        self,
        attack_id: str,
        *,
        events: Iterable[Event] = (),
        cards: Iterable[Card] = (),
        actor: ThreatActor | None = None,
        confidence: str = "high",
        **extra: object,
    ) -> TTPReport:
        """Report events and cards as a TTP; `extra` fields are then set as an edit would."""
        tr = ttp_service.create(
            self.db,
            self.p,
            self.inv,
            {
                "attack_id": attack_id,
                "event_ids": [e.id for e in events],
                "card_ids": [c.id for c in cards],
                "threat_actor_id": actor.id if actor else None,
                "confidence": confidence,
            },
        )
        if extra:
            ttp_service.update(self.db, self.p, tr, extra)
        return tr


def to_management(db: Session, demo: Demo, tr: TTPReport, *, tlp: str = "AMBER") -> Version:
    """Take a TTP report through the pipeline to Management: Lee submits it, Ivy claims it, and
    Ian forwards it as a version."""
    pipeline.submit(db, demo.people["lee"], demo.org, tr)
    pipeline.claim(db, demo.people["ivy"], tr)
    tr.version_draft = {"tlp": tlp, "change_note": "Initial report."}
    return found(pipeline.forward(db, demo.people["ian"], demo.org, tr), "the version forwarding into Management makes")
