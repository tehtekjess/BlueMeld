"""Replays and COP releases stored before subnets had a band (0012_subnet_band) carry only `is_blue`.
The API answers with a `band` on every subnet all the same (regression: on an upgraded database
those documents were served as stored, without the `band` the frontend samples and integrations
read)."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from typing import Any

import pytest
from sqlalchemy import select

from api_samples import discover
from map_layout_kit import STORED, Stored

pytestmark = pytest.mark.regression


def _subnets(doc: Any) -> Iterator[dict[str, Any]]:
    """Every subnet in a replay document or COP snapshot, at any depth."""
    if isinstance(doc, dict):
        for key, value in doc.items():
            if key == "subnets" and isinstance(value, list):
                yield from (s for s in value if isinstance(s, dict))
            else:
                yield from _subnets(value)
    elif isinstance(doc, list):
        for item in doc:
            yield from _subnets(item)


def _as_before_0012(doc: Any) -> Any:
    """The document as a release before 0012 stored it: each subnet's `is_blue`, no `band`."""
    if isinstance(doc, dict):
        out = {k: _as_before_0012(v) for k, v in doc.items() if k != "band" or "cidr" not in doc}
        if "cidr" in doc:
            out["is_blue"] = doc.get("band", "blue") == "blue"
        return out
    if isinstance(doc, list):
        return [_as_before_0012(item) for item in doc]
    return doc


@pytest.fixture
def ids(demo, client_for) -> dict[str, str]:
    return discover({who: client_for(who) for who in ("lee", "ian")})


def _age(db, row: Any, attr: str) -> None:
    setattr(row, attr, _as_before_0012(getattr(row, attr)))
    db.commit()


@pytest.mark.parametrize("stored", STORED, ids=lambda s: s.path)
def test_a_document_stored_before_subnets_had_a_band_is_served_with_one(
    db, client_for: Callable[[str], Any], ids, stored: Stored
):
    row = db.scalars(select(stored.model).where(stored.model.id == ids[stored.key])).one()
    _age(db, row, stored.attr)
    assert not any("band" in s for s in _subnets(getattr(row, stored.attr)))

    body = client_for(stored.who).ok("get", stored.path.format(id=ids[stored.key]))

    subnets = list(_subnets(body))
    assert subnets, "the demo document has subnets"
    assert all(s["band"] == ("blue" if s["is_blue"] else "grey") for s in subnets)
