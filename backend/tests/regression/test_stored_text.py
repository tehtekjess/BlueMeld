"""Text the database can't hold: a value longer than its column, or text with the NUL character
(PostgreSQL stores neither). It is refused with a 422 that names the field, on SQLite as on
PostgreSQL, never a server error. The deep API fuzz run on PostgreSQL (test_api_fuzz.py) led here."""

from __future__ import annotations

import os
from typing import Any, NamedTuple

import pytest

from tenancy_walk import blue1_ids

ON_POSTGRES = pytest.mark.skipif(
    not os.environ.get("BLUEMELD_TEST_DATABASE_URL"), reason="SQLite stores NUL, so only PostgreSQL refuses a lookup"
)


@pytest.fixture
def ids(demo, db, client_for) -> dict[str, Any]:
    return blue1_ids(demo, db, client_for)


class Overflow(NamedTuple):
    """A request with one text field one character longer than its column holds."""

    who: str
    method: str
    url: str  # with ids from blue1_ids()
    body: dict[str, Any]
    field: str
    limit: int


TOO_LONG: dict[str, Overflow] = {
    "workspace name": Overflow("admin", "PATCH", "/v1/admin/workspaces/{ws_id}", {}, "name", 200),
    "API client name": Overflow("admin", "POST", "/v1/admin/api-clients", {"scopes": ["feed:read"]}, "name", 200),
    "ATT&CK version label": Overflow("admin", "PUT", "/v1/admin/organization", {}, "attack_version", 20),
    "board origin detail": Overflow(
        "lee", "POST", "/v1/workspaces/{ws_id}/investigations", {"title": "T"}, "origin_detail", 40
    ),
    "remediation target": Overflow("lee", "PATCH", "/v1/remediations/{rem_id}", {"text": "Patch"}, "target", 500),
}


@pytest.mark.parametrize("case", TOO_LONG.values(), ids=TOO_LONG.keys())
def test_text_longer_than_its_column_is_refused_with_the_fields_name(ids, client_for, case):
    """Regression: these values were stored whole on SQLite and answered 500 on PostgreSQL
    (StringDataRightTruncation)."""
    body = {**case.body, case.field: "x" * (case.limit + 1)}

    r = client_for(case.who).request(case.method, case.url.format(**ids), json=body)

    assert r.status_code == 422 and r.json()["detail"].endswith(f"can have at most {case.limit} characters")


def test_text_with_the_nul_character_is_refused_with_the_fields_name(ids, client_for):
    """Regression: a board summary with the NUL character answered 500 on PostgreSQL ("text fields
    cannot contain NUL")."""
    r = client_for("lee").patch(f"/v1/investigations/{ids['inv_id']}", json={"summary": "before\x00after"})

    assert r.status_code == 422 and r.json()["detail"] == 'The field "summary" cannot contain the NUL character'


@ON_POSTGRES
def test_a_lookup_by_text_with_the_nul_character_is_refused(ids, client_for):
    """Regression: looking boards up by a title with the NUL character answered 500 on PostgreSQL."""
    r = client_for("lee").post(f"/v1/workspaces/{ids['ws_id']}/investigations/deconflict", json={"title": "a\x00b"})

    assert r.status_code == 422
