"""The organization's internal domains as rules (SPEC 3.11, 4.3, 4.5): the extractor, the classifier,
system name matching, and how the setting is kept. Through the API: test_internal_domains.py."""

from __future__ import annotations

import pytest

from bluemeld.boards.extractor import extract_observables
from bluemeld.boards.suggestions import suggest_events
from bluemeld.environment.matching import name_variants
from bluemeld.observables import taxonomy as tx
from bluemeld.observables.internal_names import InternalDomainsError, clean_internal_domains

pytestmark = pytest.mark.unit


def typed(text: str, internal_domains: tuple[str, ...] = ()) -> set[tuple[str, str | None, str]]:
    return {(f.type, f.subtype, f.value) for f in extract_observables(text, internal_domains=internal_domains)}


# ---- the organization's internal DNS suffixes ----------------------------------------------

INTERNAL = ("halcyon.test",)


def test_a_name_under_an_internal_domain_is_a_host():
    got = typed("smb to fs-port-03.halcyon.test", INTERNAL)

    assert ("host", "fqdn", "fs-port-03.halcyon.test") in got


def test_without_its_internal_domain_the_same_name_is_a_domain():
    got = typed("smb to fs-port-03.halcyon.test")

    assert ("domain", "fqdn", "fs-port-03.halcyon.test") in got


def test_the_internal_domain_itself_stays_a_domain():
    got = typed("joined halcyon.test", internal_domains=INTERNAL)

    assert ("domain", "fqdn", "halcyon.test") in got


def test_a_host_field_under_an_internal_domain_is_a_host_not_the_http_host():
    got = typed("proxy host=intranet.halcyon.test", internal_domains=INTERNAL)

    assert ("host", "fqdn", "intranet.halcyon.test") in got


def test_an_event_never_pairs_a_machine_with_its_own_fqdn():
    s = suggest_events(
        "2026-10-01T10:00:00Z FS-PORT-03 (fs-port-03.halcyon.test) wrote to 10.4.2.17", internal_domains=INTERNAL
    )

    assert s[0]["source"] == {"type": "host", "value": "FS-PORT-03"}
    assert s[0]["target"] == {"type": "ip", "value": "10.4.2.17"}


def test_the_classifier_ranks_a_name_under_an_internal_domain_a_host():
    assert tx.classify("fs-port-03.halcyon.test", internal_domains=INTERNAL)[0]["type"] == "host"
    assert tx.classify("fs-port-03.halcyon.test")[0]["type"] == "domain"


@pytest.mark.parametrize(
    ("value", "internal"),
    [("web01.corp.local", True), ("fs-port-03.halcyon.test", True), ("halcyon.test", False), ("evil.test", False)],
)
def test_a_name_is_internal_under_an_internal_tld_or_below_a_suffix(value, internal):
    assert tx.is_internal_name(value, INTERNAL) is internal


def test_a_short_name_matches_an_fqdn_under_an_internal_domain():
    assert ("host", "FS-PORT-03") in name_variants("domain", "fs-port-03.halcyon.test", INTERNAL)
    assert ("host", "FS-PORT-03") not in name_variants("domain", "fs-port-03.halcyon.test")


@pytest.mark.parametrize(
    ("given", "kept"),
    [
        ([" Halcyon.TEST. ", "halcyon.test", "corp.acme.com"], ["halcyon.test", "corp.acme.com"]),
        ([], []),
        (["", "  "], []),
        ([f"d{i}.test" for i in range(50)], [f"d{i}.test" for i in range(50)]),
    ],
    ids=["cleaned-and-once", "none", "blank-entries", "fifty"],
)
def test_internal_domains_are_kept_clean(given, kept):
    assert clean_internal_domains(given) == kept


@pytest.mark.parametrize(
    "given",
    ["halcyon.test", ["halcyon"], ["bad_name.test"], ["-x.test"], [f"d{i}.test" for i in range(51)], [1]],
    ids=["not-a-list", "one-label", "underscore", "leading-hyphen", "fifty-one", "not-text"],
)
def test_internal_domains_that_are_none_are_refused(given):
    with pytest.raises(InternalDomainsError):
        clean_internal_domains(given)
