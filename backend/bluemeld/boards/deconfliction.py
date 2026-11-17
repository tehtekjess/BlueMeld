"""Deconfliction at creation: exact observable overlap, then trigram similarity on title + narrative.

Overlap found later (a shared system or observable while working) is `adjacency.py`.

On PostgreSQL the similarity comes from pg_trgm; elsewhere a Python port of pg_trgm's
algorithm gives the same scores (lowercase, split on non-alphanumerics, pad each word with two
leading and one trailing space, Jaccard over trigram sets). Letters and digits of every script
make words, as in a UTF-8 database; the port and pg_trgm differ only on rare marks (Hebrew points,
Indic vowel signs) and on characters newer than one side's Unicode tables.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterator, Sequence
from itertools import groupby
from typing import Final, Literal, TypedDict

from sqlalchemy import REAL, Select, cast, func, select
from sqlalchemy.orm import Session

from ..db import is_postgres
from ..observables.models import InvestigationObservable, Observable
from .models import LIVE_STATUSES, Investigation

THRESHOLD: Final = 0.35
MATCH_LIMIT: Final = 5
# PostgreSQL returns this many by text alone, before they are ranked with the observable matches.
POSTGRES_CANDIDATES: Final = MATCH_LIMIT * 2
TRIGRAM_CHARS: Final = 3
SCORE_DIGITS: Final = 3


class Match(TypedDict):
    """A board a new one may duplicate, and why."""

    investigation: Investigation
    shared_observables: list[str]
    similarity: float
    reason: Literal["observables", "observables+text", "text"]


# PostgreSQL lowercases one character at a time: İ becomes i, and Σ becomes σ even at the end
# of a word, where str.lower() would write i plus a combining dot, and ς.
_ONE_CHARACTER_LOWER: Final = str.maketrans({"İ": "i", "Σ": "σ"})
# Runs of characters that are not letters or digits (str.isalnum), and underscores.
_SEPARATORS: Final = re.compile(r"[\W_]+")
# A Unicode category that str.isalnum counts but pg_trgm does not: superscripts and fractions (², ½).
_OTHER_NUMBER: Final = "No"


def _is_word_char(c: str) -> bool:
    return unicodedata.category(c) != _OTHER_NUMBER


def _words(s: str) -> Iterator[str]:
    """The lowercase words pg_trgm reads in `s`: runs of letters and digits of any script."""
    for run in _SEPARATORS.split(s.translate(_ONE_CHARACTER_LOWER).lower()):
        if run.isascii():
            if run:
                yield run
            continue
        yield from ("".join(chars) for is_word, chars in groupby(run, key=_is_word_char) if is_word)


def trigrams(s: str) -> set[str]:
    """pg_trgm's trigrams of `s`: each lowercase word padded with two spaces before, one after."""
    out: set[str] = set()
    for word in _words(s):
        w = f"  {word} "
        for i in range(len(w) - TRIGRAM_CHARS + 1):
            out.add(w[i : i + TRIGRAM_CHARS])
    return out


def similarity(a: str, b: str) -> float:
    """pg_trgm's similarity: shared trigrams over all trigrams, from 0 to 1."""
    ta, tb = trigrams(a), trigrams(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def find_matches(
    db: Session,
    workspace_id: str,
    *,
    title: str,
    narrative: str = "",
    observables: Sequence[tuple[str, str]] = (),
) -> list[Match]:
    """Live boards in the workspace that a new board may duplicate, best first (at most
    `MATCH_LIMIT`): those confirming one of its (type, value) observables, then those whose title
    or narrative is similar enough (`THRESHOLD`)."""
    base = select(Investigation).where(
        Investigation.workspace_id == workspace_id, Investigation.status.in_(LIVE_STATUSES)
    )
    results = _observable_matches(db, workspace_id, base, observables)
    for inv, score in _text_matches(db, base, title, narrative):
        match = results.get(inv.id)
        if match:
            match["similarity"] = round(score, SCORE_DIGITS)
            match["reason"] = "observables+text"
        else:
            results[inv.id] = {
                "investigation": inv,
                "shared_observables": [],
                "similarity": round(score, SCORE_DIGITS),
                "reason": "text",
            }
    # Ties go to the newest board, so the five returned never depend on the order rows arrive in.
    ranked = sorted(
        results.values(),
        key=lambda r: (len(r["shared_observables"]), r["similarity"], r["investigation"].number),
        reverse=True,
    )
    return ranked[:MATCH_LIMIT]


def _observable_matches(
    db: Session, workspace_id: str, base: Select[tuple[Investigation]], observables: Sequence[tuple[str, str]]
) -> dict[str, Match]:
    """Boards that confirmed one of the observables (common ones left out), with the values they share."""
    ids = _observable_ids(db, workspace_id, observables)
    if not ids:
        return {}
    rows = db.execute(
        select(InvestigationObservable.investigation_id, Observable.value)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(InvestigationObservable.observable_id.in_(ids))
    ).all()
    shared: dict[str, list[str]] = {}
    for inv_id, value in rows:
        shared.setdefault(inv_id, []).append(value)
    return {
        inv.id: {
            "investigation": inv,
            "shared_observables": sorted(set(shared[inv.id])),
            "similarity": 0.0,
            "reason": "observables",
        }
        for inv in db.scalars(base.where(Investigation.id.in_(list(shared)))).all()
    }


def _observable_ids(db: Session, workspace_id: str, observables: Sequence[tuple[str, str]]) -> list[str]:
    ids: list[str] = []
    for type_, value in observables:
        o = db.scalar(
            select(Observable).where(
                Observable.workspace_id == workspace_id,
                Observable.type == type_,
                Observable.value == value,
                Observable.common.is_(False),
            )
        )
        if o:
            ids.append(o.id)
    return ids


def _text_matches(
    db: Session, base: Select[tuple[Investigation]], title: str, narrative: str
) -> list[tuple[Investigation, float]]:
    """Boards whose text is similar enough, with the score: the better of title-to-title and
    full text, so a long narrative on either side does not dilute an obvious title match."""
    query_text = f"{title} {narrative}".strip()
    if not query_text:
        return []
    title_q = (title or "").strip()
    if is_postgres(db):
        return _postgres_text_matches(db, base, query_text, title_q)
    scored = []
    for inv in db.scalars(base).all():
        s = similarity(f"{inv.title} {inv.summary}", query_text)
        if title_q:
            s = max(s, similarity(inv.title, title_q))
        if s >= THRESHOLD:
            scored.append((inv, s))
    return scored


def _postgres_text_matches(
    db: Session, base: Select[tuple[Investigation]], query_text: str, title_q: str
) -> list[tuple[Investigation, float]]:
    assert base.whereclause is not None  # nosec B101  # base always filters on workspace and status
    doc = func.concat(Investigation.title, " ", Investigation.summary)
    full = func.similarity(doc, query_text)
    sim = (func.greatest(full, func.similarity(Investigation.title, title_q)) if title_q else full).label("sim")
    rows = db.execute(
        select(Investigation, sim)
        .where(base.whereclause)
        # pg_trgm scores in single precision, where 0.35 is just under the double 0.35: compare
        # like with like, so a board at exactly the threshold matches here too.
        .where(sim >= cast(THRESHOLD, REAL))
        .order_by(sim.desc(), Investigation.number.desc())
        .limit(POSTGRES_CANDIDATES)
    ).all()
    return [(inv, float(s)) for inv, s in rows]
