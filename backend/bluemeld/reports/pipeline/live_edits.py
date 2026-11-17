"""What the Intel lead's save of a version draft changed on the team's own board (the report's
text for Management, events' descriptions for Management, which evidence Management sees), and
the one system card per save that tells the team (SPEC 2.6)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from sqlalchemy.orm import Session

from ...boards.models import Event, Evidence
from ...core.models import Organization
from ...core.principal import Principal
from ...ttp.assemble import key_for
from ...ttp.models import TTPReport
from .flow import origin_record

# The card's meta type, so the stream can tell these cards apart.
VERSION_CHECK_CARD: Final = "version_check"
# How an evidence item without a caption or file name is named on the card.
UNNAMED_EVIDENCE: Final = "pasted text"


@dataclass(frozen=True)
class LiveEdits:
    """The team's live data one save changed: each part only when its value really changed."""

    management_text: bool = False
    events: Sequence[Event] = ()  # events whose description for Management changed
    evidence: Sequence[Evidence] = ()  # evidence whose management-visible mark changed

    def __bool__(self) -> bool:
        return bool(self.management_text or self.events or self.evidence)


def _event_name(ev: Event) -> str:
    when = f"at {ev.occurred_at:%Y-%m-%d %H:%M} UTC" if ev.occurred_at else "(time unknown)"
    return f"the {ev.kind} event {when}"


def _evidence_line(evd: Evidence, management: str) -> str:
    name = evd.caption or evd.filename or UNNAMED_EVIDENCE
    shown = f"released to {management}" if evd.management_visible else f"withheld from {management}"
    return f'evidence "{name}": {shown}'


def edit_lines(edits: LiveEdits, labels: Mapping[str, str]) -> list[str]:
    """One line per field or item the save changed, in the version check's order."""
    management = labels["management"]
    lines = [f"the text for {management}"] if edits.management_text else []
    lines += [f"the description for {management} of {_event_name(ev)}" for ev in edits.events]
    lines += [_evidence_line(evd, management) for evd in edits.evidence]
    return lines


def tell_team_of_edits(db: Session, p: Principal, t: TTPReport, edits: LiveEdits) -> None:
    """Post one system card on the report's origin board saying what the save changed there, who
    changed it and for which report; nothing when the save changed none of the team's data."""
    if not edits:
        return
    labels = db.get_one(Organization, t.org_id).labels()
    who = f"{p.name} ({labels['intel_cell']} lead)"
    notice = f"{who} changed what {labels['management']} sees of {key_for(db, t)}, in the version check:"
    lines = "\n".join(f"- {line}" for line in edit_lines(edits, labels))
    origin_record(db, p, t, body=f"{notice}\n\n{lines}", meta={"type": VERSION_CHECK_CARD})
