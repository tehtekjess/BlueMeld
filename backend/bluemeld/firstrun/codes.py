"""The first-run setup's one-time code (SPEC 7, "First-run setup").

A code is 12 characters drawn with `secrets` from an alphabet without look-alikes (no 0, 1, I, L or
O: 31 characters, about 59 bits), shown and typed as three groups of four. Only its SHA-256 is kept,
and there is at most one: making a code deletes the others, so the one before it stops working. A
code works for `SETUP_CODE_LIFETIME` after it was made, and only while the server has no
organization; making an organization, by any way, ends the setup and deletes it (`end_setup`).

What a person types is compared without regard to case, spaces or hyphens, in constant time.
"""

from __future__ import annotations

import re
import secrets
from enum import StrEnum
from typing import Final

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..core.models import Organization
from ..core.security import constant_eq, token_hash
from ..db import utcnow
from .models import SETUP_CODE_LIFETIME, SetupCode

# Digits and capitals without the ones read as each other: 0 and O, 1, I and L.
CODE_ALPHABET: Final = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CODE_GROUP_CHARS: Final = 4
CODE_GROUPS: Final = 3
CODE_CHARS: Final = CODE_GROUP_CHARS * CODE_GROUPS
CODE_SEPARATOR: Final = "-"
# What may come between the characters as typed, which the comparison ignores.
TYPED_SEPARATORS: Final = re.compile(r"[\s-]+")
SECONDS_PER_HOUR: Final = 3600
LIFETIME_HOURS: Final = int(SETUP_CODE_LIFETIME.total_seconds()) // SECONDS_PER_HOUR
# The command that prints a new code when the log has rolled over.
NEW_CODE_COMMAND: Final = "bluemeld setup-code"


class CodeCheck(StrEnum):
    """What a typed code turned out to be."""

    RIGHT = "right"
    WRONG = "wrong"
    EXPIRED = "expired"


def new_code() -> str:
    """A fresh code as people read it: three groups of four, joined by hyphens."""
    chars = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_CHARS))
    groups = [chars[i : i + CODE_GROUP_CHARS] for i in range(0, CODE_CHARS, CODE_GROUP_CHARS)]
    return CODE_SEPARATOR.join(groups)


def normalized(typed: str) -> str:
    """A code as it is compared: upper case, without the spaces or hyphens typed between its characters."""
    return TYPED_SEPARATORS.sub("", typed).upper()


def code_hash(code: str) -> str:
    """The SHA-256 a code is kept as, of its normalized form."""
    return token_hash(normalized(code))


def setup_open(db: Session) -> bool:
    """Whether the first-run setup is open: the server has no organization yet."""
    return db.scalar(select(Organization.id).limit(1)) is None


def issue_code(db: Session) -> str:
    """Make a new code, which replaces any other (it stops working); the caller commits.

    Returns:
        The code as people read it (`new_code`); only its hash is stored.
    """
    db.execute(delete(SetupCode))
    code = new_code()
    db.add(SetupCode(code_hash=code_hash(code)))
    db.flush()
    return code


def live_code(db: Session) -> SetupCode | None:
    """The code a typed one is checked against: the newest, expired or not; None when there is none."""
    return db.scalar(select(SetupCode).order_by(SetupCode.created_at.desc(), SetupCode.id.desc()).limit(1))


def check_code(db: Session, typed: str) -> CodeCheck:
    """Whether `typed` is the live code, and whether it has expired. Only a typed code that matches
    is told it expired; every other is wrong, whether or not there is a code."""
    live = live_code(db)
    if live is None or not constant_eq(code_hash(typed), live.code_hash):
        return CodeCheck.WRONG
    if utcnow() - live.created_at >= SETUP_CODE_LIFETIME:
        return CodeCheck.EXPIRED
    return CodeCheck.RIGHT


def end_setup(db: Session) -> None:
    """An organization now exists, so no code will be accepted again: delete them (the caller
    commits). Every way of making an organization calls this, the setup itself included."""
    db.execute(delete(SetupCode))


def setup_address() -> str:
    """Where the setup is: the sign-in page at the server's address (`BLUEMELD_BASE_URL`)."""
    return get_settings().base_url.rstrip("/") + "/"


def setup_message(code: str) -> str:
    """What the log and `bluemeld setup-code` tell the operator about a new code."""
    return (
        f"Setup code: {code}. Open {setup_address()} to set BlueMeld up; the code works once, "
        f"for {LIFETIME_HOURS} hours, and {NEW_CODE_COMMAND} prints a new one."
    )
