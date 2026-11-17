"""Investigation #1's six TTP reports under INVOICE SPIDER, at every pipeline stage: four accepted
by Management, one waiting for Management, and one in the Fusion cell's hands."""

from __future__ import annotations

from typing import Final

from sqlalchemy.orm import Session

from ...boards import service as boards
from ...boards.models import Evidence
from ...reports import pipeline
from ...ttp import links as ttp_links
from ...ttp.models import ThreatActor, TTPReport
from .common import Board, Demo, found, observable, to_management
from .intrusion import Intrusion

FUSION_CELL_NOTE: Final = (
    "Fusion cell: good work. Two checks: (1) have you confirmed no other finance workstation contacted "
    "203.0.113.44? (2) the JA3 of the beacon helps other teams."
)


def seed_reports(db: Session, demo: Demo, story: Intrusion, spider: ThreatActor) -> None:
    """Alice's reports from the story, and where each one is in the pipeline."""
    board = Board(db, demo.people["alice"], story.board)
    accepted = _accepted_reports(board, story, spider)
    archive = _archive_report(demo, board, story, spider)
    exfil = board.ttp(
        "T1048",
        events=[story.events["exfil"]],
        cards=[story.cards["exf"]],
        actor=spider,
        management_text="About 400 MB of finance files left the company for an outside server.",
        template_values={"bytes": 431967232, "protocol": "TLS over 443/tcp"},
    )
    for key in ("proxy", "exf", "mail"):
        # the Intel lead's version prep
        found(db.get(Evidence, story.evidence[key].id), "an evidence item").management_visible = True
    for tr in accepted:
        ver = to_management(db, demo, tr)
        pipeline.management_accept(db, demo.people["mara"], demo.org, ver)
    to_management(db, demo, archive)  # waiting for Management
    pipeline.submit(db, demo.people["lee"], demo.org, exfil)
    pipeline.claim(db, demo.people["ivy"], exfil)  # in the Fusion cell's hands
    boards.post_card(db, demo.people["ivy"], story.board, FUSION_CELL_NOTE, kind="intel", role="intel")


def _accepted_reports(board: Board, story: Intrusion, spider: ThreatActor) -> list[TTPReport]:
    """The four reports Management will accept: phishing, PowerShell, web C2, and SMB."""
    events, cards = story.events, story.cards
    return [
        board.ttp(
            "T1566.001",
            events=[events["mail"]],
            cards=[cards["mail"]],
            actor=spider,
            management_text="A finance employee received an invoice-themed email with a macro-enabled attachment.",
            behavior=(
                "Invoice-themed email from billing@invoices-portal.example relayed through 198.51.100.7 delivered "
                "Invoice_4471.docm to j.moreno."
            ),
        ),
        board.ttp(
            "T1059.001",
            events=[events["exec"]],
            cards=[cards["sys"]],
            actor=spider,
            management_text="Opening the attachment ran hidden PowerShell on the finance workstation.",
        ),
        board.ttp(
            "T1071.001",
            events=[events["stage2"], events["beacon"]],
            cards=[cards["proxy"]],
            actor=spider,
            management_text=(
                "The workstation downloaded a second stage and checked in with the attacker's server every minute."
            ),
            template_values={"beacon_interval": 60},
        ),
        board.ttp(
            "T1021.002",
            events=[events["smb"]],
            cards=[cards["smb"]],
            actor=spider,
            management_text="With the employee's account the attacker reached the finance file server.",
            template_values={"share": "ADMIN$"},
        ),
    ]


def _archive_report(demo: Demo, board: Board, story: Intrusion, spider: ThreatActor) -> TTPReport:
    """The archiving report, with the archive file in its template's archive field."""
    archive = board.ttp(
        "T1560.001",
        events=[story.events["zip"]],
        cards=[story.cards["zip"]],
        actor=spider,
        management_text="The attacker packed the finance share into a password-protected archive.",
        template_values={"password_protected": "Yes"},  # nosec B105  # a demo template answer, not a password
    )
    archive_file = observable(board.db, demo.ws["blue-1"].id, "file", "f.7z")
    ttp_links.add_observable(board.db, board.p, archive, {"observable_id": archive_file.id, "field_key": "archive"})
    return archive
