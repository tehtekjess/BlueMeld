"""Listing an organization's stored objects and the date a lock lets one go (`LocalStorage.keys`,
`LocalStorage.locked_until`), which the purge (SPEC 4.25) deletes by and reports."""

from __future__ import annotations

from datetime import timedelta

import pytest

from bluemeld.db import utcnow
from bluemeld.storage import LocalStorage

pytestmark = pytest.mark.unit


def test_keys_lists_every_object_under_a_prefix_and_nothing_else(tmp_path):
    store = LocalStorage(tmp_path)
    for key in ("org_a/ws_1/board/obj_1", "org_a/org/uploads/obj_2", "org_b/ws_9/board/obj_3"):
        store.put(key, b"x")

    assert store.keys("org_a/") == ["org_a/org/uploads/obj_2", "org_a/ws_1/board/obj_1"]


def test_keys_stop_at_the_prefix_boundary(tmp_path):
    store = LocalStorage(tmp_path)
    store.put("org_a/obj", b"x")
    store.put("org_ab/obj", b"x")

    assert store.keys("org_a/") == ["org_a/obj"]


def test_keys_under_a_prefix_with_no_objects_is_empty(tmp_path):
    assert LocalStorage(tmp_path).keys("org_none/") == []


def test_keys_refuses_a_prefix_outside_the_store(tmp_path):
    with pytest.raises(ValueError):
        LocalStorage(tmp_path / "objects").keys("../")


def test_a_locked_object_says_until_when(tmp_path):
    store = LocalStorage(tmp_path, lock_days=30)
    store.put("org_a/obj", b"x")

    until = store.locked_until("org_a/obj")

    assert until is not None and utcnow() + timedelta(days=29) < until <= utcnow() + timedelta(days=30)


@pytest.mark.parametrize("lock_days", [0, 30], ids=["no-lock", "no-such-object"])
def test_nothing_locked_has_no_date(tmp_path, lock_days):
    store = LocalStorage(tmp_path, lock_days=lock_days)
    store.put("org_a/obj", b"x")

    key = "org_a/obj" if lock_days == 0 else "org_a/missing"
    assert store.locked_until(key) is None
