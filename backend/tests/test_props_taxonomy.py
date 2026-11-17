"""Property-based tests of the observable taxonomy: the classifier, normalization and IP validation.

Hypothesis generates the selections: observable-shaped values, defanged and wrapped the way people
select them, and arbitrary text with the characters that trip up text handling. The browser runs
the same rules (frontend/src/shared/observables/classify.ts); `parity_vectors.json` records what the
backend gives for a fixed corpus, a test here checks the record is still true, and the frontend's
`classify.props.test.ts` checks the browser gives the same answers.
"""

from __future__ import annotations

import ipaddress
import json
from typing import Any, Final

import pytest
from hypothesis import assume, given, settings
from hypothesis import strategies as st

from bluemeld.observables import taxonomy as tx
from bluemeld.observables import validation

IpAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

FAST: Final = settings(deadline=None, max_examples=300, derandomize=True, database=None)
DEEP: Final = settings(deadline=None, max_examples=5000, derandomize=True, database=None)

# Characters that trip up text handling: whitespace that only one of Python and JavaScript counts
# as whitespace, case mappings that change a string's length, characters outside the BMP, quotes,
# separators, and the brackets of defanging.
TRICKY_CHARS: Final = (
    " \t\n\r\x0b\x0c\x1c\x1f\x85\xa0\u1680\u2028\u2029\u202f\u3000\ufeff\u200b"
    "\"'`,;:./\\@[](){}<>%-_=+?#"
    "aZ09İıßΣςﬁÅé\u0301שلم中😀𝔘"
)
TEXT: Final = st.text(st.one_of(st.sampled_from(TRICKY_CHARS), st.characters(codec="utf-8")), max_size=40)
TYPE_KEYS: Final = st.sampled_from([*tx.type_keys(), "x_unknown_custom"])

LABEL: Final = st.from_regex(r"[a-z0-9](?:[a-z0-9-]{0,8}[a-z0-9])?", fullmatch=True)
TLD: Final = st.sampled_from([*tx.taxonomy()["public_tlds"], *tx.taxonomy()["internal_tlds"]])
PATH_TEXT: Final = st.text(st.sampled_from("abcXYZ019-_.~%=&"), max_size=12)


@st.composite
def recased(draw: st.DrawFn, text: str) -> str:
    """`text` with some of its letters in upper case."""
    flips = draw(st.lists(st.booleans(), min_size=len(text), max_size=len(text)))
    return "".join(c.upper() if flip else c for c, flip in zip(text, flips))


@st.composite
def domains(draw: st.DrawFn) -> str:
    """A domain or internal FQDN, in lower case."""
    return ".".join([*draw(st.lists(LABEL, min_size=1, max_size=3)), draw(TLD)])


@st.composite
def urls(draw: st.DrawFn) -> str:
    """An http(s) or ftp URL with a lower-case scheme, and maybe a path, query and fragment."""
    scheme = draw(st.sampled_from(["http", "https", "ftp"]))
    host = draw(domains())
    port = draw(st.sampled_from(["", ":8080", ":443"]))
    path = draw(st.sampled_from(["", "/"])) + draw(PATH_TEXT)
    query = draw(st.sampled_from(["", "?"])) + draw(PATH_TEXT)
    return f"{scheme}://{host}{port}{path}{query}"


@st.composite
def emails(draw: st.DrawFn) -> str:
    """An email address."""
    return f"{draw(LABEL)}@{draw(domains())}"


IPV6_GROUPS: Final = 8
IPV6_GROUP_BITS: Final = 16


def _hex_groups(addr: ipaddress.IPv6Address) -> list[str]:
    """The eight groups of an IPv6 address, four hex digits each. (Python 3.13 writes an
    IPv4-mapped address with a dotted quad even in `exploded`.)"""
    n = int(addr)
    shifts = [IPV6_GROUP_BITS * (IPV6_GROUPS - 1 - i) for i in range(IPV6_GROUPS)]
    return [f"{(n >> shift) & 0xFFFF:04x}" for shift in shifts]


def _full_spelling(addr: IpAddress) -> str:
    """IPv4 as a dotted quad, IPv6 as eight groups of four hex digits."""
    return ":".join(_hex_groups(addr)) if isinstance(addr, ipaddress.IPv6Address) else str(addr)


OBSERVABLES: Final = st.one_of(
    domains(),
    urls(),
    emails(),
    st.ip_addresses(v=4).map(str),
    st.ip_addresses(v=6).map(_full_spelling),
)

# How a dot, an @, "://" and ":" are defanged; `http` and `ftp` at the start become `hxxp`, `fxp`.
DEFANGED: Final[dict[str, list[str]]] = {
    ".": [".", "[.]", "(.)", "{.}"],
    "@": ["@", "[@]", "(@)"],
    "://": ["://", "[://]"],
    ":": [":", "[:]"],
}


@st.composite
def defanged(draw: st.DrawFn, text: str) -> str:
    """`text` defanged the ways analysts write indicators, some marks left as they are."""
    head = text
    for plain, fanged in (("http", "hxxp"), ("ftp", "fxp")):
        if text.startswith(plain) and draw(st.booleans()):
            head = fanged + text.removeprefix(plain)
    out, i = [], 0
    while i < len(head):
        mark = next((m for m in DEFANGED if head.startswith(m, i)), None)
        out.append(draw(st.sampled_from(DEFANGED[mark])) if mark else head[i])
        i += len(mark) if mark else 1
    return "".join(out)


@st.composite
def wrapped(draw: st.DrawFn, text: str) -> str:
    """`text` as selected: maybe with quotes, spaces and a separator around it."""
    before = draw(st.sampled_from(["", " ", '"', "'", "`", '" "', " '", '\t"']))
    after = draw(st.sampled_from(["", " ", '"', "',", '";', '" ,', "`;,", ",\n"]))
    return f"{before}{text}{after}"


@st.composite
def selected_observables(draw: st.DrawFn) -> tuple[str, str]:
    """An observable, and the same defanged and selected with quotes and separators around it."""
    text = draw(OBSERVABLES)
    return text, draw(wrapped(draw(defanged(text))))


# ---- IP addresses and ranges ---------------------------------------------------------------

ADDRESSES: Final = st.one_of(
    st.ip_addresses(v=4),
    st.ip_addresses(v=6),
    st.ip_addresses(network="::ffff:0:0/96"),  # IPv4-mapped
    st.ip_addresses(network="::/112"),  # mostly zero groups
)


@st.composite
def ipv6_spellings(draw: st.DrawFn, addr: ipaddress.IPv6Address) -> str:
    """One of the ways to write `addr` in hex groups: full, without leading zeros, with any run of
    zero groups as "::", in any case."""
    groups = _hex_groups(addr)
    if draw(st.booleans()):
        groups = [g.lstrip("0") or "0" for g in groups]
    zero_runs = [
        (i, j)
        for i in range(len(groups))
        for j in range(i + 1, len(groups) + 1)
        if all(int(g, 16) == 0 for g in groups[i:j])
    ]
    compress = draw(st.booleans())
    if zero_runs and compress:
        i, j = draw(st.sampled_from(zero_runs))
        text = ":".join(groups[:i]) + "::" + ":".join(groups[j:])
    else:
        text = ":".join(groups)
    return draw(recased(text))


@st.composite
def spellings(draw: st.DrawFn, addr: IpAddress) -> str:
    """`addr` as a person may write it: IPv4 as a dotted quad, IPv6 in hex groups."""
    if isinstance(addr, ipaddress.IPv4Address):
        return str(addr)
    return draw(ipv6_spellings(addr))


SPELLED: Final = ADDRESSES.flatmap(lambda a: st.tuples(st.just(a), spellings(a)))


@st.composite
def ranges(draw: st.DrawFn) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, str]:
    """A CIDR range as typed (host bits allowed), and its network."""
    addr, text = draw(SPELLED)
    prefix = draw(st.integers(min_value=0, max_value=addr.max_prefixlen))
    return ipaddress.ip_network(f"{addr}/{prefix}", strict=False), f"{text}/{prefix}"


def _ipaddress_reads(text: str) -> bool:
    try:
        ipaddress.ip_network(text, strict=False)
    except ValueError:
        return False
    return True


def _plain_form(text: str) -> bool:
    """The forms `is_ip` is documented to read: no zone ID, no IPv4 inside IPv6, no netmask."""
    addr, sep, prefix = text.partition("/")
    return (
        "%" not in text and not (":" in addr and "." in addr) and (not sep or (prefix.isascii() and prefix.isdigit()))
    )


@st.composite
def ip_texts(draw: st.DrawFn) -> str:
    """An address or a range as typed."""
    _, text = draw(st.one_of(SPELLED, ranges()))
    return text


IP_LIKE: Final = st.one_of(st.text(st.sampled_from("0123456789abcdefABCDEF:./%x "), max_size=45), ip_texts())


@pytest.mark.unit
@FAST
@given(SPELLED)
def test_every_spelling_of_an_address_normalizes_to_one_valid_spelling(spelled):
    addr, text = spelled

    stored = tx.normalize("ip", text)

    assert validation.is_ip(text), text
    assert validation.is_ip(stored), (text, stored)
    assert ipaddress.ip_address(stored) == addr
    assert stored == tx.normalize("ip", _full_spelling(addr))
    assert tx.normalize("ip", stored) == stored


@pytest.mark.unit
@FAST
@given(ranges())
def test_every_range_normalizes_to_its_network(case):
    network, text = case

    stored = tx.normalize("ip", text)

    assert validation.is_ip(text), text
    assert validation.is_ip(stored), (text, stored)
    assert ipaddress.ip_network(stored) == network
    assert tx.normalize("ip", stored) == stored


@pytest.mark.unit
@FAST
@given(ip_texts())
def test_every_address_and_range_is_offered_as_an_ip(text):
    offered = [c for c in tx.classify(text) if c["type"] == "ip"]

    assert offered, text
    assert offered[0]["value"] == tx.normalize("ip", text)


@pytest.mark.unit
@FAST
@given(IP_LIKE)
def test_is_ip_accepts_only_what_ipaddress_reads(text):
    assert not validation.is_ip(text) or _ipaddress_reads(text)


@pytest.mark.unit
@FAST
@given(IP_LIKE)
def test_is_ip_accepts_every_plain_address_or_range_ipaddress_reads(text):
    assume(_plain_form(text))

    assert validation.is_ip(text) == _ipaddress_reads(text)


@pytest.mark.unit
@FAST
@given(st.one_of(TEXT, IP_LIKE.flatmap(wrapped)))
def test_an_ip_value_is_refused_exactly_when_it_is_no_ip_once_cleaned(text):
    problem = validation.invalid_value("ip", text)

    assert (problem is None) == validation.is_ip(tx.clean_selection(text))


# ---- normalization -------------------------------------------------------------------------


@pytest.mark.unit
@FAST
@given(TYPE_KEYS, st.one_of(TEXT, OBSERVABLES.flatmap(defanged).flatmap(wrapped)))
def test_normalizing_twice_changes_nothing(type_key, text):
    once = tx.normalize(type_key, text)

    assert tx.normalize(type_key, once) == once


@pytest.mark.unit
@FAST
@given(OBSERVABLES.flatmap(lambda text: st.tuples(st.just(text), defanged(text))))
def test_refanging_undoes_defanging(case):
    text, fanged = case

    assert tx.refang(fanged) == text


@pytest.mark.unit
@FAST
@given(TYPE_KEYS, selected_observables())
def test_a_defanged_and_quoted_value_is_stored_as_the_plain_value(type_key, case):
    text, selected = case

    assert tx.normalize(type_key, selected) == tx.normalize(type_key, text)


@pytest.mark.unit
@FAST
@given(urls().flatmap(recased))
def test_a_url_keeps_everything_but_its_scheme_and_host_as_written(url):
    scheme, _, rest = url.partition("://")
    host_end = min((i for i in (rest.find(c) for c in "/?#") if i >= 0), default=len(rest))

    stored = tx.normalize("url", url)

    assert stored == f"{scheme.lower()}://{rest[:host_end].lower()}{rest[host_end:]}"


# ---- the classifier ------------------------------------------------------------------------

BEFORE: Final = st.one_of(
    st.just(""),
    st.sampled_from(["ja3=", "host=", "md5: ", "From: ", 'subject="', "user=", "dport=", "upn="]),
    TEXT,
)


@pytest.mark.unit
@FAST
@given(st.one_of(TEXT, OBSERVABLES.flatmap(defanged).flatmap(wrapped)), BEFORE)
def test_the_classifier_ranks_best_first_with_each_value_normalized(selection, before):
    got = tx.classify(selection, before)

    assert [c["score"] for c in got] == sorted((c["score"] for c in got), reverse=True)
    assert all(c["value"] == tx.normalize(c["type"], selection) for c in got)
    assert tx.best(selection, before) == (got[0] if got else None)


@pytest.mark.unit
@FAST
@given(st.one_of(TEXT, OBSERVABLES.flatmap(wrapped)), TYPE_KEYS)
def test_ranking_one_type_keeps_that_types_scores(selection, type_key):
    everything = tx.classify(selection)

    only = tx.classify(selection, only_type=type_key)

    assert only == [c for c in everything if c["type"] == type_key]


@pytest.mark.unit
@pytest.mark.slow
@DEEP
@given(st.one_of(TEXT, OBSERVABLES.flatmap(defanged).flatmap(wrapped), IP_LIKE), TYPE_KEYS)
def test_deep_run_of_normalization_and_validation(text, type_key):
    """The properties above, on many more inputs (about a minute)."""
    once = tx.normalize(type_key, text)

    assert tx.normalize(type_key, once) == once
    assert not validation.is_ip(text) or _ipaddress_reads(text)
    assert all(c["value"] == tx.normalize(c["type"], text) for c in tx.classify(text))


# ---- defects these properties found ---------------------------------------------------------


@pytest.mark.regression
@pytest.mark.parametrize(
    ("value", "stored"),
    [
        ("::ffff:c000:280", "::ffff:c000:280"),
        ("0:0:0:0:0:FFFF:C000:0280", "::ffff:c000:280"),
        ("::ffff:0:0/96", "::ffff:0:0/96"),
        ("::ffff:a00:1/120", "::ffff:a00:0/120"),
    ],
)
def test_an_ipv4_mapped_address_is_stored_in_hex_groups(value, stored):
    """Regression: on Python 3.13 an IPv4-mapped address was stored as `::ffff:192.0.2.128`, a
    form `is_ip` refuses (and the browser wrote it in hex groups)."""
    assert tx.normalize("ip", value) == stored
    assert validation.is_ip(stored)


@pytest.mark.regression
@pytest.mark.parametrize("prefix", ["1" * 5000, "9" * 4301], ids=["5000-digits", "4301-digits"])
def test_a_prefix_too_long_to_read_is_no_ip(prefix):
    """Regression: `is_ip` raised ValueError on a prefix of more than 4,300 digits (Python's limit
    for reading a number), so an IOC import holding one failed with a server error."""
    value = f"10.4.2.5/{prefix}"

    assert not validation.is_ip(value)
    assert validation.invalid_value("ip", value) == f"{value} is not an IPv4 or IPv6 address, or a CIDR range"


@pytest.mark.regression
@pytest.mark.parametrize(
    ("selection", "cleaned"),
    [
        ('" "evil.com', "evil.com"),
        ("' 'evil.com' '", "evil.com"),
        ("evil[[.]]com", "evil.com"),
        ('"hxxps://evil[.]com/a"', "https://evil.com/a"),
        ("'fxp://files[.]example[.]com',", "ftp://files.example.com"),
    ],
)
def test_cleaning_a_selection_twice_changes_nothing(selection, cleaned):
    """Regression: `" "evil.com` kept a quote and `evil[[.]]com` a bracket after one cleaning,
    and a quoted `"hxxp://…"` was not refanged, so cleaning (and storing) again changed them."""
    assert tx.clean_selection(selection) == cleaned
    assert tx.clean_selection(cleaned) == cleaned


@pytest.mark.regression
def test_a_quoted_defanged_url_is_offered_as_a_url():
    """Regression: `"hxxps://evil[.]com/a"` (selected with its quotes, as in a JSON log) was not
    refanged, so the classifier offered no URL."""
    top = tx.classify('"hxxps://evil[.]com/a"')[0]

    assert (top["type"], top["value"]) == ("url", "https://evil.com/a")


@pytest.mark.regression
@pytest.mark.parametrize(
    ("url", "stored"),
    [
        ("HTTPS://Evil.COM?Q=A", "https://evil.com?Q=A"),
        ("http://EVIL.com#Frag", "http://evil.com#Frag"),
        ("HTTP://User:Pw@Evil.COM:8080/X", "http://User:Pw@evil.com:8080/X"),
    ],
    ids=["query", "fragment", "user-info"],
)
def test_a_url_lower_cases_only_its_scheme_and_host(url, stored):
    """Regression: a URL without a path had its query or fragment lower-cased with the host, and
    a URL's user info was lower-cased too (SPEC 4.3: the scheme and host only)."""
    assert tx.normalize("url", url) == stored


@pytest.mark.regression
@pytest.mark.parametrize(
    ("value", "stored"),
    [
        ("::1:2:3:4:5:6:7", "0:1:2:3:4:5:6:7"),
        ("1:2:3:4:5:6:7::", "1:2:3:4:5:6:7:0"),
        ("2001:DB8::/32", "2001:db8::/32"),
        ("2001:db8::1/64", "2001:db8::/64"),
    ],
)
def test_every_ipv6_address_and_range_is_offered_as_ipv6(value, stored):
    """Regression: an IPv6 address whose "::" stands for one group at either end, and every IPv6
    range, got no IP candidate, so a value stored without a subtype had none (and no STIX)."""
    top = tx.classify(value)[0]

    assert (top["type"], top["subtype"], top["value"]) == ("ip", "ipv6", stored)
    assert tx.detect_subtype("ip", value) == "ipv6"


# ---- the parity corpus ---------------------------------------------------------------------
# scripts/write_parity_vectors.py writes the corpus; the frontend checks the browser against it.

PARITY: Final[dict[str, Any]] = json.loads(tx.PARITY_PATH.read_text(encoding="utf-8"))
NORMALIZE_TYPES: Final[list[str]] = PARITY["normalize_types"]


def _case_id(case: dict[str, Any]) -> str:
    return ascii(case["text"])[:60]


def _classified(case: dict[str, Any]) -> list[list[str | int]]:
    """The classifier's candidates for a case, as the corpus writes them."""
    got = tx.classify(case["text"], case.get("before", ""), case.get("header", ""), known=case.get("known"))
    return [[f"{c['type']}.{c['subtype']}", c["score"], c["value"]] for c in got]


def _normalized(case: dict[str, Any]) -> list[str]:
    """The corpus's normalized values, which leave out (as null) the ones that are the cleaned
    selection."""
    return [case["clean"] if value is None else value for value in case["normalized"]]


@pytest.mark.unit
@pytest.mark.parametrize("case", PARITY["cases"], ids=_case_id)
def test_the_parity_corpus_records_what_the_backend_gives(case):
    """If this fails after a deliberate change, rewrite the corpus (scripts/write_parity_vectors.py)."""
    text = case["text"]

    assert tx.clean_selection(text) == case["clean"]
    assert tx.shape(case["clean"]) == case["shape"]
    assert tx.keyword_token(case.get("before", "")) == case["token"]
    assert _classified(case) == case["candidates"]
    assert [tx.normalize(t, text) for t in NORMALIZE_TYPES] == _normalized(case)
    assert validation.invalid_value("ip", text) == case["ip_problem"]
