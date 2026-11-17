"""Observable taxonomy and the selection classifier.

`taxonomy.json` is the single definition of observable types, subtypes, menu groups,
normalization, IOC hints, and STIX/MISP mapping. `classify()` ranks what a selected piece of
text most likely is; `frontend/src/shared/observables/classify.ts` is a port of it, and both run
the golden vectors in `classifier_vectors.json`, and the port must match this module's answers
in `parity_vectors.json` (written by scripts/write_parity_vectors.py).
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Final, Literal

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and the taxonomy and the
# classifier's candidates are returned by routes (observables/routes/).
from typing_extensions import NotRequired, TypedDict, Unpack

from . import custom_registry, ipaddrs, macaddrs, urls

HERE = Path(__file__).resolve().parent
TAXONOMY_PATH = HERE / "taxonomy.json"
VECTORS_PATH = HERE / "classifier_vectors.json"
PARITY_PATH = HERE / "parity_vectors.json"

LABEL_SEP: Final = "."  # between a domain's labels, and before a file's extension
DOMAIN_USER_SEP: Final = "\\"  # CORP\user
EXE_SUFFIX: Final = ".exe"
NEGATION_PREFIX: Final = "not_"  # a pattern predicate `not_x` holds when `x` does not
EXTERNAL_HINT: Final = "external"  # `ioc_candidate`: an IOC only when the address is outside the network
DEFAULT_NORMALIZE: Final = custom_registry.NORMALIZE


class StixPath(TypedDict):
    """Where a subtype's value goes in STIX: the cyber-observable type and its property."""

    sco: str
    path: str


class ClassifierPattern(TypedDict):
    """One full-match pattern for a subtype, with its score and the predicates that adjust it."""

    re: str
    score: int
    require: NotRequired[list[str]]
    bonus: NotRequired[dict[str, int]]
    penalty: NotRequired[dict[str, int]]


class SubtypeDef(TypedDict):
    """A subtype in `taxonomy.json` (custom types have one, with no keywords)."""

    key: str
    label: str
    patterns: list[ClassifierPattern]
    keywords: NotRequired[list[str]]
    stix: StixPath | None
    misp: str | None


class TypeDef(TypedDict):
    """An observable type in `taxonomy.json`, or a custom type shaped like one. (A route returns
    these, and a response model writes keys in this order: keep it the file's.)"""

    key: str
    label: str
    group: str
    normalize: str
    identifies_system: bool
    ioc_candidate: bool | Literal["external"]
    storable: NotRequired[bool]
    custom: NotRequired[bool]
    subtypes: list[SubtypeDef]


class Group(TypedDict):
    """A menu group of types."""

    key: str
    label: str


class Taxonomy(TypedDict):
    """The whole of `taxonomy.json`."""

    version: int
    comment: str
    keyword_boost: int
    known_boost: int
    recent_boost_per_use: int
    recent_boost_max: int
    groups: list[Group]
    types: list[TypeDef]
    public_tlds: list[str]
    internal_tlds: list[str]
    file_exts: list[str]
    process_exts: list[str]
    command_heads: list[str]


class Candidate(TypedDict):
    """What a selection may be, as `classify` ranks it."""

    type: str
    subtype: str
    group: str
    score: int
    value: str
    label: str


@lru_cache(maxsize=1)
def taxonomy() -> Taxonomy:
    """The shipped `taxonomy.json`, read once."""
    data: Taxonomy = json.loads(TAXONOMY_PATH.read_text(encoding="utf-8"))  # shipped file; test_taxonomy checks it
    return data


CompiledPattern = tuple[re.Pattern[str], ClassifierPattern]


@lru_cache(maxsize=1)
def _compiled() -> list[tuple[TypeDef, SubtypeDef, list[CompiledPattern]]]:
    out = []
    for t in taxonomy()["types"]:
        for st in t["subtypes"]:
            pats = [(re.compile(f"^(?:{p['re']})$"), p) for p in st["patterns"]]
            out.append((t, st, pats))
    return out


@lru_cache(maxsize=1)
def _builtin() -> Mapping[str, TypeDef]:
    """The built-in types by key."""
    return {t["key"]: t for t in taxonomy()["types"]}


def types(org_id: str | None = None) -> dict[str, TypeDef]:
    """Every type the organization may use, by key: the built-in ones, and its own custom types
    (`custom_registry`; none without `org_id`). Another organization's are never among them."""
    return {**custom_registry.of_org(org_id), **_builtin()}


def type_def(type_key: str) -> TypeDef | None:
    """How values of a type behave: a built-in type's definition, or the one every custom type
    shares (any `x_` key: which organization named it decides only its label). None otherwise."""
    builtin = _builtin().get(type_key)
    if builtin is None and custom_registry.is_custom(type_key):
        return custom_registry.definition(type_key, type_key)
    return builtin


def type_keys() -> list[str]:
    """The built-in type keys, in taxonomy order."""
    return [t["key"] for t in taxonomy()["types"]]


def subtypes(type_key: str) -> list[str]:
    """The subtype keys of a type; empty for an unknown type."""
    t = type_def(type_key)
    return [s["key"] for s in t["subtypes"]] if t else []


def subtype_def(type_key: str, subtype: str | None) -> SubtypeDef | None:
    """The definition of a type's subtype, or None when either is unknown. A custom type's
    subtype is labelled with its key: `label_for` gives the organization's name for it."""
    t = type_def(type_key)
    if not t:
        return None
    return next((s for s in t["subtypes"] if s["key"] == subtype), None)


def storable(type_key: str) -> bool:
    """Whether values of this type are kept as observables (timestamps, for one, are not)."""
    t = type_def(type_key)
    return t is not None and t.get("storable", True)


def identifies_system(type_key: str) -> bool:
    """Whether a value of this type names a system on the map (a host, an IP, ...)."""
    t = type_def(type_key)
    return bool(t and t.get("identifies_system"))


# ---- text helpers -------------------------------------------------------------------------


def _refang_once(s: str) -> str:
    s = re.sub(r"\[\.\]|\(\.\)|\{\.\}", ".", s)
    s = re.sub(r"\[@\]|\(@\)", "@", s)
    s = s.replace("[://]", "://").replace("[:]", ":")
    s = re.sub(r"^hxxp", "http", s, flags=re.I)
    return re.sub(r"^fxp", "ftp", s, flags=re.I)


def refang(s: str) -> str:
    """Undo defanging: `hxxp://x[.]y` becomes `http://x.y`. Repeated until nothing changes, so
    `x[[.]]y` comes out plain too. (Each round shortens the text or only rewrites its start.)"""
    while (plain := _refang_once(s)) != s:
        s = plain
    return s


def clean_selection(s: str) -> str:
    """A selection without the quotes, spaces and trailing separators around it, then refanged.

    Each end is stripped of quotes and spaces together, and the end of separators too, so a field
    selected with its comma (`"evil.com",`) loses its closing quote, and `" "evil.com` its
    opening one. Refanging comes last, so a quoted `"hxxp://…"` is refanged too. Cleaning a
    cleaned selection changes nothing.
    """
    s = re.sub(r"^[\s\"'`]+", "", s or "")
    s = re.sub(r"[\s\"'`,;]+$", "", s)
    return refang(s)


def _last_label(v: str) -> str:
    """A dotted name's last label (its TLD), in lower case; none for a single label, even one written
    with a trailing dot (`local.`), as normalizing drops that dot."""
    name = v.lower().rstrip(LABEL_SEP)
    return name.rsplit(LABEL_SEP, 1)[-1] if LABEL_SEP in name else ""


def has_internal_tld(value: str) -> bool:
    """Whether a dotted name ends in an internal TLD (`corp.local`, `.internal`): a machine of the
    organization's own, not a public domain."""
    return _last_label(value) in taxonomy()["internal_tlds"]


def is_internal_name(value: str, internal_domains: Sequence[str] = ()) -> bool:
    """Whether a dotted name is the organization's own: under an internal TLD, or under one of the
    organization's internal DNS suffixes (`observables.internal_names`; the suffix itself is its
    domain, not a machine)."""
    if has_internal_tld(value):
        return True
    v = value.lower().rstrip(LABEL_SEP)
    return any(v.endswith(LABEL_SEP + d) for d in internal_domains)


def _ext(v: str) -> str:
    base = re.split(r"[\\/]", v)[-1]
    _, sep, ext = base.lower().rpartition(LABEL_SEP)
    return ext if sep else ""


def _command_head(v: str) -> str:
    head = v.split(None, 1)[0] if v.split() else ""
    return re.split(r"[\\/]", head)[-1].lower().removesuffix(EXE_SUFFIX)


# The predicates a classifier pattern can require, or score a bonus or a penalty on, each asked of the
# value and the organization's internal DNS suffixes; only `internal_tld` reads the suffixes.
_PREDICATES: Final[Mapping[str, Callable[[str, Sequence[str]], bool]]] = {
    "public_tld": lambda v, _internal: _last_label(v) in taxonomy()["public_tlds"],
    "internal_tld": is_internal_name,
    "file_ext": lambda v, _internal: _ext(v) in taxonomy()["file_exts"],
    "process_ext": lambda v, _internal: _ext(v) in taxonomy()["process_exts"],
    "command_head": lambda v, _internal: _command_head(v) in taxonomy()["command_heads"],
    "has_digit": lambda v, _internal: bool(re.search(r"[0-9]", v)),
}


def _predicate(name: str, v: str, internal_domains: Sequence[str] = ()) -> bool:
    """A predicate on the value; `internal_tld` also holds under the organization's internal DNS
    suffixes."""
    if name.startswith(NEGATION_PREFIX):
        return not _predicate(name.removeprefix(NEGATION_PREFIX), v, internal_domains)
    check = _PREDICATES.get(name)
    if check is None:
        raise ValueError(f"unknown predicate {name}")
    return check(v, internal_domains)


def keyword_token(before: str) -> str:
    """The field name just before a selection: `ja3=`, `md5: `, `From: `, `tls.client.ja3 "`."""
    m = re.search(r"([A-Za-z0-9_.@-]+)[\s\"'=:\[\]]*$", before or "")
    return m.group(1).lower() if m else ""


def _keyword_hit(token: str, keywords: Sequence[str]) -> bool:
    if not token:
        return False
    return any(token == kw or token.endswith(("." + kw, "_" + kw, "-" + kw)) for kw in keywords)


_HEX: Final = re.compile(r"[0-9A-Fa-f]+")
# (what the selection contains, its shape), tried in order after the hex check
_SHAPES: Final[tuple[tuple[re.Pattern[str], str], ...]] = (
    (re.compile(r"\A[0-9.]+\Z"), "digits-dots"),
    (re.compile("://"), "url"),
    (re.compile("@"), "at"),
    (re.compile(r"\\"), "backslash"),
    (re.compile(r"\s"), "spaced"),
    (re.compile(r"\."), "dotted"),
    (re.compile(":"), "colon"),
)


def shape(s: str) -> str:
    """Coarse shape of a selection, the key for per-user recent choices."""
    if _HEX.fullmatch(s):
        return f"hex{len(s)}"
    return next((name for rx, name in _SHAPES if rx.search(s)), "word")


# ---- normalization ------------------------------------------------------------------------


def _normalize_ip(v: str) -> str:
    """An address or range in its stored form (`ipaddrs.ip_text`); a value that is neither (which
    `validation` refuses) in lower case."""
    ip = ipaddrs.read_ip(v)
    return ipaddrs.ip_text(ip) if ip is not None else v.lower()


def _normalize_host(v: str) -> str:
    return v.lower().rstrip(LABEL_SEP) if LABEL_SEP in v else v.upper()


def _normalize_user(v: str) -> str:
    if DOMAIN_USER_SEP in v:
        dom, _, name = v.partition(DOMAIN_USER_SEP)
        return f"{dom.upper()}{DOMAIN_USER_SEP}{name.lower()}"
    return v.lower()


# A type's `normalize` rule; any other rule (`trim`) keeps the cleaned value as it is.
_NORMALIZERS: Final[Mapping[str, Callable[[str], str]]] = {
    "ip": _normalize_ip,
    "domain": lambda v: v.lower().rstrip(LABEL_SEP),
    "host": _normalize_host,
    "user": _normalize_user,
    "url": urls.url_text,
    "lower": str.lower,
    "upper": str.upper,
    "mac": macaddrs.mac_text,
}


def normalize(type_key: str, value: str) -> str:
    """The stored form of a value of this type: refanged, trimmed, and cased by the type's rule."""
    v = clean_selection(value)
    t = type_def(type_key)
    rule = t["normalize"] if t else DEFAULT_NORMALIZE
    normalizer = _NORMALIZERS.get(rule)
    return normalizer(v) if normalizer else v


# ---- the classifier -----------------------------------------------------------------------


@dataclass(frozen=True)
class _Selection:
    """A cleaned selection and what the classifier knows about its surroundings."""

    token: str  # the field name just before it
    header_token: str  # the field name of its column, in a table
    known: Sequence[str]  # "type.subtype" or "type" already in the workspace for this value
    recent: Mapping[str, int]  # "type.subtype" -> this person's uses for this shape


def _pattern_score(pats: Sequence[CompiledPattern], s: str, internal: Sequence[str]) -> int:
    """The best score any of a subtype's patterns gives `s`; 0 when none matches. `internal` are
    the organization's internal DNS suffixes."""
    best_score = 0
    for rx, p in pats:
        if rx.match(s) and all(_predicate(r, s, internal) for r in p.get("require", [])):
            best_score = max(best_score, _adjusted_score(p, s, internal))
    return best_score


def _adjusted_score(p: ClassifierPattern, s: str, internal: Sequence[str]) -> int:
    bonus = sum(pts for pred, pts in (p.get("bonus") or {}).items() if _predicate(pred, s, internal))
    penalty = sum(pts for pred, pts in (p.get("penalty") or {}).items() if _predicate(pred, s, internal))
    return p["score"] + bonus - penalty


def _boost(t: TypeDef, st: SubtypeDef, sel: _Selection) -> int:
    """Points for a keyword before the selection, a value already known, and recent choices."""
    tx = taxonomy()
    key = f"{t['key']}.{st['key']}"
    keywords = st.get("keywords", [])
    boost = 0
    if _keyword_hit(sel.token, keywords) or _keyword_hit(sel.header_token, keywords):
        boost += tx["keyword_boost"]
    if key in sel.known or t["key"] in sel.known:
        boost += tx["known_boost"]
    uses = sel.recent.get(key, 0)
    if uses:
        boost += min(tx["recent_boost_max"], tx["recent_boost_per_use"] * uses)
    return boost


def _candidate(t: TypeDef, st: SubtypeDef, score: int, s: str) -> Candidate:
    return {
        "type": t["key"],
        "subtype": st["key"],
        "group": t["group"],
        "score": score,
        "value": normalize(t["key"], s),
        "label": st["label"],
    }


class ClassifyContext(TypedDict, total=False):
    """What `classify` may know beyond the text: `known`, lowercased value -> ["type.subtype" | "type",
    ...] already in the workspace; `recent`, shape -> {"type.subtype": uses} for this person;
    `only_type`, the one type to rank; `internal_domains`, the organization's internal DNS suffixes."""

    known: Mapping[str, Sequence[str]] | None
    recent: Mapping[str, Mapping[str, int]] | None
    only_type: str | None
    internal_domains: Sequence[str]


def classify(selection: str, before: str = "", header: str = "", **context: Unpack[ClassifyContext]) -> list[Candidate]:
    """Rank what `selection` is, best first: `before` is the text just before it, where a field name
    (`ja3=`) may say what it is, and `header` its column's header in a table."""
    s = clean_selection(selection)
    if not s:
        return []
    sel = _Selection(
        token=keyword_token(before),
        header_token=keyword_token(header) if header else "",
        known=(context.get("known") or {}).get(s.lower(), []),
        recent=(context.get("recent") or {}).get(shape(s), {}),
    )
    only_type, internal = context.get("only_type"), context.get("internal_domains", ())
    ranked: list[tuple[int, Candidate]] = []  # (taxonomy order, candidate): order breaks ties
    for order, (t, st, pats) in enumerate(_compiled()):
        if only_type and t["key"] != only_type:
            continue
        score = _pattern_score(pats, s, internal)
        if score > 0:
            ranked.append((order, _candidate(t, st, score + _boost(t, st, sel), s)))
    ranked.sort(key=lambda r: (-r[1]["score"], r[0]))
    return [c for _, c in ranked]


def best(selection: str, before: str = "", only_type: str | None = None) -> Candidate | None:
    """The classifier's top candidate, if any."""
    got = classify(selection, before, only_type=only_type)
    return got[0] if got else None


def detect_subtype(type_key: str, value: str, before: str = "") -> str | None:
    """The most likely subtype for a value already known to be of `type_key`."""
    got = classify(value, before, only_type=type_key)
    if got:
        return got[0]["subtype"]
    subs = subtypes(type_key)
    return subs[0] if len(subs) == 1 else None


def label_for(type_key: str, subtype: str | None, *, org_id: str | None = None) -> str:
    """The subtype's label, else the type's, else the key itself. A custom type is called what
    its organization (`org_id`) named it; without one, its key."""
    custom = custom_registry.label_of(org_id, type_key)
    if custom is not None:
        return custom
    st = subtype_def(type_key, subtype)
    if st:
        return st["label"]
    t = type_def(type_key)
    return t["label"] if t else type_key


def stix_path(type_key: str, subtype: str | None) -> StixPath | None:
    """Where the value goes in a STIX cyber-observable, when the subtype maps to one."""
    st = subtype_def(type_key, subtype)
    return st.get("stix") if st else None


def misp_type(type_key: str, subtype: str | None) -> str | None:
    """The MISP attribute type for the subtype, when it maps to one."""
    st = subtype_def(type_key, subtype)
    return st.get("misp") if st else None


def ioc_candidate(type_key: str, value: str) -> bool:
    """Whether this kind of observable is normally an IOC (a hint, never a decision)."""
    t = type_def(type_key)
    if not t:
        return False
    hint = t.get("ioc_candidate")
    if hint == EXTERNAL_HINT:
        return ipaddrs.is_external(value)
    return bool(hint)
