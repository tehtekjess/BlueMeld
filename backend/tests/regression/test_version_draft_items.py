"""The Intel lead's version check, edited item by item (`PUT /intel/ttp-reports/{id}/version-draft`):
an event or evidence item of the wrong shape is refused with 422, never a server error, and a
flag is a flag. The API fuzz run (test_api_fuzz.py) led here."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from tenancy_walk import blue1_ids


@pytest.fixture
def draft(demo, db, client_for) -> tuple[UserClient, str, Any]:
    """The Intel lead, a TTP report of Blue team 1, and its version draft."""
    ttp_id = blue1_ids(demo, db, client_for)["ttp_id"]
    ian = client_for("ian")
    return ian, ttp_id, ian.ok("get", f"/v1/intel/ttp-reports/{ttp_id}/version-draft")


# (what is wrong, the list it is sent in, the item: an object, or a value sent in place of one)
ITEMS: list[tuple[str, str, Any]] = [
    ("an event id that is an object", "events", {"id": {"a": 1}}),
    ("an event id that is a list", "events", {"id": ["x"]}),
    ("an event that is not an object", "events", 5),
    ("a description that is a list", "events", {"description_management": ["x"]}),
    ("a description that is a number", "events", {"description_management": 5}),
    ("an evidence id that is an object", "evidence", {"id": {"a": 1}}),
    ("a visibility that is a list", "evidence", {"management_visible": [True]}),
]


@pytest.mark.parametrize(("kind", "item"), [i[1:] for i in ITEMS], ids=[i[0] for i in ITEMS])
def test_a_version_check_item_of_the_wrong_shape_is_refused(draft, kind, item):
    """Regression: an event or evidence item whose `id` was an object, or whose description was
    a list, answered 500; a description that was a number was stored as one; and any visibility
    that was not empty (a list, the text "no") turned the evidence visible."""
    ian, ttp_id, current = draft
    first = current[kind][0]["id"]
    sent = {"id": first, **item} if isinstance(item, dict) and "id" not in item else item

    r = ian.put(f"/v1/intel/ttp-reports/{ttp_id}/version-draft", json={kind: [sent]})

    assert r.status_code == 422
    assert ian.ok("get", f"/v1/intel/ttp-reports/{ttp_id}/version-draft")[kind] == current[kind]


def test_a_visibility_written_as_no_hides_the_evidence(draft):
    """Regression: the text "no" turned the evidence visible."""
    ian, ttp_id, current = draft
    ev_id = current["evidence"][0]["id"]
    url = f"/v1/intel/ttp-reports/{ttp_id}/version-draft"
    ian.ok("put", url, json={"evidence": [{"id": ev_id, "management_visible": True}]})

    ian.ok("put", url, json={"evidence": [{"id": ev_id, "management_visible": "no"}]})

    assert next(e for e in ian.ok("get", url)["evidence"] if e["id"] == ev_id)["management_visible"] is False
