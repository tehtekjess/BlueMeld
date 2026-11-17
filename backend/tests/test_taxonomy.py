"""Observable taxonomy and the selection classifier. The same golden vectors run in
vitest against frontend/src/shared/observables/classify.ts."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from bluemeld.observables import taxonomy as tx
from bluemeld.observables import validation

pytestmark = pytest.mark.unit

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src" / "shared" / "observables"
VECTORS = json.loads(tx.VECTORS_PATH.read_text(encoding="utf-8"))
MD5 = "d41d8cd98f00b204e9800998ecf8427e"


@pytest.mark.parametrize(
    "v", VECTORS, ids=[f"{v['text']!r}{' after ' + repr(v['before']) if v.get('before') else ''}" for v in VECTORS]
)
def test_golden_vectors(v):
    got = tx.classify(
        v["text"],
        v.get("before", ""),
        v.get("header", ""),
        known=v.get("known"),
        recent=v.get("recent"),
        internal_domains=v.get("internal_domains", ()),
    )
    top = f"{got[0]['type']}.{got[0]['subtype']}" if got else None
    assert top == v["top"], [(g["type"], g["subtype"], g["score"]) for g in got[:5]]
    if v.get("value"):
        assert got[0]["value"] == v["value"]
    if v.get("order"):
        assert [f"{g['type']}.{g['subtype']}" for g in got][: len(v["order"])] == v["order"]
    if "internal_name" in v:
        assert tx.is_internal_name(v["text"], v.get("internal_domains", ())) is v["internal_name"]


@pytest.mark.parametrize("name", ["taxonomy.json", "classifier_vectors.json", "parity_vectors.json"])
def test_frontend_copy_is_identical(name):
    if not FRONTEND.exists():
        pytest.skip("frontend sources not present")
    assert (FRONTEND / name).read_bytes() == (
        tx.HERE / name
    ).read_bytes(), f"copy backend/bluemeld/observables/{name} to {FRONTEND}"


def test_taxonomy_is_consistent():
    t = tx.taxonomy()
    groups = {g["key"] for g in t["groups"]}
    seen = set()
    for ty in t["types"]:
        assert ty["group"] in groups, ty["key"]
        assert ty["key"] not in seen
        seen.add(ty["key"])
        assert ty["subtypes"], ty["key"]
        for st in ty["subtypes"]:
            for p in st["patterns"]:
                assert "(?P" not in p["re"] and "(?i" not in p["re"] and "\\w" not in p["re"], (ty["key"], st["key"])
    assert {"address", "name", "hash", "web", "email", "path", "command", "time"} <= groups
    assert set(tx.subtypes("hash")) >= {"md5", "sha256", "ja3", "ja4"}
    assert set(tx.subtypes("ip")) >= {"ipv4", "ipv6"}


@pytest.mark.parametrize("escape", ["\\d", "\\D", "\\S", "\\W", "\\b", "\\B"])
def test_patterns_use_no_escape_the_two_engines_read_differently(escape):
    """Python reads these as Unicode classes and JavaScript as ASCII ones. (`\\s` is allowed: the
    browser reads it as Python does, `selection.withPythonSpaces`.)"""
    patterns = [p["re"] for t in tx.taxonomy()["types"] for st in t["subtypes"] for p in st["patterns"]]

    assert not [p for p in patterns if escape in p]


def test_detect_subtype_and_mapping():
    assert tx.detect_subtype("hash", "d41d8cd98f00b204e9800998ecf8427e", before="ja3=") == "ja3"
    assert tx.detect_subtype("hash", "d41d8cd98f00b204e9800998ecf8427e") == "md5"
    assert tx.detect_subtype("ip", "2001:db8::1") == "ipv6"
    assert tx.misp_type("hash", "ja3") == "ja3-fingerprint-md5"
    assert tx.stix_path("ip", "ipv4") == {"sco": "ipv4-addr", "path": "value"}
    assert tx.ioc_candidate("ip", "203.0.113.44") and not tx.ioc_candidate("ip", "10.4.2.17")
    assert not tx.storable("timestamp") and tx.storable("ip")


# The same cases as the KD-49 regression test in frontend/src/shared/observables/normalize.test.ts.
@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("2001:DB8:0:0::1/64", "2001:db8::/64"),
        ("2001:db8:0:1:ffff::1/56", "2001:db8::/56"),
        ("2001:db8:abcd:12ff::/62", "2001:db8:abcd:12fc::/62"),
        ("2001:db8::1/128", "2001:db8::1/128"),
        ("2001:db8::1/0", "::/0"),
        ("2001:db8::1/129", "2001:db8::1/129"),
        ("2001:db8::1/x", "2001:db8::1/x"),
        ("10.4.2.5/", "10.4.2.5/"),
        ("10.4.2.5/24/8", "10.4.2.5/24/8"),
        ("10.4.2.5/+8", "10.4.2.5/+8"),
        ("10.4.2.5/ 24", "10.4.2.5/ 24"),
        ("10.4.2.5/024", "10.4.2.0/24"),
    ],
)
def test_normalize_reduces_a_range_to_its_network(value: str, expected: str) -> None:
    """An IP range is stored as its network; a value that is no range is kept, in lower case."""
    assert tx.normalize("ip", value) == expected


# The same forms as the IP validity test in frontend/src/shared/observables/normalize.test.ts.
@pytest.mark.parametrize(
    "value",
    [
        "10.4.2.17",
        "0.0.0.0",
        "255.255.255.255",
        "10.4.2.0/24",
        "10.4.2.7/24",
        "10.4.2.5/024",
        "10.4.2.0/0",
        "10.4.2.7/32",
        "2001:db8::1",
        "2001:DB8::1",
        "2001:0db8:0000:0000:0000:0000:0000:0001",
        "::",
        "::1",
        "1::",
        "1:2:3:4:5:6:7::",
        "::2:3:4:5:6:7:8",
        "2001:db8::/32",
        "2001:db8::1/64",
        "2001:db8::1/128",
    ],
)
def test_an_ip_is_an_address_or_a_cidr_range(value: str) -> None:
    assert validation.is_ip(value)


@pytest.mark.parametrize(
    "value",
    [
        "10.4.2.300",
        "10.4.2",
        "10.4.2.1.5",
        "010.4.2.1",
        "10.4.2.-1",
        "10.4.2.0/33",
        "10.4.2.0/",
        "10.4.2.0/24/8",
        "10.4.2.0/+8",
        "10.4.2.0/ 24",
        "10.4.2.0/255.255.255.0",
        "2001:db8::1::1",
        "2001:db8:1",
        "1:2:3:4:5:6:7:8:9",
        "1:2:3:4:5:6:7:8::",
        "12345::1",
        "2001:db8::g",
        ":1::2",
        "1::2:",
        "2001:db8::/129",
        "fe80::1%eth0",
        "::ffff:10.0.0.1",
        "evil.com",
        "",
    ],
)
def test_anything_else_is_not_an_ip(value: str) -> None:
    assert not validation.is_ip(value)


@pytest.mark.parametrize(
    ("type_key", "value", "problem"),
    [
        ("ip", ' "10.4.2.300", ', "10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range"),
        ("ip", "10[.]4[.]2[.]17", None),
        ("domain", "10.4.2.300", None),
        ("no_such_type", "10.4.2.300", None),
    ],
    ids=["ip-cleaned-first", "ip-defanged", "other-types-take-any-text", "unknown-type"],
)
def test_only_ip_values_are_checked_and_after_cleaning(type_key: str, value: str, problem: str | None) -> None:
    assert validation.invalid_value(type_key, value) == problem


def test_only_addresses_names_and_domains_name_a_system():
    keys = [t["key"] for t in tx.taxonomy()["types"]]

    assert {k for k in keys if tx.identifies_system(k)} == {"ip", "mac", "host", "domain"}


@pytest.mark.parametrize(
    ("type_key", "value", "stored"),
    [
        ("hash", "D41D8CD98F00B204E9800998ECF8427E", "d41d8cd98f00b204e9800998ecf8427e"),
        ("email", "A.B@Corp.Example", "a.b@corp.example"),
        ("process", "PowerShell.EXE", "powershell.exe"),
        ("asn", "as13335", "AS13335"),
        ("cve", "cve-2024-1234", "CVE-2024-1234"),
        ("mac", "00-1A-2B-3C-4D-5E", "00:1a:2b:3c:4d:5e"),
    ],
    ids=["hash", "email", "process", "asn", "cve", "mac"],
)
def test_each_type_is_cased_by_its_rule(type_key, value, stored):
    assert tx.normalize(type_key, value) == stored


def _scores(text: str, **context: object) -> dict[str, int]:
    return {f"{c['type']}.{c['subtype']}": c["score"] for c in tx.classify(text, **context)}  # type: ignore[arg-type]


def test_a_column_header_keyword_adds_thirty():
    plain = _scores(MD5)

    under_md5 = _scores(MD5, header="md5")

    assert under_md5["hash.md5"] == plain["hash.md5"] + 30


@pytest.mark.parametrize(("uses", "bonus"), [(1, 10), (3, 30), (5, 30)])
def test_recent_use_adds_ten_a_use_up_to_thirty(uses, bonus):
    plain = _scores(MD5)

    used = _scores(MD5, recent={tx.shape(MD5): {"hash.ja3": uses}})

    assert used["hash.ja3"] == plain["hash.ja3"] + bonus
