"""Technique hints: rules over a board's selected events and cards (or the whole board) that
suggest which ATT&CK technique the team is looking at. There are none in training mode, where the
team names techniques itself."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Card, CardKind, Event, Investigation, Technique
from ..boards.service import card_text
from ..core.models import CoachMode
from . import templates

# How much of the selection's text the rules read.
HINT_TEXT_MAX_CHARS: Final = 200_000
# The card kinds whose text the rules read when nothing is selected.
TEXT_CARD_KINDS: Final = (CardKind.EXCERPT, CardKind.NOTE, CardKind.FILE, CardKind.QUERY)

# (technique, why it is suggested, the pattern that suggests it)
HINT_RULES: Final[list[tuple[str, str, re.Pattern[str]]]] = [
    ("T1566.002", "An email with a link", re.compile(r"(?is)(subject|from:).*(https?|hxxps?)://")),
    ("T1566.001", "An email with an attachment", re.compile(r"(?i)(attachment=|\.docm\b|\.xlsm\b|attached)")),
    ("T1059.001", "PowerShell ran", re.compile(r"(?i)powershell(\.exe)?\b.*(-enc|-e |iex|downloadstring|-nop)")),
    ("T1059.003", "cmd.exe ran commands", re.compile(r"(?i)\bcmd(\.exe)?\s+/c\b")),
    ("T1071.001", "Periodic web traffic to one host", re.compile(r"(?i)(beacon|interval=\d+s|every\s+\d+\s*s)")),
    ("T1105", "A tool was downloaded", re.compile(r"(?i)(stage2|\.bin\b|download|certutil.*-urlcache|bitsadmin)")),
    (
        "T1021.002",
        "SMB to an admin share",
        re.compile(r"(?i)(admin\$|c\$|ipc\$|smb).*(4624|logon)|(4624|logon).*(admin\$|smb)"),
    ),
    ("T1021.001", "RDP logon", re.compile(r"(?i)(logon_type=10|rdp|remote desktop)")),
    ("T1087.002", "Domain account discovery", re.compile(r"(?i)net (group|user) .*?/domain")),
    ("T1018", "Remote system discovery", re.compile(r"(?i)(nltest|net view|adfind|ping -n)")),
    ("T1053.005", "A scheduled task was created", re.compile(r"(?i)(schtasks|4698|scheduled task)")),
    ("T1543.003", "A service was installed", re.compile(r"(?i)(7045|sc create|service install)")),
    ("T1547.001", "A Run key was set", re.compile(r"(?i)currentversion\\run")),
    ("T1560.001", "Data was archived with a utility", re.compile(r"(?i)(7z(\.exe)?\s+a\b|rar a|winrar|zip -r)")),
    ("T1048", "Large transfer out", re.compile(r"(?i)bytes_out=\d{7,}")),
    ("T1558.003", "Kerberoasting pattern", re.compile(r"(?i)4769.*(0x17|rc4)")),
    (
        "T1110.003",
        "Many accounts, few attempts",
        re.compile(r"(?i)(auth failure|failed password|4625).*(auth failure|failed password|4625)"),
    ),
    ("T1003.001", "LSASS access", re.compile(r"(?i)(lsass|procdump.*-ma|mimikatz|sekurlsa)")),
    ("T1486", "Files encrypted", re.compile(r"(?i)(ransom|\.locked\b|encrypted files|readme.*decrypt)")),
]


def technique_hints(
    db: Session,
    inv: Investigation,
    mode: str,
    *,
    event_ids: Sequence[str] | None = None,
    card_ids: Sequence[str] | None = None,
) -> list[dict[str, Any]]:
    """Template-seeded rules over what is selected (or the whole board). None in training mode:
    there the team names techniques itself.

    Returns:
        One hint per rule that matches, in rule order: the technique, why, its tactics (a
        multi-tactic technique picked from a hint still needs its tactic), and whether the
        organization has a template for it.
    """
    if mode == CoachMode.TRAINING:
        return []
    blob = "\n".join(_event_texts(db, inv, event_ids) + _card_texts(db, inv, card_ids))[:HINT_TEXT_MAX_CHARS]
    out: list[dict[str, Any]] = []
    for aid, why, rx in HINT_RULES:
        tech = db.get(Technique, aid) if rx.search(blob) else None
        if tech:
            out.append(
                {
                    "attack_id": aid,
                    "name": tech.name,
                    "why": why,
                    "tactics": list(tech.tactics or []),
                    "has_template": bool(templates.resolve(db, inv.org_id, aid)),
                }
            )
    return out


def _event_texts(db: Session, inv: Investigation, event_ids: Sequence[str] | None) -> list[str]:
    stmt = (
        select(Event).where(Event.id.in_(event_ids))
        if event_ids
        else select(Event).where(Event.investigation_id == inv.id)
    )
    return [e.description_analyst or "" for e in db.scalars(stmt).all()]


def _card_texts(db: Session, inv: Investigation, card_ids: Sequence[str] | None) -> list[str]:
    stmt = (
        select(Card).where(Card.id.in_(card_ids))
        if card_ids
        else select(Card).where(
            Card.investigation_id == inv.id, Card.deleted_at.is_(None), Card.kind.in_(TEXT_CARD_KINDS)
        )
    )
    return [card_text(db, c) for c in db.scalars(stmt).all()]
