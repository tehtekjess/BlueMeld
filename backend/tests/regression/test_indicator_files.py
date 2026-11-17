"""Indicator files (STIX 2.1 bundles and MISP events) whose JSON has an unexpected shape: defects
in `parse_iocs` that stay fixed. The API fuzz run (test_api_fuzz.py) led here."""

from __future__ import annotations

import io
import json
from typing import Any

import pytest

from bluemeld.integrations.iocs import parse_iocs

ADDRESS = {"type": "ipv4-addr", "value": "192.0.2.7"}
ADDRESS_ROW = ("ip", "192.0.2.7", "")
MISP_ADDRESS = {"type": "ip-src", "value": "192.0.2.7"}

# (a document, the rows read from it): what doesn't have the shape it should is skipped.
SHAPES: list[tuple[str, Any, list[tuple[str, str, str]]]] = [
    ("objects not a list", {"type": "bundle", "objects": 5}, []),
    ("an object that is not an object", {"type": "bundle", "objects": [1, ADDRESS]}, [ADDRESS_ROW]),
    ("an address without its value", {"type": "bundle", "objects": [{"type": "ipv4-addr"}, ADDRESS]}, [ADDRESS_ROW]),
    ("a value that is not text", {"type": "bundle", "objects": [{"type": "ipv4-addr", "value": 5}]}, []),
    ("a pattern that is not text", {"type": "bundle", "objects": [{"type": "indicator", "pattern": 5}]}, []),
    ("hashes not an object", {"type": "bundle", "objects": [{"type": "file", "hashes": ["abc"]}]}, []),
    ("a hash that is not text", {"type": "bundle", "objects": [{"type": "file", "hashes": {"MD5": 5}}]}, []),
    ("an event that is not an object", {"Event": "x"}, []),
    ("attributes not a list", {"Attribute": 5}, []),
    ("an attribute that is not an object", {"Attribute": [1, MISP_ADDRESS]}, [ADDRESS_ROW]),
    ("an attribute type that is not text", {"Attribute": [{"type": ["ip-src"], "value": "192.0.2.7"}]}, []),
    ("an attribute value that is not text", {"Attribute": [{"type": "ip-src", "value": 5}]}, []),
    ("a comment that is not text", {"Attribute": [{**MISP_ADDRESS, "comment": 5}]}, [ADDRESS_ROW]),
]


@pytest.mark.parametrize(("doc", "rows"), [s[1:] for s in SHAPES], ids=[s[0] for s in SHAPES])
def test_an_indicator_file_of_an_unexpected_shape_yields_only_well_formed_rows(doc, rows):
    """Regression: a STIX bundle or MISP event with a part of the wrong JSON type (objects not a
    list, an item not an object, a value not text, a missing value) raised, so both indicator
    imports answered 500."""
    assert parse_iocs(json.dumps(doc)) == rows


def _file(doc: Any) -> dict[str, Any]:
    return {"file": ("iocs.json", io.BytesIO(json.dumps(doc).encode()), "application/json")}


def test_a_workspace_imports_the_readable_indicators_of_an_odd_bundle(demo, client_for):
    """Regression: an IOC import whose bundle held an object that was not an object answered 500."""
    lee = client_for("lee")

    r = lee.post(
        f"/v1/workspaces/{demo['ws']['blue-1'].id}/observables/import",
        files=_file({"type": "bundle", "objects": [1, ADDRESS]}),
    )

    assert r.status_code == 200 and r.json()["parsed"] == 1


def test_a_bulletin_imports_the_readable_indicators_of_an_odd_event(demo, client_for):
    """Regression: a bulletin import whose MISP event had attributes that were not a list answered 500."""
    ian = client_for("ian")

    r = ian.post("/v1/bulletins/import", files=_file({"Event": {"Attribute": {"type": "ip-src"}}}))

    assert r.status_code == 201 and r.json()["indicators"] == 0
