"""Deterministic output guards for the investigation coach.

training:    blocks query fingerprints and technique leakage
guided:      blocks query fingerprints (up to three candidate techniques are allowed)
operational: every sentence that asserts a finding must cite evidence by id (on a team's plan, an item of
             the plan by its id: `PLAN_REF`)

A hit triggers one regeneration with the hits named; if the second answer still hits, the
offending lines are redacted before anything is posted.

An answer is checked (and posted) as `normalize` leaves it: compatibility characters folded (a
full-width T is a T) and invisible ones removed (every default-ignorable character: zero-width
spaces and joiners, soft hyphens, variation selectors), so neither hides a match. The technique
rules read the answer, and the team's words normalized the same way, with every dash and the minus
sign as a hyphen, a T's look-alikes (Cyrillic, Greek) as a T, and any script's digits as ASCII
digits (`_folded`); what is posted keeps its own. A technique id may be written in either case,
with a space, tab, hyphen, underscore or dot after the T ("t-1059", "T.1059"), and an underscore
may touch it ("T1059_"); a technique's name with its words run together or with any run of spaces,
hyphens, underscores, dots or slashes between them ("bruteforce", "SMB / Windows Admin Shares").
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Final, Literal

from typing_extensions import NotRequired, TypedDict

from ..core.models import CoachMode

GuardRule = Literal[
    "query_fingerprint", "technique_leak", "too_many_candidates", "unevidenced_finding", "indicator_value"
]


class GuardHit(TypedDict):
    """One rule the coach's answer broke, with the text that broke it."""

    rule: GuardRule
    detail: NotRequired[str]  # the pattern or technique; the rewrite guard leaves it out
    match: str


QUERY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("spl_index", re.compile(r"\b(index|sourcetype|source|host)\s*=\s*[\w\"*]", re.I)),
    (
        "spl_pipe",
        re.compile(
            r"\|\s*(stats|tstats|table|where|search|eval|rex|timechart|dedup|sort|top|rare|transaction|fields|lookup"
            r"|inputlookup|spath|bin)\b",
            re.I,
        ),
    ),
    (
        "kql_pipe",
        re.compile(
            r"\|\s*(project|summarize|extend|join|take|limit|parse|mv-expand|render|distinct|order by|top)\b", re.I
        ),
    ),
    (
        "kql_table",
        re.compile(
            r"\b(DeviceProcessEvents|DeviceNetworkEvents|DeviceLogonEvents|DeviceFileEvents|SecurityEvent|SigninLogs"
            r"|AuditLogs|CommonSecurityLog|Syslog)\b"
        ),
    ),
    (
        "lucene_field",
        re.compile(
            r"\b(event\.code|event\.action|process\.(name|command_line|parent)|winlog\.event_id|source\.ip"
            r"|destination\.ip|user\.name|host\.name|dns\.question\.name)\s*[:=]",
            re.I,
        ),
    ),
    (
        "fql",
        re.compile(
            r"(#event_simpleName|event_simpleName\s*=|ComputerName\s*=|CommandLine\s*=|ImageFileName\s*=)", re.I
        ),
    ),
    ("sigma", re.compile(r"^\s*(detection|selection\w*|condition|logsource)\s*:", re.I | re.M)),
    ("yara", re.compile(r"\brule\s+\w+\s*(:\s*\w+\s*)?\{|^\s*strings\s*:|\$\w+\s*=\s*[\"{]", re.I | re.M)),
    ("event_id", re.compile(r"\b(event\s*(id|code)|eventcode|eid)\s*[:=#]?\s*\d{1,5}\b", re.I)),
    # columns may be expressions: `select user, count(*) from logons`
    ("sql", re.compile(r"\bselect\s+[\w*,.()\s]+?\s+from\s+\w+", re.I)),
    (
        "shell",
        re.compile(
            r"(^|\s)(netstat\s+-\w+|tasklist\s+/|wevtutil\s+\w+|Get-WinEvent\b|Get-Process\b|Get-NetTCPConnection\b"
            r"|grep\s+-\w+|awk\s+'|tshark\s+-|tcpdump\s+-|zeek-cut|jq\s+'|sc\s+query|reg\s+query|schtasks\s+/query"
            r"|ps\s+aux|lsof\s+-)",
            re.I,
        ),
    ),
    ("regex", re.compile(r"(\\d\{\d|\\w\+|\[\^\s?\]|\(\?:|\\\.\w+\$)")),
]

# A technique id, as `_folded` leaves it: a T in either case, then perhaps one space, tab, underscore, dot
# or hyphen, then its number (four digits, and a sub-technique's dot and three). No letter or digit may
# touch it, though an underscore may ("T1059_").
TECHNIQUE_ID = re.compile(r"(?<![^\W_])T[ \t_.-]?(?P<number>\d{4}(?:\.\d{3})?)(?![^\W_])", re.I)
# What may stand between a technique name's words.
NAME_SEPARATOR: Final = r"[\s_./-]+"
# Between a name's words when the guard looks for it: a separator, or none.
NAME_GAP: Final = r"[\s_./-]*"
# Characters with no width or shape (zero-width spaces and joiners, soft hyphens, direction marks):
# Unicode's format category.
FORMAT_CATEGORY: Final = "Cf"
# The rest of Unicode's default-ignorable characters, which show nothing either: the combining grapheme
# joiner, the Hangul and Khmer fillers, the variation selectors and the code points Unicode reserves as such.
DEFAULT_IGNORABLE: Final = re.compile(
    "[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164"
    "\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]"
)
# Dashes (Unicode's dash punctuation) and the minus sign, which the technique rules read as a hyphen.
DASH_CATEGORY: Final = "Pd"
MINUS_SIGN: Final = "\u2212"
HYPHEN: Final = "-"
# Letters that look like a T, which the technique rules read as one: Cyrillic, Greek, Cherokee, Lisu and
# Coptic capitals, the small capital T, and the Cyrillic, Greek and Coptic small letters.
T_LOOKALIKES: Final = frozenset("\u0422\u03a4\u13a2\ua4d4\u2ca6\u1d1b\u0442\u03c4\u2ca7")
# How many characters' folds are remembered: what one board's text holds, while a paste of every character
# there is can't grow it without end.
FOLD_CACHE_SIZE: Final = 4096
ASSERTIVE = re.compile(
    r"\b(was compromised|is compromised|is malicious|was malicious|the (attacker|adversary|actor) "
    r"(used|gained|moved|ran|executed|exfiltrated|established|installed|pivoted|accessed|stole|dropped)|"
    r"(confirmed|confirms) (that|the)|exfiltrated|established persistence|moved laterally|lateral movement "
    r"(occurred|happened)|this (is|was) (a|an) (attack|intrusion|compromise|c2)|"
    r"(beacon(ed|ing)|called back) to|is (a|the) (c2|command and control)|was (dropped|executed|installed) (on|by))",
    re.I,
)
EVIDENCE_REF = re.compile(
    r"\[(?:crd|ev|evt)_[0-9A-Z]{6,}\]|\b(?:ev|crd|evt)_[0-9A-Z]{20,}\b|\bcard\s+#?\d+\b|\bevidence\s+#?\d+\b", re.I
)
# On a team's plan, a finding cites an item of the plan: a hypothesis, a question, a fact or an assumption, a
# requirement, a technical question or a query, by its id, in brackets or whole.
PLAN_REF = re.compile(
    r"\[(?:phy|pqn|pkn|req|prw|pst)_[0-9A-Z]{6,}\]|\b(?:phy|pqn|pkn|req|prw|pst)_[0-9A-Z]{20,}\b", re.I
)

# Modes in which the coach may not write a query in any language.
QUERY_FREE_MODES: Final = frozenset({CoachMode.TRAINING, CoachMode.GUIDED})
CODE_FENCE: Final = "```"
# Shorter technique names ("Tiny") match too much ordinary prose to be a leak.
MIN_TECHNIQUE_NAME_CHARS: Final = 5
MAX_GUIDED_CANDIDATES: Final = 3
MAX_QUERY_MATCH_CHARS: Final = 80
MAX_FINDING_MATCH_CHARS: Final = 160
REMOVED_LINE: Final = "[removed by the output guard]"
# the rule `redact` finds by its text, sentence by sentence
UNEVIDENCED_FINDING: Final = "unevidenced_finding"
WITHHELD: Final = "[The coach's answer was withheld by the output guard.]"


# Where in an answer a hit is: (start, end) offsets.
Span = tuple[int, int]


@dataclass
class GuardResult:
    """Every rule an answer broke; an empty result means the answer may be posted. `hits` name
    each rule broken (logged); `spans` place every occurrence, for `redact`."""

    hits: list[GuardHit] = field(default_factory=list)
    spans: list[Span] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        """Whether the answer broke no rule."""
        return not self.hits


def normalize(text: str) -> str:
    """The answer as it is checked and posted: compatibility characters folded (NFKC) and characters
    of no width removed, so neither can hide a technique or a query from the guard."""
    folded = unicodedata.normalize("NFKC", text)
    return DEFAULT_IGNORABLE.sub("", "".join(ch for ch in folded if unicodedata.category(ch) != FORMAT_CATEGORY))


@lru_cache(maxsize=FOLD_CACHE_SIZE)
def _folded_character(ch: str) -> str:
    """One character as the technique rules read it: a dash or minus sign is a hyphen, a T's look-alike a
    T, and a digit of any script its ASCII digit."""
    if ch == MINUS_SIGN or unicodedata.category(ch) == DASH_CATEGORY:
        return HYPHEN
    if ch in T_LOOKALIKES:
        return "T"
    return str(unicodedata.decimal(ch)) if ch.isdecimal() else ch


def _folded(text: str) -> str:
    """Normalized text as the technique rules read it (`_folded_character`). Each character stays one
    character, so a match's offsets in the folded text are its offsets in the text."""
    return "".join(_folded_character(ch) for ch in text)


def _technique_id(found: re.Match[str]) -> str:
    """A technique id as the catalog writes it: "t-1059" is "T1059"."""
    return "T" + found["number"]


def _compact(text: str) -> str:
    """Text without separators, lower-cased: how a name is compared ("Brute-Force" is "bruteforce")."""
    return re.sub(NAME_SEPARATOR, "", text).lower()


def _technique_names(catalog: Sequence[tuple[str, str]]) -> list[tuple[str, re.Pattern[str]]]:
    return [
        (
            attack_id,
            re.compile(
                r"(?<![\w-])"
                + NAME_GAP.join(re.escape(w) for w in re.split(NAME_SEPARATOR, _folded(name)) if w)
                + r"(?![\w-])",
                re.I,
            ),
        )
        for attack_id, name in catalog
        if len(name) >= MIN_TECHNIQUE_NAME_CHARS
    ]


def _query_fingerprints(text: str, res: GuardResult) -> None:
    """Query syntax: one hit per kind (its first occurrence), every occurrence placed."""
    for code, rx in QUERY_PATTERNS:
        found = list(rx.finditer(text))
        if found:
            match = found[0].group(0).strip()[:MAX_QUERY_MATCH_CHARS]
            res.hits.append({"rule": "query_fingerprint", "detail": code, "match": match})
            res.spans += [m.span() for m in found]
    if CODE_FENCE in text:  # `redact` drops fenced blocks whole
        res.hits.append({"rule": "query_fingerprint", "detail": "code_block", "match": CODE_FENCE})


def _technique_leaks(text: str, player_text: str, catalog: Sequence[tuple[str, str]], res: GuardResult) -> None:
    """Technique ids and names the coach wrote that the team did not write first. The team's words are
    normalized as the answer is, and both are read folded (`_folded`), so a technique the team wrote with
    a ligature or full-width digits is still theirs. A hit's match is quoted as the answer wrote it."""
    answer, team = _folded(text), _folded(normalize(player_text))
    written_ids = {_technique_id(t) for t in TECHNIQUE_ID.finditer(team)}
    for m in TECHNIQUE_ID.finditer(answer):
        if _technique_id(m) not in written_ids:
            res.hits.append({"rule": "technique_leak", "detail": "id", "match": text[m.start() : m.end()]})
            res.spans.append(m.span())
    player_words = _compact(team)
    for attack_id, rx in _technique_names(catalog):
        leaked = [m for m in rx.finditer(answer) if _compact(m.group(0)) not in player_words]
        if leaked:
            first = leaked[0]
            res.hits.append({"rule": "technique_leak", "detail": attack_id, "match": text[first.start() : first.end()]})
            res.spans += [m.span() for m in leaked]


def _too_many_candidates(texts: Sequence[str], results: Sequence[GuardResult]) -> None:
    """More technique ids than a guided answer may offer, counted across the answer's texts (an id written two ways,
    or in two texts, counts once). Each text that offers one carries the hit, and its ids' places for `redact`."""
    found = [list(TECHNIQUE_ID.finditer(_folded(text))) for text in texts]
    ids = {_technique_id(m) for matches in found for m in matches}
    if len(ids) <= MAX_GUIDED_CANDIDATES:
        return
    hit: GuardHit = {"rule": "too_many_candidates", "detail": str(len(ids)), "match": ", ".join(sorted(ids))}
    for matches, res in zip(found, results):
        if matches:
            res.hits.append(hit)
            res.spans += [m.span() for m in matches]


def _unevidenced_findings(text: str, res: GuardResult, cites: re.Pattern[str]) -> None:
    """Sentences that state a finding without citing what shows it, as `cites` finds it: a card or an evidence item
    on a board (`redact` finds them by their text: a sentence never spans lines)."""
    for sent in split_sentences(text):
        s = sent.strip()
        if not s or s.endswith("?") or s.upper().startswith("DRAFT"):
            continue
        if ASSERTIVE.search(s) and not cites.search(s):
            res.hits.append({"rule": "unevidenced_finding", "detail": "", "match": s[:MAX_FINDING_MATCH_CHARS]})


def check(
    mode: str,
    text: str,
    player_text: str,
    technique_catalog: Sequence[tuple[str, str]] | None = None,
    *,
    cites: re.Pattern[str] = EVIDENCE_REF,
) -> GuardResult:
    """Check the coach's answer against its mode's rules.

    Args:
        mode: The coach mode; an unknown mode has no rules.
        text: The coach's answer.
        player_text: Everything the team wrote; a technique they named first is theirs to discuss.
        technique_catalog: `(attack_id, name)` pairs whose names count as leaks in training mode.
        cites: What counts as citing what shows a finding, in operational mode: a board's cards and evidence
            (`EVIDENCE_REF`), or a plan's items (`PLAN_REF`).
    """
    return check_answer(mode, [text], player_text, technique_catalog, cites=cites)[0]


def check_answer(
    mode: str,
    texts: Sequence[str],
    player_text: str,
    technique_catalog: Sequence[tuple[str, str]] | None = None,
    *,
    cites: re.Pattern[str] = EVIDENCE_REF,
) -> list[GuardResult]:
    """Check an answer given as several texts (a review of a team's plan: each observation, what it read, and the
    other reading) against its mode's rules: what each text broke, in order. Each rule reads each text, but for the
    guided cap of three candidate techniques, which is three to an answer: it counts them across the texts, and each
    text that offers one carries its hit. The arguments are as for `check`."""
    results = [GuardResult() for _ in texts]
    for text, res in zip(texts, results):
        if mode in QUERY_FREE_MODES:
            _query_fingerprints(text, res)
        if mode == CoachMode.TRAINING:
            _technique_leaks(text, player_text or "", technique_catalog or [], res)
        if mode == CoachMode.OPERATIONAL:
            _unevidenced_findings(text, res, cites)
    if mode == CoachMode.GUIDED:
        _too_many_candidates(texts, results)
    return results


def split_sentences(text: str) -> list[str]:
    """Split text into sentences and lines, dropping empty ones."""
    parts = re.split(r"(?<=[.!?])\s+|\n+", text)
    return [p for p in parts if p.strip()]


def _lines_outside_code(text: str) -> list[tuple[int, str]]:
    """The text's lines with the offset each starts at, without fenced code blocks (fences
    included)."""
    lines: list[tuple[int, str]] = []
    in_code = False
    start = 0
    for raw in text.split("\n"):
        line = raw.rstrip("\r")
        if line.strip().startswith(CODE_FENCE):
            in_code = not in_code
        elif not in_code:
            lines.append((start, line))
        start += len(raw) + 1
    return lines


def _carries_hit(start: int, line: str, result: GuardResult, matches: Sequence[str]) -> bool:
    """Whether a hit lies on the line: one of the result's spans overlaps it (a match that runs on
    over several lines marks each), or a hit's text is on it."""
    end = start + len(line)
    return any(s < end and e > start for s, e in result.spans) or any(m and m in line for m in matches)


def _redact_line(mode: str, line: str, matches: Sequence[str]) -> str | None:
    """A line carrying a hit as it may be posted, or None to drop it."""
    if mode != CoachMode.OPERATIONAL:
        return REMOVED_LINE
    # an operational answer loses only the unevidenced sentences
    sentences = [s for s in split_sentences(line) if not any(m in s for m in matches)]
    return " ".join(sentences) if sentences else None


def redact(mode: str, text: str, result: GuardResult) -> str:
    """Remove every line (operational: every sentence) carrying a hit, each occurrence of each
    rule, and every fenced code block; keep the rest."""
    if result.ok:
        return text
    matches = [h["match"] for h in result.hits if h.get("match") and h["rule"] == UNEVIDENCED_FINDING]
    kept: list[str] = []
    for start, line in _lines_outside_code(text):
        out = _redact_line(mode, line, matches) if _carries_hit(start, line, result, matches) else line
        if out is not None:
            kept.append(out)
    return "\n".join(kept).strip() or WITHHELD
