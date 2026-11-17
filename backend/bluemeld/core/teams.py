"""Team codes: the short, unique prefix on every TTP report key (CYAN-T3), so Management can tell
at a glance which team filed a report. An admin types the code; it is fixed once the team has
filed a report, because keys already on versions and briefs must keep meaning the same team."""

from __future__ import annotations

import re
from typing import Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..ttp.models import TTPReport
from .models import Workspace

MIN_CODE_LENGTH: Final = 2
MAX_CODE_LENGTH: Final = 10
CODE_RE = re.compile(rf"^[A-Z][A-Z0-9]{{{MIN_CODE_LENGTH - 1},{MAX_CODE_LENGTH - 1}}}$")
CODE_RULE = f"{MIN_CODE_LENGTH} to {MAX_CODE_LENGTH} letters and digits, starting with a letter"
# The code a team gets when its name has too few letters and digits to make one.
FALLBACK_CODE: Final = "TEAM"


def normalize_code(value: str | None) -> str:
    """A typed code as stored: trimmed and upper-cased."""
    return (value or "").strip().upper()


def check_code(
    db: Session, org_id: str, value: str | None, *, ws_id: str | None = None, taken: set[str] | None = None
) -> str:
    """The normalized code, or 422 (format) / 409 (another team has it).

    Args:
        db: The request's session.
        org_id: The organization the code must be unique in.
        value: The code as typed.
        ws_id: The team being renamed, whose own code doesn't count as taken.
        taken: Codes claimed earlier in the same request (a CSV import), not yet in the database.
    """
    code = normalize_code(value)
    if not CODE_RE.match(code):
        raise HTTPException(422, f"A team code is {CODE_RULE}, for example BLUE1 or CYAN")
    q = select(Workspace).where(Workspace.org_id == org_id, Workspace.code == code)
    if ws_id:
        q = q.where(Workspace.id != ws_id)
    other = db.scalar(q)
    if other or (taken and code in taken):
        raise HTTPException(409, f"{other.name if other else 'Another team'} already uses the code {code}")
    return code


def suggest_code(db: Session, org_id: str, text: str, taken: set[str] | None = None) -> str:
    """A free code derived from a name or slug ("blue-1" -> BLUE1), for callers that give none
    (seeding, the CLI, CSV rows without a code)."""
    base = re.sub(r"^[0-9]+", "", re.sub(r"[^A-Z0-9]", "", (text or "").upper()))
    base = base[:MAX_CODE_LENGTH] if len(base) >= MIN_CODE_LENGTH else FALLBACK_CODE
    used = set(db.scalars(select(Workspace.code).where(Workspace.org_id == org_id)).all()) | (taken or set())
    code, n = base, 2
    while code in used:
        suffix = str(n)
        code, n = base[: MAX_CODE_LENGTH - len(suffix)] + suffix, n + 1
    return code


def report_count(db: Session, ws_id: str) -> int:
    """How many TTP reports the team has filed (a code is fixed once there is one)."""
    return db.scalar(select(func.count()).select_from(TTPReport).where(TTPReport.workspace_id == ws_id)) or 0


def team_colors(db: Session, org_id: str) -> dict[str, int]:
    """A stable colour slot per team (creation order), the same for every viewer."""
    ids = db.scalars(
        select(Workspace.id).where(Workspace.org_id == org_id).order_by(Workspace.created_at, Workspace.id)
    ).all()
    return {wid: i for i, wid in enumerate(ids)}


class TeamOut(TypedDict):
    """A team as Management's views label it: name, code and colour slot."""

    id: str
    name: str
    code: str
    color: int


def ser_team(ws: Workspace, color: int) -> TeamOut:
    """A team's response shape, with its colour slot from `team_colors`."""
    return {"id": ws.id, "name": ws.name, "code": ws.code, "color": color}
