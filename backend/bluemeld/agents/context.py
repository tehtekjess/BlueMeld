"""Agent context assembly: one audited function per agent with a fixed scope.

`coach_context` reads exactly one workspace's board, environment, question bank, data-source
catalog, and the technique/tactic catalog. It never reads other workspaces, unreleased
bulletins, Intel cards, stage decisions, versions, or anything from other services.
`tests/test_agents.py` asserts that scope.

The board's checks (searches that found nothing, or couldn't be run) get a block of their own,
however long the thread, so the coach doesn't send the team to run one again.

Everything people or tools wrote reaches the model wrapped in <untrusted> (every card, the hypotheses,
the environment, the board's title and observables, related boards' titles, the TTP draft under review,
and for a rewrite the board's hosts and accounts), and the investigator's question in <question>: the
system prompt says only it gives instructions. The Intel cell's libraries (question bank, data-source
catalog) and ATT&CK are the organization's own, so they are not wrapped.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from sqlalchemy import Row, select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..boards.checks import outcome_words, span_words
from ..boards.models import (
    AuthorRole,
    Card,
    CardKind,
    Evidence,
    Hypothesis,
    Investigation,
    Tactic,
    Technique,
)
from ..core.models import CoachMode
from ..environment.models import Band, EnvBaseline, EnvSubnet, System
from ..environment.systems import identifiers
from ..observables.constants import BuiltinType
from ..observables.models import InvestigationObservable, Observable
from ..ttp.assemble import ttp_dict
from ..ttp.models import TTPReport, TTPStatus
from .context_timeline import summary_block, timeline
from .models import CoachTrigger, DataSource, QuestionBankItem
from .prompts import RUBRIC
from .wrapping import untrusted

MAX_THREAD_CHARS: Final = 40_000
EXCLUDED_CARD_TYPES: Final = frozenset({"returned", "status"})
# Card authors whose cards are out of the coach's scope: Intel notes and review traffic.
OUT_OF_SCOPE_AUTHORS: Final = frozenset({AuthorRole.INTEL, AuthorRole.MANAGEMENT, AuthorRole.INTEGRATION})
AUTHOR_LABELS: Final[dict[str, str]] = {AuthorRole.COACH: "COACH", AuthorRole.GOLD: "GOLD", AuthorRole.SYSTEM: "BOARD"}
# Cards that carry pasted evidence, which may run longer than a note.
PASTED_KINDS: Final = frozenset({CardKind.EXCERPT, CardKind.FILE, CardKind.IMAGE})
MAX_PASTED_CHARS: Final = 8000
MAX_NOTE_CHARS: Final = 4000
MAX_TACTIC_DESCRIPTION_CHARS: Final = 300
MAX_CATALOG_TECHNIQUES: Final = 400
MAX_ASSETS: Final = 200
MAX_BASELINES: Final = 100
# What each space means, after a subnet's line in the environment block.
SUBNET_SPACES: Final[Mapping[str, str]] = {
    Band.BLUE: "the customer's own network",
    Band.GREY: "outside the customer's network",
    Band.RED: "the attacker's",
}
MAX_RELATED_BOARDS: Final = 20
MAX_EVENT_DESCRIPTION_CHARS: Final = 160
MAX_REWRITE_SOURCE_CHARS: Final = 8000
# The latest checks the checks block lists, the characters it takes at most (the oldest checks go
# first), and the longest of a check's own words in it (its text, query, platform, data source, reason).
MAX_CHECKS: Final = 50
MAX_CHECKS_CHARS: Final = 6_000
MAX_CHECK_FIELD_CHARS: Final = 300
ELLIPSIS: Final = "…"
# What the team wrote on a check besides its text.
CHECK_WORD_KEYS: Final = ("query", "data_source", "reason_text")
# Observable types that name a host or an account, which a rewrite must keep.
HOST_AND_ACCOUNT_TYPES: Final = frozenset({BuiltinType.HOST, BuiltinType.USER})


class CoachContext(TypedDict):
    """The coach's prompt, and everything the team wrote (for the training guard)."""

    prompt: str
    player_text: str


def coach_context(
    db: Session, inv: Investigation, trigger: str, mode: str, *, ttp: TTPReport | None = None
) -> CoachContext:
    """The coach's prompt for one board, and everything the team wrote on it.

    Args:
        db: The session; nothing is written.
        inv: The board the coach answers on.
        trigger: What asked the coach to run (`CoachTrigger`).
        mode: The coach mode; training sees the tactics, the others the technique catalog.
        ttp: The TTP report under review, for the `review` trigger.

    Returns:
        `prompt`, and `player_text`: what the team wrote, which the training guard uses to decide
        whether a technique name was theirs first.
    """
    cards = _cards(db, inv)
    thread_text, player = _thread(db, inv, cards)
    ents = _observables(db, inv)
    techs = db.scalars(
        select(TTPReport)
        .where(
            TTPReport.investigation_id == inv.id,
            TTPReport.status != TTPStatus.WITHDRAWN,
            TTPReport.attack_id.is_not(None),
        )
        .order_by(TTPReport.number)
    ).all()
    reported = [t.attack_id for t in techs if t.attack_id]  # every one: the query keeps tagged reports only
    hyps = db.scalars(
        select(Hypothesis).where(Hypothesis.investigation_id == inv.id).order_by(Hypothesis.created_at, Hypothesis.id)
    ).all()
    blocks = [
        f"TRIGGER: {trigger.upper()}",
        _question_bank_block(db, inv),
        _data_source_block(db, inv),
        _catalog_block(db, mode, has_tagged=bool(techs)),
    ]
    if trigger == CoachTrigger.REVIEW and ttp is not None:
        draft = untrusted(_ttp_text(ttp_dict(db, ttp, audience="team")))  # the report holds the team's words
        blocks.append("RUBRIC:\n" + RUBRIC + "\n\nTTP REPORT DRAFT:\n" + draft)
    events = timeline(db, inv)
    blocks += [
        _environment_block(db, inv.workspace_id),
        _investigation_block(db, inv, ents, reported),
        summary_block(inv),
        events.block,
        "HYPOTHESIS HISTORY (oldest first; if the latest changed recently, ask what changed the team's mind):\n"
        + (untrusted("\n".join(f"- {h.created_at:%Y-%m-%d %H:%M} {h.text}" for h in hyps)) if hyps else "(none)"),
        _checks_block(cards),
        "THREAD (oldest first; each card's text is wrapped in <untrusted>):\n" + (thread_text or "(empty)"),
    ]
    return {
        "prompt": "\n\n".join(blocks),
        "player_text": "\n".join(
            [*_board_texts(inv), *player, *events.descriptions, *(h.text for h in hyps), " ".join(reported)]
        ),
    }


def _board_texts(inv: Investigation) -> list[str]:
    """The board's own texts, which are the team's words too: its title, summary and assessments."""
    return [text or "" for text in (inv.title, inv.summary, inv.assessment, inv.management_summary)]


def _observables(db: Session, inv: Investigation) -> Sequence[Row[tuple[InvestigationObservable, Observable]]]:
    """The observables confirmed on the board, with their links."""
    return db.execute(
        select(InvestigationObservable, Observable)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(InvestigationObservable.investigation_id == inv.id)
        .order_by(InvestigationObservable.added_at, InvestigationObservable.id)
    ).all()


# ---- the thread ---------------------------------------------------------------------------


def _cards(db: Session, inv: Investigation) -> list[Card]:
    """The board's live cards in the coach's scope, oldest first."""
    cards = db.scalars(
        select(Card)
        .where(Card.investigation_id == inv.id, Card.deleted_at.is_(None))
        .order_by(Card.created_at, Card.id)
    ).all()
    return [c for c in cards if _in_scope(c)]


def _thread(db: Session, inv: Investigation, cards: Sequence[Card]) -> tuple[str, list[str]]:
    """The cards as prompt lines (the latest whole cards within `MAX_THREAD_CHARS`), and what the
    team wrote."""
    evidence = {e.id: e for e in db.scalars(select(Evidence).where(Evidence.investigation_id == inv.id)).all()}
    thread: list[str] = []
    player: list[str] = []
    for c in cards:
        body = _card_body(c, evidence)
        if c.author_role == AuthorRole.INVESTIGATOR:
            player.append(_team_words(c, body))
        thread.append(_thread_line(c, body))
    return _latest_lines(thread), player


def _latest_lines(thread: Sequence[str]) -> str:
    """The thread's latest cards that fit in `MAX_THREAD_CHARS`, dropped whole, oldest first: a
    cut inside a card would leave it half wrapped in <untrusted>."""
    kept: list[str] = []
    size = 0
    for line in reversed(thread):
        size += len(line) + 1
        if size > MAX_THREAD_CHARS and kept:
            return "… earlier cards omitted …\n" + "\n".join(reversed(kept))
        kept.append(line)
    return "\n".join(reversed(kept))


def _in_scope(c: Card) -> bool:
    if c.author_role in OUT_OF_SCOPE_AUTHORS:
        return False
    return not (c.kind == CardKind.SYSTEM and (c.meta or {}).get("type") in EXCLUDED_CARD_TYPES)


def _card_body(c: Card, evidence: Mapping[str, Evidence]) -> str:
    """The card's text, with its evidence's text appended unless the card already quotes it."""
    body = c.body or ""
    ev = evidence.get(c.evidence_id or "")
    if ev and ev.raw_text and ev.raw_text not in body and not ev.tombstoned_at:
        body = f"{body}\n{ev.raw_text}"
    return body


def _team_words(c: Card, body: str) -> str:
    """What the team wrote on the card: its text, and a check's query, data source and reason too."""
    if c.kind != CardKind.CHECK:
        return body
    meta = c.meta or {}
    return "\n".join([body, *(str(meta.get(key) or "") for key in CHECK_WORD_KEYS)])


def _thread_line(c: Card, body: str) -> str:
    label = AUTHOR_LABELS.get(c.author_role, "INVESTIGATOR")
    rendered = _rendered(body, pasted=c.kind in PASTED_KINDS or bool(c.evidence_id))
    evidence = f", evidence {c.evidence_id}" if c.evidence_id else ""
    return f"[{c.id}] {label} ({_kind(c)}{evidence}): {rendered}"


def _kind(c: Card) -> str:
    """The card's kind as the thread names it; a check's comes with its outcome ("check, nothing found")."""
    return f"{c.kind}, {outcome_words(c.meta or {})}" if c.kind == CardKind.CHECK else c.kind


def _rendered(text: str, *, pasted: bool) -> str:
    """A card's text as the prompt shows it: wrapped in <untrusted>, cut to its limit (pasted evidence
    may run longer than a note)."""
    return untrusted(text[: MAX_PASTED_CHARS if pasted else MAX_NOTE_CHARS])


# ---- the checks ---------------------------------------------------------------------------


def _checks_block(cards: Sequence[Card]) -> str:
    """The board's latest checks, however long the thread, so the coach doesn't send the team to run
    one again. Their lines are the team's words, so they are wrapped in <untrusted> as one block."""
    checks = [c for c in cards if c.kind == CardKind.CHECK]
    lines, omitted = _latest_check_lines(checks)
    head = (
        "CHECKS ALREADY RUN (oldest first, the team's own words wrapped in <untrusted>; the team looked and found "
        "nothing, or couldn't look. Don't suggest one of these again; another time span or data source may still "
        "be worth asking about):\n"
    )
    if not lines:
        return head + "(none)"
    left_out = f"… {omitted} earlier checks omitted …\n" if omitted else ""
    return head + left_out + untrusted("\n".join(lines))


def _latest_check_lines(checks: Sequence[Card]) -> tuple[list[str], int]:
    """The lines of the latest `MAX_CHECKS` checks that fit in `MAX_CHECKS_CHARS`, oldest dropped
    whole first, oldest first; and how many checks were left out."""
    lines = [_check_line(c) for c in checks[-MAX_CHECKS:]]
    size = sum(len(line) + 1 for line in lines)
    while lines and size > MAX_CHECKS_CHARS:
        size -= len(lines.pop(0)) + 1
    return lines, len(checks) - len(lines)


def _check_line(c: Card) -> str:
    """One check on one line: what was looked for, where and over which time span, what came of it
    (with the words given for why it couldn't be run), then its query; the team's words each cut to
    `MAX_CHECK_FIELD_CHARS`."""
    meta = c.meta or {}
    where = [_one_line(meta.get(key)) for key in ("platform", "data_source")] + [span_words(meta)]
    words = _one_line(meta.get("reason_text"))
    outcome = outcome_words(meta) + (f" ({words})" if words else "")
    query = _one_line(meta.get("query"))
    searched = f" | query: {query}" if query else ""
    place = ", ".join(w for w in where if w) or "source not recorded"
    return f"- [{c.id}] {_one_line(c.body)} | {place} | {outcome}{searched}"


def _one_line(value: object) -> str:
    """Text of the team's on one line (its line breaks and runs of spaces as one space), cut to
    `MAX_CHECK_FIELD_CHARS` with an ellipsis."""
    text = " ".join(str(value or "").split())
    return text if len(text) <= MAX_CHECK_FIELD_CHARS else text[: MAX_CHECK_FIELD_CHARS - 1] + ELLIPSIS


# ---- the Intel cell's libraries and the catalog ---------------------------------------------


def _question_bank_block(db: Session, inv: Investigation) -> str:
    qb = db.scalars(
        select(QuestionBankItem)
        .where(QuestionBankItem.org_id == inv.org_id, QuestionBankItem.enabled.is_(True))
        .order_by(QuestionBankItem.trigger_kind, QuestionBankItem.id)
    ).all()
    return "QUESTION BANK:\n" + "\n".join(f"- ({q.trigger_kind}) {q.question}" for q in qb)


def _data_source_block(db: Session, inv: Investigation) -> str:
    ds = db.scalars(
        select(DataSource)
        .where(DataSource.org_id == inv.org_id, DataSource.enabled.is_(True))
        .order_by(DataSource.platform, DataSource.id)
    ).all()
    return "DATA SOURCE CATALOG:\n" + "\n".join(
        f"- {d.platform} | {d.data_category}: {d.description}" + (f" ({d.notes})" if d.notes else "") for d in ds
    )


def _catalog_block(db: Session, mode: str, *, has_tagged: bool) -> str:
    """Training mode sees the intrusion phases only; the other modes see the technique catalog."""
    if mode == CoachMode.TRAINING:
        tactics = db.scalars(select(Tactic).order_by(Tactic.order, Tactic.id)).all()
        return "INTRUSION PHASES (ATT&CK tactics, descriptions only):\n" + "\n".join(
            f"- {t.name}: {t.description[:MAX_TACTIC_DESCRIPTION_CHARS]}" for t in tactics
        )
    cat = db.scalars(select(Technique).where(Technique.is_subtechnique.is_(False)).order_by(Technique.attack_id)).all()
    return (
        "TECHNIQUE CATALOG (id: name):\n"
        + "\n".join(f"- {t.attack_id}: {t.name}" for t in cat[:MAX_CATALOG_TECHNIQUES])
        + ("\n(sub-techniques of tagged techniques are available in the app)" if has_tagged else "")
    )


# ---- the board and its workspace ----------------------------------------------------------


def _environment_block(db: Session, ws_id: str) -> str:
    """What the team knows about the network it defends: subnets, customer systems, baselines."""
    assets = db.scalars(
        select(System)
        .where(System.workspace_id == ws_id, System.merged_into_id.is_(None), System.band == Band.BLUE)
        .order_by(System.label, System.id)
        .limit(MAX_ASSETS)
    ).all()
    asset_ids = identifiers(db, [a.id for a in assets])
    subnets = db.scalars(select(EnvSubnet).where(EnvSubnet.workspace_id == ws_id).order_by(EnvSubnet.id)).all()
    baselines = db.scalars(
        select(EnvBaseline).where(EnvBaseline.workspace_id == ws_id).order_by(EnvBaseline.id).limit(MAX_BASELINES)
    ).all()
    env_lines = [f"- {s.band} space subnet {s.cidr} {s.name} ({SUBNET_SPACES.get(s.band, s.band)})" for s in subnets]
    env_lines += [_asset_line(a, asset_ids.get(a.id, [])) for a in assets]
    env_lines += [f"- baseline: {b.text}" for b in baselines]
    return "ENVIRONMENT (what the team knows about the network it defends):\n" + (
        untrusted("\n".join(env_lines)) if env_lines else "(nothing recorded yet)"
    )


def _asset_line(a: System, idents: Sequence[Observable]) -> str:
    other = ", ".join(o.value for o in idents if o.value != a.label)
    return f"- {a.label} ({other or 'no other identifiers'}) role: {a.role or 'unknown'}"


def _investigation_block(
    db: Session,
    inv: Investigation,
    ents: Sequence[Row[tuple[InvestigationObservable, Observable]]],
    reported: Sequence[str],
) -> str:
    overlaps = _related_boards(db, inv, ents)
    facts = (
        f"Title: {inv.title}\n"
        f"Observables confirmed: {', '.join(f'{e.type}:{e.value}' for _, e in ents) or 'none'}\n"
        f"Related investigations by shared observable: {'; '.join(overlaps) or 'none'}"
    )
    return (
        f"INVESTIGATION #{inv.number}\n"
        f"Origin: {inv.origin}\n"
        f"Techniques the team has reported (TTP reports): {', '.join(reported) or 'none'}\n" + untrusted(facts)
    )


def _related_boards(
    db: Session, inv: Investigation, ents: Sequence[Row[tuple[InvestigationObservable, Observable]]]
) -> list[str]:
    """Other boards in the same workspace that share an observable (titles only)."""
    ent_ids = [e.id for _, e in ents if not e.common]
    if not ent_ids:
        return []
    rows = db.execute(
        select(Investigation.number, Investigation.title, Observable.value)
        .join(InvestigationObservable, InvestigationObservable.investigation_id == Investigation.id)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(
            Investigation.workspace_id == inv.workspace_id,
            Investigation.id != inv.id,
            InvestigationObservable.observable_id.in_(ent_ids),
        )
        .order_by(Investigation.number, Observable.value)
    ).all()
    return [f"#{n} {t} (shared: {v})" for n, t, v in rows[:MAX_RELATED_BOARDS]]


# ---- the TTP report under review ----------------------------------------------------------


def _ttp_text(r: Mapping[str, Any]) -> str:
    """The TTP report as the rubric review reads it: its fields, then one line per cited event."""
    lines = [
        _ttp_heading(r),
        f"Behavior: {r['behavior'] or '(empty)'}",
        f"Management text: {r['management_text'] or '(empty)'}",
        *_ttp_lists(r),
        *(_event_line(e) for e in r["events"]),
    ]
    return "\n".join(lines)


def _ttp_lists(r: Mapping[str, Any]) -> list[str]:
    systems = [f"{s['label']} ({s['role']})" for s in r["systems"]]
    observables = [f"{o['type']}:{o['value']} [{o['field_label']}]" for o in r["observables"]]
    open_items = [g["text"] for g in r["gaps"] if not g["waived"]]
    return [
        "Systems: " + (", ".join(systems) or "none"),
        "Observables: " + (", ".join(observables) or "none"),
        f"Evidence items: {len(r['evidence'])}; events cited: {len(r['events'])}",
        "Open template items: " + ("; ".join(open_items) or "none"),
    ]


def _ttp_heading(r: Mapping[str, Any]) -> str:
    actor = (r["threat_actor"] or {}).get("name") or "-"
    return (
        f"{r['key']} technique: {r['attack_id'] or '(none)'} tactic: {r['tactic'] or '-'} "
        f"actor: {actor} confidence: {r['confidence'] or '-'}"
    )


def _event_line(e: Mapping[str, Any]) -> str:
    source = e["source"]["label"] if e["source"] else "-"
    target = e["target"]["label"] if e["target"] else "-"
    principal = e["principal"]["value"] if e["principal"] else "-"
    analyst = (e["description_analyst"] or "")[:MAX_EVENT_DESCRIPTION_CHARS]
    management = (e["description_management"] or "")[:MAX_EVENT_DESCRIPTION_CHARS]
    return (
        f"- [{e['id']}] {e['occurred_at'] or 'time unknown'} {e['kind']} from={source} to={target} "
        f"account/process={principal} evidence={len(e['evidence_ids'])} analyst='{analyst}' mgmt='{management}'"
    )


def rewrite_context(db: Session, inv: Investigation, source_text: str) -> str:
    """The rewrite sees only the text the team selected plus board facts to stay within; both are what
    people wrote (an observable's value is any text), so both are wrapped in <untrusted>."""
    hosts = [e.value for _, e in _observables(db, inv) if e.type in HOST_AND_ACCOUNT_TYPES]
    return (
        "TRIGGER: REWRITE\n\n"
        f"Hosts and accounts on this board: {untrusted(', '.join(hosts)) if hosts else 'none'}\n\n"
        "TEXT TO REWRITE:\n" + untrusted(source_text[:MAX_REWRITE_SOURCE_CHARS])
    )
