"""What a campaign's theory is drafted from: the campaign's part of today's chart (its boards, the
observables they share, and the links people set), written out as an outline when no model is
allowed, or as the assistant's prompt."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final

from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..agents.wrapping import untrusted
from ..core.models import Workspace
from .connections import MIN_SHARED_BOARDS
from .models import Campaign
from .service import build_chart
from .shapes import Chart, ChartBoard, ChartEdge, ChartLink, ChartObservable

MAX_SHARED_NAMED: Final = 6
MAX_TECHNIQUES_NAMED: Final = 10
MAX_PROMPT_CHARS: Final = 24_000


class Facts(TypedDict):
    """The part of today's chart a campaign's theory is drafted from."""

    boards: list[ChartBoard]
    observables: dict[str, ChartObservable]
    edges: list[ChartEdge]
    links: list[ChartLink]


def facts(db: Session, c: Campaign) -> Facts:
    """The campaign's group on today's chart; its last known boards when it has no group."""
    ws = db.get(Workspace, c.workspace_id)
    assert ws is not None  # nosec B101  # a campaign is deleted with its workspace
    chart = build_chart(db, ws)
    group = next((g for g in chart["groups"] if g["campaign_id"] == c.id), None)
    board_ids = group["board_ids"] if group else list(c.board_ids or [])
    obs_ids = set(group["observable_ids"]) if group else set()
    return _within(chart, board_ids, obs_ids)


def _within(chart: Chart, board_ids: Sequence[str], obs_ids: set[str]) -> Facts:
    observables = {o["id"]: o for o in chart["observables"] if o["id"] in obs_ids}
    return {
        "boards": [b for b in chart["boards"] if b["id"] in board_ids],
        "observables": observables,
        "edges": [e for e in chart["edges"] if _edge_within(e, board_ids, observables)],
        "links": [lk for lk in chart["links"] if lk["from"] in board_ids and lk["to"] in board_ids],
    }


def _edge_within(e: ChartEdge, board_ids: Sequence[str], observables: Mapping[str, ChartObservable]) -> bool:
    return e["board"] in board_ids and e["observable"] in observables


def _numbers(f: Facts) -> dict[str, int]:
    return {b["id"]: b["number"] for b in f["boards"]}


def _by_number(boards: Sequence[ChartBoard]) -> list[ChartBoard]:
    return sorted(boards, key=lambda b: b["number"])


# ---- the outline ------------------------------------------------------------------------------


def outline(db: Session, c: Campaign) -> str:
    """A plain summary of what the chart shows, used when no model is allowed."""
    f = facts(db, c)
    if not f["boards"]:
        return ""
    by_num = _numbers(f)
    parts = [_connection_line(f, by_num)]
    parts += [_board_line(b) for b in _by_number(f["boards"])]
    techs = _techniques(f["boards"])
    if techs:
        named = ", ".join(f"{a} {n}".strip() for a, n in techs[:MAX_TECHNIQUES_NAMED])
        parts.append(f"TTP reports so far: {named}.")
    parts += [
        f"{lk['by'] or 'A team member'} linked #{by_num[lk['from']]} and #{by_num[lk['to']]}: {lk['note']}"
        for lk in f["links"]
        if lk["note"]
    ]
    return "\n".join(parts)


def _boards_seeing(f: Facts, by_num: Mapping[str, int], oid: str) -> list[int]:
    """The numbers of the boards that saw the observable, in order."""
    return sorted({by_num[e["board"]] for e in f["edges"] if e["observable"] == oid})


def _connection_line(f: Facts, by_num: Mapping[str, int]) -> str:
    shared = []
    for oid, o in f["observables"].items():
        on = _boards_seeing(f, by_num, oid)
        if len(on) >= MIN_SHARED_BOARDS:
            shared.append(f"{o['value']} (" + ", ".join(f"#{n}" for n in on) + ")")
    how = f" through {', '.join(shared[:MAX_SHARED_NAMED])}." if shared else " by links the team set."
    return f"{len(f['boards'])} boards are connected" + how


def _board_line(b: ChartBoard) -> str:
    line = f"#{b['number']} {b['title']}"
    if b["theory"]:
        confidence = f" ({b['confidence']} confidence)" if b["confidence"] else ""
        line += f": {b['theory'].rstrip('.')}" + confidence
    return line + "."


def _techniques(boards: Sequence[ChartBoard]) -> list[tuple[str, str]]:
    """Each technique the boards' TTP reports name, once, in board order: (id, name)."""
    techs: list[tuple[str, str]] = []
    for b in boards:
        for t in b["ttps"]:
            if t["attack_id"] and t["attack_id"] not in [x[0] for x in techs]:
                techs.append((t["attack_id"], t["technique"] or ""))
    return techs


# ---- the assistant's prompt -------------------------------------------------------------------


def draft_prompt(db: Session, c: Campaign) -> str:
    """What the assistant drafts the theory from: the campaign's boards, the observables they
    share and how each board saw them, and the links people set, as untrusted data."""
    f = facts(db, c)
    by_num = _numbers(f)
    lines = [f"Campaign name: {c.name}", "Boards:"]
    for b in _by_number(f["boards"]):
        lines += _prompt_board(b)
    lines.append("Shared observables and how each board saw them:")
    lines += [_prompt_observable(f, by_num, oid, o) for oid, o in f["observables"].items()]
    lines += [_prompt_link(lk, by_num) for lk in f["links"]]
    return untrusted("\n".join(lines)[:MAX_PROMPT_CHARS])


def _prompt_board(b: ChartBoard) -> list[str]:
    """The board's line, then one line per TTP report."""
    lines = [
        f"- #{b['number']} {b['title']} | status {b['status']} | opened {b['opened_at']} | "
        f"theory ({b['confidence'] or 'no'} confidence): {b['theory'] or 'none written'}"
    ]
    lines += [
        f"  - TTP report {t['key']}: {t['attack_id'] or '?'} {t['technique'] or ''} "
        f"({t['tactic'] or 'no tactic'}, {t['status']})"
        for t in b["ttps"]
    ]
    return lines


def _prompt_observable(f: Facts, by_num: Mapping[str, int], oid: str, o: ChartObservable) -> str:
    seen = [f"#{by_num[e['board']]} {e['role']}" for e in f["edges"] if e["observable"] == oid]
    return f"- {o['type']} {o['value']} (IOC: {o['ioc']}): " + "; ".join(seen)


def _prompt_link(lk: ChartLink, by_num: Mapping[str, int]) -> str:
    return (
        f"- Link set by {lk['by'] or 'a team member'} between #{by_num[lk['from']]} and #{by_num[lk['to']]}: "
        f"{lk['note'] or lk['relation']}"
    )
