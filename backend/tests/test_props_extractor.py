"""Property-based tests of the extractor's chips and event suggestions.

Hypothesis generates log-like text (indicators, defanged forms, key=value fields, mail headers,
unicode, control characters, CRLF) and checks what SPEC.md §4 ("Extractor", "Event suggestions")
and boards/extractor.py promise: chips never overlap and sit where their values are written, a chip
carries the type the tag menu would pick, and suggestions name only what the text holds. The
timestamps the suggestions start from are tested in test_props_timestamps.py. The defects these
properties found are pinned at the end as regression tests.
"""

from __future__ import annotations

import ipaddress
from typing import Final

import pytest
from hypothesis import example, given, settings
from hypothesis import strategies as st

from bluemeld.boards.event_ends import ENDPOINT_TYPES
from bluemeld.boards.extractor import Found, extract_observables, normalize
from bluemeld.boards.suggestions import colocated_pairs, suggest_events
from bluemeld.observables import taxonomy as tx
from bluemeld.observables import validation

FAST: Final = settings(deadline=None, max_examples=300, derandomize=True, database=None)
DEEP: Final = settings(deadline=None, max_examples=2000, derandomize=True, database=None)
BS: Final = "\\"
# Lower-cases to two characters (i and a combining dot), which moves every offset after it.
DOTTED_I: Final = "\N{LATIN CAPITAL LETTER I WITH DOT ABOVE}"

# Characters that trip up text handling: whitespace only one language counts as whitespace, line
# breaks Python's splitlines() knows, case mappings that change a string's length, astral
# characters, non-ASCII digits, quotes, and the brackets of defanging.
TRICKY_CHARS: Final = "".join(
    [
        " \t\n\r\x0b\x0c\x1c\x1f\x85\xa0",
        "\N{LINE SEPARATOR}\N{PARAGRAPH SEPARATOR}\N{IDEOGRAPHIC SPACE}",
        "\N{ZERO WIDTH NO-BREAK SPACE}\N{ZERO WIDTH SPACE}",
        "\"'`,;:./\\@[](){}<>%-_=+?#aZ09",
        DOTTED_I,
        "\N{LATIN SMALL LETTER DOTLESS I}\N{LATIN SMALL LETTER SHARP S}\N{LATIN SMALL LIGATURE FI}",
        "\N{GREEK CAPITAL LETTER SIGMA}\N{GREEK SMALL LETTER FINAL SIGMA}\N{COMBINING ACUTE ACCENT}",
        "\N{ARABIC-INDIC DIGIT ONE}\N{FULLWIDTH DIGIT ONE}\N{GRINNING FACE}",
    ]
)
# Letters whose case mappings change a string's length, or that have none.
CASE_TRAPS: Final = "".join(
    [
        DOTTED_I,
        "\N{LATIN SMALL LETTER SHARP S}\N{LATIN SMALL LIGATURE FI}\N{GREEK CAPITAL LETTER SIGMA}",
        "\N{GREEK SMALL LETTER IOTA WITH DIALYTIKA AND TONOS}\N{LATIN SMALL LETTER E WITH ACUTE} ",
    ]
)
LABEL: Final = st.from_regex(r"[a-z0-9](?:[a-z0-9-]{0,8}[a-z0-9])?", fullmatch=True)
TLD: Final = st.sampled_from([*tx.taxonomy()["public_tlds"], *tx.taxonomy()["internal_tlds"]])
PUBLIC_TLD: Final = st.sampled_from(tx.taxonomy()["public_tlds"])
KNOWN_HOSTS: Final = st.sets(st.sampled_from(["dc01", "web01", "fs-01", "srv", "mail-01"]), max_size=3)


def _domains(tld: st.SearchStrategy[str]) -> st.SearchStrategy[str]:
    return st.builds(lambda labels, end: ".".join([*labels, end]), st.lists(LABEL, min_size=1, max_size=3), tld)


def _defang_url(url: str) -> str:
    """A URL defanged as reports write one: `hxxps[://]evil[.]example[.]com/a.php`. The dots of its
    host are bracketed; those of its path are left as they are."""
    scheme, _, rest = url.partition("://")
    host, slash, path = rest.partition("/")
    return f"{scheme.replace('http', 'hxxp').replace('ftp', 'fxp')}[://]{host.replace('.', '[.]')}{slash}{path}"


def _written_in_hex(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Not an IPv4-mapped address: how those normalize is the taxonomy's concern
    (test_props_taxonomy.py)."""
    return isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is None


IPV4: Final = st.ip_addresses(v=4).map(str)
IPV6: Final = st.ip_addresses(v=6).filter(_written_in_hex).map(str)
URLS: Final = st.builds(
    lambda scheme, host, path: f"{scheme}://{host}/{path}",
    st.sampled_from(["http", "https", "ftp"]),
    _domains(PUBLIC_TLD),
    st.text(st.sampled_from("abcXYZ019-_.~%=&?/"), max_size=12),
)
EMAILS: Final = st.builds(lambda local, dom: f"{local}@{dom}", LABEL, _domains(PUBLIC_TLD))
HASHES: Final = st.sampled_from([32, 40, 64, 128]).flatmap(
    lambda n: st.text(st.sampled_from("0123456789abcdefABCDEF"), min_size=n, max_size=n)
)
FIELDS: Final = st.sampled_from(
    [
        "user=",
        "host=",
        "dst=",
        "src=",
        "ja3=",
        "md5: ",
        "Subject: ",
        "User-Agent: ",
        "From: ",
        "To: ",
        "Received: from mx ([",
        "->",
        "sni=",
        f"CORP{BS}",
        f"C:{BS}Windows{BS}",
        f"HKCU{BS}Software{BS}Run{BS}",
        "EventID=4624 ",
        "powershell -enc ",
    ]
)
SEPARATORS: Final = st.sampled_from([" ", "", "\n", "\r\n", "\t", ",", ";", "=", '"', "'", "]", ")"])
TIMES: Final = st.sampled_from(
    ["2026-10-05T14:31:07Z", "2026-10-05 16:31:07+02:00", "Sep 21 14:03:12", "Thu, 25 Sep 2026 08:41:12 +0000"]
)
TOKENS: Final = st.one_of(
    IPV4,
    IPV4.map(lambda v: v.replace(".", "[.]")),
    IPV6,
    _domains(TLD),
    _domains(TLD).map(lambda v: v.replace(".", "[.]")),
    URLS,
    URLS.map(_defang_url),
    EMAILS,
    EMAILS.map(lambda v: v.replace("@", "[@]")),
    HASHES,
    st.sampled_from(["WKS-FIN-07", "rundll32.exe", "evil.com", "report.pdf", "t13d1516h2_8daaf6152771_b186095e22b6"]),
    st.sampled_from(["dc01", "DC01", "web01", "Srv", "fs-01", "MAIL-01"]),
    FIELDS,
    SEPARATORS,
    TIMES,
    st.text(st.sampled_from(TRICKY_CHARS), max_size=4),
)
LOG_TEXT: Final = st.one_of(
    st.text(st.one_of(st.sampled_from(TRICKY_CHARS), st.characters(codec="utf-8")), max_size=120),
    st.lists(TOKENS, max_size=25).map("".join),
)
# Indicators the extractor finds on their own, whatever surrounds them.
INDICATORS: Final = st.one_of(
    IPV4,
    IPV6,
    _domains(TLD),
    EMAILS,
    HASHES,
    # A URL ending in a full stop or comma ends before it: that is the sentence's punctuation.
    URLS.filter(lambda v: not v.endswith((".", ",", ";", ":"))),
    st.from_regex(r"(?:WKS|SRV|DC|FS|WEB|MAIL)(?:-[A-Z]{1,4}){0,2}-[A-Z]{0,2}[0-9]{1,3}", fullmatch=True),
    st.builds(
        lambda name, ext: f"{name}.{ext}",
        st.from_regex(r"[A-Za-z][A-Za-z0-9_]{0,8}", fullmatch=True),
        st.sampled_from(sorted({*tx.taxonomy()["file_exts"], *tx.taxonomy()["process_exts"]})),
    ),
)


def _positions(values: list[str], sep: str) -> list[tuple[int, int]]:
    """Where each of `values` sits in `sep.join(values)`."""
    spans, at = [], 0
    for v in values:
        spans.append((at, at + len(v)))
        at += len(v) + len(sep)
    return spans


def _spans_are_disjoint_and_in_order(found: list[Found], length: int) -> bool:
    ends = [0, *(f.end for f in found)]
    return all(0 <= f.start < f.end <= length and f.start >= prev for f, prev in zip(found, ends))


def _chips(found: list[Found]) -> set[tuple[str, str | None, str]]:
    return {(f.type, f.subtype, f.value) for f in found}


def _shifted(found: list[Found], by: int) -> list[tuple[int, int, str, str | None, str]]:
    return [(f.start + by, f.end + by, f.type, f.subtype, f.value) for f in found]


def _line_starts(text: str) -> set[int]:
    starts, offset = {0}, 0
    for line in text.splitlines(keepends=True):
        offset += len(line)
        starts.add(offset)
    return starts


@st.composite
def log_lines(draw: st.DrawFn) -> str:
    """Log-like text whose lines often start with a timestamp, sometimes after a pasted email."""
    lines = draw(st.lists(st.tuples(st.one_of(TIMES, st.just("")), LOG_TEXT), max_size=6))
    body = "\n".join(f"{t} {rest}" for t, rest in lines)
    mail = draw(
        st.sampled_from(
            [
                "",
                "From: ap@invoice-settlement.example\nTo: r.chen@corp.example\n"
                "Received: from mx ([198.51.100.7]) by MAIL-01; Thu, 25 Sep 2026 08:41:10 +0000\n",
                "From: a@b.example\nSubject: hi\nDate: 2026-09-25T08:41:12Z\n",
            ]
        )
    )
    return mail + body


# ---- chips ----------------------------------------------------------------------------------


@pytest.mark.unit
@FAST
@given(LOG_TEXT, KNOWN_HOSTS)
def test_chips_are_disjoint_in_bounds_and_in_text_order(text, known):
    found = extract_observables(text, known)

    assert _spans_are_disjoint_and_in_order(found, len(text)), found


@pytest.mark.unit
@FAST
@given(LOG_TEXT, KNOWN_HOSTS)
def test_a_chip_holds_the_value_written_at_its_span(text, known):
    found = extract_observables(text, known)

    assert [f.value for f in found] == [normalize(f.type, text[f.start : f.end]) for f in found]


@pytest.mark.unit
@FAST
@given(st.text(st.sampled_from(CASE_TRAPS), min_size=1, max_size=4), LOG_TEXT, KNOWN_HOSTS)
@example(DOTTED_I, "on dc01 at", {"dc01"})
def test_a_line_of_other_text_before_it_only_moves_a_chip(prefix, text, known):
    """A chip depends on its own neighbourhood: a line of letters (some of which change length
    when lower-cased) above the text shifts every chip by the line's length and changes nothing
    else."""
    line = prefix + "\n"

    moved = [c for c in _shifted(extract_observables(line + text, known), 0) if c[0] >= len(line)]

    assert moved == _shifted(extract_observables(text, known), len(line))


@pytest.mark.unit
@FAST
@given(
    st.one_of(
        IPV4.map(lambda v: (v, v.replace(".", "[.]"))),
        _domains(PUBLIC_TLD).map(lambda v: (v, v.replace(".", "(.)"))),
        URLS.map(lambda v: (v, _defang_url(v))),
        EMAILS.map(lambda v: (v, v.replace("@", "[@]").replace(".", "[.]"))),
    )
)
def test_a_defanged_indicator_gives_the_chip_of_the_live_one(pair):
    live, defanged = pair

    assert _chips(extract_observables(f"seen {defanged} today")) == _chips(extract_observables(f"seen {live} today"))


@pytest.mark.unit
@FAST
@given(st.lists(INDICATORS, min_size=1, max_size=6))
def test_every_indicator_in_a_list_is_one_chip_where_it_is_written(values):
    text = " ".join(values)

    found = extract_observables(text)

    assert [(f.start, f.end) for f in found] == _positions(values, " ")


@pytest.mark.unit
@FAST
@given(INDICATORS)
def test_a_lone_indicator_is_typed_as_the_tag_menu_would_type_it(value):
    """The extractor's promise (boards/extractor.py): a chip carries the (type, subtype) the tag
    menu's classifier ranks first for the same text."""
    best = tx.best(value)

    found = extract_observables(f"seen {value} today")

    assert best is not None
    assert [(f.type, f.subtype) for f in found] == [(best["type"], best["subtype"])]


@pytest.mark.unit
@pytest.mark.slow
@DEEP
@given(LOG_TEXT, KNOWN_HOSTS)
def test_chips_hold_for_many_texts(text, known):
    """The chip properties above, over ten times as many texts (about 20 s)."""
    found = extract_observables(text, known)

    assert _spans_are_disjoint_and_in_order(found, len(text))
    assert [f.value for f in found] == [normalize(f.type, text[f.start : f.end]) for f in found]


# ---- suggestions ---------------------------------------------------------------------------


@pytest.mark.unit
@FAST
@given(log_lines(), KNOWN_HOSTS, st.integers(1, 5))
def test_suggestions_name_only_what_their_text_holds(text, known, limit):
    suggestions = suggest_events(text, known, 2026, limit)

    assert len(suggestions) <= limit
    starts = _line_starts(text)
    for s in suggestions:
        named = {(o["type"], o["value"]) for o in s["observables"]}
        ends = [e for e in (s["source"], s["target"]) if e is not None]
        assert s["line_start"] in starts
        assert s["occurred_at"].endswith("Z")
        assert len(s["description_analyst"]) <= 500
        assert all(e["type"] in ENDPOINT_TYPES for e in ends)
        assert all(validation.is_ip(e["value"]) for e in ends if e["type"] == "ip"), ends
        assert all((e["type"], e["value"]) in named or s["kind"] == "delivery" for e in ends), (ends, named)


@pytest.mark.unit
@FAST
@given(log_lines(), KNOWN_HOSTS)
def test_colocated_pairs_are_a_domain_chip_and_a_valid_address(text, known):
    domains = {f.value for line in text.splitlines() for f in extract_observables(line, known) if f.type == "domain"}

    pairs = colocated_pairs(text, known)

    assert all(d in domains and validation.is_ip(ip) and ip == normalize("ip", ip) for (_, d), (_, ip) in pairs)


# ---- regressions ---------------------------------------------------------------------------


@pytest.mark.regression
def test_a_known_host_after_letters_that_lengthen_in_lower_case_is_found_where_it_is():
    """Regression: known hosts were looked for in the lower-cased text, whose offsets move when a
    letter such as İ lower-cases to two characters, so the chip took the wrong text (`01 x`)."""
    text = f"{DOTTED_I}{DOTTED_I} dc01 x"

    found = extract_observables(text, {"dc01"})

    assert [(f.type, f.value, text[f.start : f.end]) for f in found] == [("host", "DC01", "dc01")]


@pytest.mark.regression
def test_a_url_defanged_at_its_scheme_is_one_url_chip():
    """Regression: `hxxps[://]evil[.]example[.]com/a.php`, a defanged form the tag menu reads, was
    not found as a URL; only its host became a chip, as a domain."""
    found = extract_observables("C2 at hxxps[://]evil[.]example[.]com/a.php today")

    assert [(f.type, f.value) for f in found] == [("url", "https://evil.example.com/a.php")]


@pytest.mark.regression
@pytest.mark.parametrize(
    ("text", "name", "chip"),
    [
        ("resolved evil.com today", "evil.com", ("domain", "fqdn")),
        ("ran C:/Windows/command.com today", "command.com", ("process", "image")),
        ("opened applet.cpl today", "applet.cpl", ("process", "image")),
        ("ran dropper.sh today", "dropper.sh", ("process", "image")),
        ("ran payload.elf today", "payload.elf", ("process", "image")),
    ],
)
def test_a_name_with_a_program_extension_is_typed_as_the_tag_menu_types_it(text, name, chip):
    """Regression: every `.com` name was a process chip, so `evil.com` was never a domain, and
    `.cpl`, `.sh`, `.elf` and `.bin` names were files or nothing: the extractor kept its own list of
    process extensions instead of the taxonomy's, which the tag menu uses."""
    found = extract_observables(text)

    assert [(f.type, f.subtype) for f in found if text[f.start : f.end] == name] == [chip]


@pytest.mark.regression
@pytest.mark.parametrize("relay", ["999.1.1.1", "010.1.1.1", "\N{ARABIC-INDIC DIGIT ONE}.1.1.1"])
def test_a_relay_that_is_no_valid_address_is_not_the_delivery_source(relay):
    """Regression: the relay address of a pasted email was taken as written, so a delivery event was
    suggested from `999.1.1.1`, which the event form then refuses."""
    mail = (
        f"Received: from mx ([{relay}]) by MAIL-01; Thu, 25 Sep 2026 08:41:10 +0000\n"
        "From: ap@invoice-settlement.example\nTo: r.chen@corp.example\n"
    )

    source = suggest_events(mail)[0]["source"]

    assert source == {"type": "domain", "value": "invoice-settlement.example"}


@pytest.mark.regression
def test_a_pasted_email_counts_toward_the_limit():
    """Regression: the delivery event of a pasted email was not counted until the next line event,
    so the suggestions could run one past the limit (51 where SPEC.md says at most 50)."""
    text = (
        "2026-09-25T09:00:00Z proxy src=WKS-FIN-07 dst=203.0.113.44\n"
        "From: ap@invoice-settlement.example\nTo: r.chen@corp.example\nDate: 2026-09-25T08:41:12Z\n"
        "2026-09-25T09:05:00Z proxy src=WKS-FIN-07 dst=203.0.113.45\n"
    )

    assert [s["kind"] for s in suggest_events(text, limit=2)] == ["connection", "delivery"]
