"""Write the classifier's parity corpus: tricky selections, and what the backend makes of them.

`frontend/src/shared/observables/classify.ts` and `normalize.ts` port the backend's classifier,
normalization and IP validation (`observables/taxonomy.py`, `ipaddrs.py`, `validation.py`). The
corpus is a fixed set of selections, with the backend's answers for each: observable-shaped values
defanged, quoted, cased and spaced the ways people select them, and text with the characters the
two languages treat differently (whitespace, case mappings that change a string's length, and
characters outside the BMP). tests/test_props_taxonomy.py checks the answers are still the
backend's, and the frontend's `classify.props.test.ts` checks the browser gives the same. The two
copies of the file must stay byte-identical (tests/test_taxonomy.py).

Run from backend/ after changing the taxonomy, either classifier, or this corpus:

    .venv/Scripts/python scripts/write_parity_vectors.py
"""

from __future__ import annotations

import json
import random
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Final

from typing_extensions import NotRequired, TypedDict

from bluemeld.observables import taxonomy as tx
from bluemeld.observables import validation

FRONTEND_COPY: Final = Path(__file__).resolve().parents[2] / "frontend/src/shared/observables" / tx.PARITY_PATH.name
SEED: Final = 20261003
CASES_PER_KIND: Final = 12
UNKNOWN_TYPE: Final = "x_not_a_type"  # an unknown (or custom) type: its values are only cleaned
WRAP_CHANCE: Final = 0.5
DOT: Final = "."
CONTEXT_CHANCE: Final = 0.3

# Whitespace, including what only one of Python (`str.isspace`) and JavaScript (`\s`, `trim`)
# counts as whitespace: U+001C to U+001F and U+0085 for Python, U+FEFF for JavaScript.
SPACES: Final = (" ", "\t", "\n", "\r\n", "\x0b", "\x0c", "\x1c", "\x1f", "\x85", "\xa0", "\u1680", "\u2000")
SPACES_2: Final = ("\u2028", "\u2029", "\u202f", "\u3000", "\ufeff", "\u200b")
ODD_CHARS: Final = "İıßΣςﬁÅé\u0301שلم中😀𝔘"
NOISE_CHARS: Final = "abcXYZ0129 .:/\\@-_\"'`,;[](){}<>%=?#" + ODD_CHARS + "".join(SPACES + SPACES_2)
PUBLIC_TLDS: Final = tx.taxonomy()["public_tlds"]
INTERNAL_TLDS: Final = tx.taxonomy()["internal_tlds"]
WORDS: Final = (
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
    "valueOf",
    "isPrototypeOf",
    "svc-backup",
    "Invoice",
)
BEFORE: Final = (
    "ja3=",
    "host=",
    "md5: ",
    "From: ",
    'subject="',
    "user=",
    "dport=",
    "upn=",
    "tls.client ja3\x1c",
    "ja3=\x85",
    "md5:\ufeff",
    "user\u3000=\xa0",
    "ja3s\u2028",
)
HEADERS: Final = ("ja3s", "Host Name", "src_ip", "md5\x1f")

# Values that once came out differently in the browser and on the server, and their neighbours.
HAND_PICKED: Final = (
    "\ufeffevil.com",
    "evil.com\ufeff",
    "evil.com\x1c",
    "\x85evil.com",
    "powershell\x1c-nop -w hidden",
    "cmd\u3000/c whoami",
    "powershell\ufeff-enc AAA",
    "İNVOİCE.exe",
    "İ.exe",
    "ÅRSRAPPORT.PDF",
    "straße.exe",
    "😀" * 200,
    "a" * 300,
    "a" * 301,
    "😀" * 150 + "a" * 100,
    "Mozilla/5.0 " + "😀" * 260,
    "Mozilla/5.0 " + "a" * 488,
    "::ffff:c000:280",
    "::FFFF:1.2.3.4",
    "::1.2.3.4",
    "fe80::1%ETH0",
    "10.4.2.5/255.255.255.0",
    "1.2.3.4/" + "0" * 10 + "24",
    "1.2.3.4/" + "9" * 50,
    "http://A.com/x\ry",
    "http://A.com/x\u2028y",
    "HTTP://A.COM\n/X",
    '" "evil.com',
    "evil[[.]]com",
    '"hxxps://evil[.]com/a"',
    "HTTPS://Evil.COM?Q=A",
    "HTTP://User:Pw@Evil.COM/X",
    "::1:2:3:4:5:6:7",
    "2001:db8::/32",
    "constructor",
    "__proto__",
    "001A.2B3C.4D5E",
    "001a2b3c4d5e",
    "00-1A-2b:3C-4d:5E",
    "001A.2B3C.4D5",
)


class Context(TypedDict, total=False):
    """What surrounds a selection: the text just before it, and its column's header."""

    before: str
    header: str


class Case(TypedDict):
    """One selection, its surroundings, and the backend's answers for it."""

    text: str
    before: NotRequired[str]
    header: NotRequired[str]
    known: NotRequired[dict[str, list[str]]]
    clean: str
    shape: str
    token: str
    candidates: list[tuple[str, int, str]]
    normalized: list[str | None]
    ip_problem: str | None


def _hex(rnd: random.Random, digits: int) -> str:
    return "".join(rnd.choice("0123456789abcdefABCDEF") for _ in range(digits))


def _recase(rnd: random.Random, text: str) -> str:
    return "".join(c.upper() if rnd.random() < WRAP_CHANCE else c for c in text)


def _label(rnd: random.Random) -> str:
    return (
        "".join(rnd.choice("abcdefghijklmnopqrstuvwxyz0123456789-") for _ in range(rnd.randint(1, 10))).strip("-")
        or "x"
    )


def _domain(rnd: random.Random) -> str:
    tld = rnd.choice([*PUBLIC_TLDS, *INTERNAL_TLDS, "zz", "exe", "pdf"])
    name = ".".join([*(_label(rnd) for _ in range(rnd.randint(1, 3))), tld])
    return _recase(rnd, name) + rnd.choice(["", "", "."])


def _ipv4(rnd: random.Random) -> str:
    octets = [str(rnd.choice([0, 1, 10, 127, 192, 255, rnd.randint(0, 255)])) for _ in range(4)]
    octets[rnd.randrange(4)] = rnd.choice([octets[0], "256", "999", "010", "00"])
    return ".".join(octets[: rnd.choice([3, 4, 4, 4, 5])])


def _ipv6(rnd: random.Random) -> str:
    groups = [rnd.choice(["0", "0", "0000", "ffff", _hex(rnd, rnd.randint(1, 4))]) for _ in range(8)]
    if rnd.random() < CONTEXT_CHANCE:
        groups[:6] = ["0", "0", "0", "0", "0", "ffff"]  # IPv4-mapped
    start = rnd.randrange(8)
    end = rnd.randrange(start, 9)
    text = (
        ":".join(groups) if rnd.random() < CONTEXT_CHANCE else ":".join(groups[:start]) + "::" + ":".join(groups[end:])
    )
    return _recase(rnd, text) + rnd.choice(["", "", "", "%eth0", ":1", "::1"])


def _cidr(rnd: random.Random) -> str:
    addr = _ipv4(rnd) if rnd.random() < WRAP_CHANCE else _ipv6(rnd)
    prefix = rnd.choice(
        ["0", "8", "24", "32", "33", "64", "128", "129", "024", "", "+8", " 24", "255.255.255.0", "24/8"]
    )
    return f"{addr}/{prefix}"


def _url(rnd: random.Random) -> str:
    scheme = rnd.choice(["http", "https", "ftp", "hxxp", "HXXPS", "fxp", "HTTPS", "ldap"])
    user = rnd.choice(["", "", "User:Pw@", "a@b@"])
    port = rnd.choice(["", ":8080", ":443"])
    rest = rnd.choice(["", "/", "/Path/A.php", "?Q=A", "#Frag", "/x?Y=Z#W", "/a b", "/\u00e9t\u00e9"])
    return f"{scheme}://{user}{_domain(rnd).rstrip('.')}{port}{rest}"


def _email(rnd: random.Random) -> str:
    return f"{_recase(rnd, _label(rnd))}{rnd.choice(['@', '@', '[@]', '(@)'])}{_domain(rnd).rstrip('.')}"


def _user(rnd: random.Random) -> str:
    return rnd.choice(
        [
            f"{_recase(rnd, 'corp')}\\{_recase(rnd, 'j.moreno')}",
            f"S-1-5-21-{rnd.randint(1, 4294967295)}-{rnd.randint(1, 99999)}",
            rnd.choice(WORDS),
            f"{_label(rnd)}$",
        ]
    )


# Hex digits in an MD5, SHA-1, SHA-256, SHA-512 and JARM.
HEX_HASH_LENGTHS: Final = (32, 40, 64, 128, 62)


def _hash(rnd: random.Random) -> str:
    return rnd.choice(
        [
            _hex(rnd, rnd.choice(HEX_HASH_LENGTHS) + rnd.choice([0, 0, 0, 1, -1])),
            "T1" + _hex(rnd, 70),
            f"{rnd.randint(3, 99999)}:{_label(rnd)}AB:{_label(rnd)}+/",
            f"t13d{rnd.randint(1000, 9999)}h2_{_hex(rnd, 12).lower()}_{_hex(rnd, 12).lower()}",
        ]
    )


def _path(rnd: random.Random) -> str:
    name = rnd.choice(["Invoice_4471.docm", "İNVOİCE.exe", "straße.ps1", "ÅR.PDF", "7z.exe", "a.b.c", "kworker"])
    unix_path = f"/tmp/.x/{name}"  # nosec B108  # sample text for the corpus, not a temp file
    return rnd.choice([name, f"C:\\ProgramData\\{name}", f"\\\\srv\\share\\{name}", unix_path, f"HKCU\\Run\\{name}"])


def _command(rnd: random.Random) -> str:
    head = rnd.choice(["powershell", "cmd.exe", "C:\\Windows\\System32\\certutil.exe", "notacommand", "WHOAMI"])
    gap = rnd.choice([" ", "  ", "\t", "\xa0", "\x1c", "\u3000", "\ufeff", "\x85"])
    return f"{head}{gap}{rnd.choice(['-nop -w hidden', '/c whoami', '-urlcache -f http://x/y'])}"


def _long_text(rnd: random.Random) -> str:
    head = rnd.choice(["Mozilla/5.0 (Windows NT 10.0)", "curl/8.1", "Invoice overdue", "<id@mail.example>"])
    return head + rnd.choice(["😀", "a", "\u00e9", "𝔘 "]) * rnd.choice([5, 151])


def _timestamp(rnd: random.Random) -> str:
    return rnd.choice(
        [
            f"2026-09-{rnd.randint(1, 31):02}T14:03:12{rnd.choice(['Z', '+02:00', ' UTC', '.123456789Z', ''])}",
            f"Sep {rnd.randint(1, 31)} 14:03:12",
            f"{rnd.randint(0, 29)}:{rnd.randint(0, 59):02}",
            str(rnd.randint(1_000_000_000, 1_999_999_999)),
            f"2026-{rnd.randint(1, 12):02}-{rnd.randint(1, 31):02}",
        ]
    )


def _short(rnd: random.Random) -> str:
    return rnd.choice(
        [
            "-".join(_hex(rnd, 2) for _ in range(6)),
            ":".join(_hex(rnd, 2) for _ in range(6)),
            f"CVE-{rnd.randint(1999, 2026)}-{rnd.randint(1, 9999999)}",
            f"{rnd.choice(['AS', 'as'])}{rnd.randint(1, 99999)}",
            str(rnd.randint(0, 99999)),
            f"WKS-{_recase(rnd, 'fin')}-{rnd.randint(0, 99):02}",
            rnd.choice(WORDS),
        ]
    )


def _noise(rnd: random.Random) -> str:
    return "".join(rnd.choice(NOISE_CHARS) for _ in range(rnd.randint(0, 24)))


KINDS: Final[Sequence[Callable[[random.Random], str]]] = (
    _domain,
    _ipv4,
    _ipv6,
    _cidr,
    _url,
    _email,
    _user,
    _hash,
    _path,
    _command,
    _long_text,
    _timestamp,
    _short,
    _noise,
)


def _defang(rnd: random.Random, text: str) -> str:
    out = text.replace("://", rnd.choice(["://", "[://]"]), 1)
    out = "".join(rnd.choice([DOT, "[.]", "(.)", "{.}", "[[.]]"]) if c == DOT else c for c in out)
    return out.replace(":", rnd.choice([":", "[:]"]))


def _wrap(rnd: random.Random, text: str) -> str:
    spaces = SPACES + SPACES_2
    before = rnd.choice(["", '"', "'", "`", '" "', rnd.choice(spaces), rnd.choice(spaces) + '"'])
    after = rnd.choice(["", '"', "',", '";', '" ,', "`;,", rnd.choice(spaces), '"' + rnd.choice(spaces) + ","])
    return f"{before}{text}{after}"


def _selection(rnd: random.Random, kind: Callable[[random.Random], str]) -> str:
    text = kind(rnd)
    if rnd.random() < CONTEXT_CHANCE:
        text = _defang(rnd, text)
    return _wrap(rnd, text) if rnd.random() < WRAP_CHANCE else text


def _context(rnd: random.Random) -> Context:
    context: Context = {}
    if rnd.random() < CONTEXT_CHANCE:
        context["before"] = rnd.choice([*BEFORE, _noise(rnd)])
    if rnd.random() < CONTEXT_CHANCE:
        context["header"] = rnd.choice(HEADERS)
    return context


# What a workspace knows: lowercased value -> "type.subtype" or "type". A selection such as
# `constructor` must not be looked up in an object's prototype.
KNOWN: Final = {"web01": ["host"], "wks-fin-07": ["host.hostname"]}


def _known(text: str) -> dict[str, list[str]]:
    """A workspace that already knows this value as a host."""
    return {**KNOWN, tx.clean_selection(text).lower(): ["host.hostname"]}


def _unless_clean(normalized: str, text: str) -> str | None:
    """A normalized value, or None when it is the cleaned selection (to keep the file small)."""
    return None if normalized == tx.clean_selection(text) else normalized


def normalize_types() -> list[str]:
    """One type for each normalization rule, in taxonomy order, and an unknown type."""
    by_rule: dict[str, str] = {}
    for t in tx.taxonomy()["types"]:
        by_rule.setdefault(t["normalize"], t["key"])
    return [*by_rule.values(), UNKNOWN_TYPE]


def answers(text: str, context: Context, known: Mapping[str, list[str]] | None) -> Case:
    """The backend's answers for one selection, as the corpus records them."""
    before, header = context.get("before"), context.get("header")
    got = tx.classify(text, before or "", header or "", known=known)
    case: Case = {
        "text": text,
        "clean": tx.clean_selection(text),
        "shape": tx.shape(tx.clean_selection(text)),
        "token": tx.keyword_token(before or ""),
        "candidates": [(f"{c['type']}.{c['subtype']}", c["score"], c["value"]) for c in got],
        "normalized": [_unless_clean(tx.normalize(t, text), text) for t in normalize_types()],
        "ip_problem": validation.invalid_value("ip", text),
    }
    if before is not None:
        case["before"] = before
    if header is not None:
        case["header"] = header
    if known is not None:
        case["known"] = dict(known)
    return case


def corpus() -> list[Case]:
    """Every case: the hand-picked ones, then `CASES_PER_KIND` drawn for each kind of value."""
    rnd = random.Random(SEED)  # nosec B311  # seeded, so the corpus is reproducible; not for security
    cases = [answers(text, _context(rnd), KNOWN) for text in HAND_PICKED]
    for kind in KINDS:
        for _ in range(CASES_PER_KIND):
            text = _selection(rnd, kind)
            known = _known(text) if rnd.random() < CONTEXT_CHANCE else None
            cases.append(answers(text, _context(rnd), known))
    return cases


def render(cases: Sequence[Case]) -> str:
    """The corpus file: one case per line, in UTF-8."""
    head = json.dumps({"comment": __doc__.split("\n\n", 1)[0] if __doc__ else "", "normalize_types": normalize_types()})
    lines = ",\n".join(f"  {json.dumps(c, ensure_ascii=False)}" for c in cases)
    return f'{head[:-1]}, "cases": [\n{lines}\n]}}\n'


def main() -> None:
    """Write the corpus to the backend's copy and the frontend's."""
    cases = corpus()
    text = render(cases)
    for path in (tx.PARITY_PATH, FRONTEND_COPY):
        path.write_bytes(text.encode("utf-8"))
        print(f"Wrote {len(cases)} cases to {path}")


if __name__ == "__main__":
    main()
