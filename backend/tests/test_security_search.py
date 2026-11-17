"""Searches take people's text literally: `%` and `_` are characters to find, not SQL LIKE
wildcards that match anything."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import new_board
from small_org import SmallOrg


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def searched(org: SmallOrg) -> SmallOrg:
    """The team's two boards: "Beacon from WKS-OPS-11" (with observables and a T1071.001 TTP
    report) and "Invoice lure, 50% off"."""
    new_board(org.lead, org.ws_id)
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Invoice lure, 50% off"})
    return org


def _titles(rows: Any) -> list[str]:
    return sorted(r["title"] for r in rows)


@pytest.mark.regression
@pytest.mark.parametrize(
    ("who", "path"),
    [
        ("lead", "/v1/workspaces/{ws}/investigations?q={q}"),
        ("intel_lead", "/v1/intel/investigations?q={q}"),
    ],
    ids=["team boards", "intel boards"],
)
def test_a_title_search_for_a_percent_sign_finds_only_titles_with_one(searched, who, path):
    """Regression: the search text went into a LIKE pattern unescaped, so `%` matched every board."""
    client = getattr(searched, who)

    rows = client.ok("get", path.format(ws=searched.ws_id, q="%25"))

    assert _titles(rows) == ["Invoice lure, 50% off"]


@pytest.mark.regression
@pytest.mark.parametrize(
    ("who", "path"),
    [
        ("lead", "/v1/workspaces/{ws}/investigations?host=_"),
        ("lead", "/v1/workspaces/{ws}/observables?q=_"),
        ("lead", "/v1/workspaces/{ws}/systems?q=_"),
        ("lead", "/v1/techniques?q=_"),
        ("intel_lead", "/v1/intel/ttp-reports?q=_"),
        ("intel_lead", "/v1/intel/ttp-reports?attack_id=T_071"),
        ("lead", "/v1/workspaces/{ws}/ttp-reports?attack_id=T_071"),
        ("lead", "/v1/workspaces/{ws}/investigations?technique=T_071"),
    ],
    ids=[
        "boards by host",
        "observables",
        "systems",
        "techniques",
        "intel reports by title",
        "intel reports by technique",
        "team reports by technique",
        "boards by technique",
    ],
)
def test_an_underscore_matches_only_an_underscore(searched, who, path):
    """Regression: `_` in a search was a LIKE wildcard for any one character, so it matched
    every value (and `T_071` matched T1071's sub-techniques)."""
    client = getattr(searched, who)

    rows = client.ok("get", path.format(ws=searched.ws_id))

    assert rows == []


@pytest.mark.regression
def test_an_audit_action_prefix_is_literal(org):
    """Regression: the audit filter's prefix was a LIKE pattern, so `auth_login` matched `auth.login`."""
    org.lead.ok("get", "/v1/me")  # signs the lead in, which writes auth.login

    rows = org.admin.ok("get", "/v1/admin/audit?action=auth_login")

    assert rows == []


def test_an_audit_action_prefix_still_matches(org):
    org.lead.ok("get", "/v1/me")

    rows = org.admin.ok("get", "/v1/admin/audit?action=auth.")

    assert rows and all(r["action"].startswith("auth.") for r in rows)


@pytest.mark.regression
def test_an_actor_name_with_an_underscore_is_not_a_duplicate_of_one_with_a_hyphen(org):
    """Regression: the duplicate check matched names with ILIKE, so `_` stood for any character
    and "Lazarus_Group" was refused as a duplicate of "Lazarus-Group"."""
    org.intel_lead.ok("post", "/v1/threat-actors", json={"name": "Lazarus-Group"})

    r = org.intel_lead.post("/v1/threat-actors", json={"name": "Lazarus_Group"})

    assert r.status_code == 201


def test_an_actor_name_differing_only_in_case_is_a_duplicate(org):
    org.intel_lead.ok("post", "/v1/threat-actors", json={"name": "Lazarus Group"})

    r = org.intel_lead.post("/v1/threat-actors", json={"name": "LAZARUS GROUP"})

    assert r.status_code == 409
