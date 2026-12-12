"""The fuzzing kit's own rules (`fuzz_kit.py`): which values of an ID field it draws from the demo's objects, and
which it leaves as Schemathesis made them."""

from __future__ import annotations

import pytest
from hypothesis import find, given
from hypothesis import strategies as st

from fuzz_kit import pick_id

pytestmark = pytest.mark.unit

POOL = ("phy_01M9KT71D1PEM057E7RN814PPH", "phy_01M9KT71D1PEM057E7RN814PPJ")


@given(st.data())
def test_an_empty_id_is_left_as_made_since_it_is_invalid_on_purpose(data):
    """An empty ID breaks the field's least length, so Schemathesis expects it refused. Drawn from the demo instead,
    the request would be valid, and its 200 read as invalid input accepted."""
    assert data.draw(pick_id(POOL, "")) == ""


@given(st.data())
def test_an_id_of_another_type_is_left_as_made(data):
    assert data.draw(pick_id(POOL, 7)) == 7


@pytest.mark.parametrize("demo_id", POOL)
def test_text_in_an_id_field_may_be_drawn_from_the_demo(demo_id):
    assert find(pick_id(POOL, "anything"), lambda value: value == demo_id) == demo_id
