"""Security of files on disk: storage keys and built front-end paths stay inside their folder."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from bluemeld.app import create_app
from bluemeld.config import get_settings
from bluemeld.storage import LocalStorage

# Keys that name something outside the store, or the store's own folder.
ESCAPING_KEYS = [
    "../outside.bin",
    "org/../../outside.bin",
    "..\\outside.bin",
    "/etc/passwd",
    "C:/Windows/win.ini",
    "",
    ".",
]


@pytest.mark.regression
@pytest.mark.parametrize("method", ["put", "get", "exists", "delete"])
def test_local_storage_refuses_a_key_into_a_sibling_folder(tmp_path, method):
    """Regression: the key check compared path strings by prefix, so from a store in `objects` the
    key `../objects-old/x` (a sibling folder sharing the prefix) passed."""
    store = LocalStorage(tmp_path / "objects")
    args = ("../objects-old/x", b"data") if method == "put" else ("../objects-old/x",)

    with pytest.raises(ValueError):
        getattr(store, method)(*args)


@pytest.mark.unit
@pytest.mark.parametrize("key", ESCAPING_KEYS)
def test_local_storage_refuses_a_key_outside_the_store(tmp_path, key):
    store = LocalStorage(tmp_path / "objects")

    with pytest.raises(ValueError):
        store.put(key, b"data")


@pytest.mark.unit
def test_local_storage_keeps_a_nested_key(tmp_path):
    store = LocalStorage(tmp_path / "objects")

    store.put("org/ws/inv/obj_1", b"data")

    assert store.get("org/ws/inv/obj_1") == b"data"


@pytest.mark.unit
def test_local_storage_refuses_to_overwrite_an_object(tmp_path):
    store = LocalStorage(tmp_path / "objects")
    store.put("org/ws/inv/obj_1", b"one")

    with pytest.raises(FileExistsError):
        store.put("org/ws/inv/obj_1", b"two")

    assert store.get("org/ws/inv/obj_1") == b"one"


@pytest.fixture
def built_frontend(tmp_path, tmp_env, monkeypatch):
    """A built front end in `web/dist`, beside a folder `web/dist-private` that must never be served."""
    dist = tmp_path / "web" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>BlueMeld</title>", encoding="utf-8")
    private = tmp_path / "web" / "dist-private"
    private.mkdir()
    (private / "secret.txt").write_text("not for the web", encoding="utf-8")
    monkeypatch.setattr(get_settings(), "frontend_dist", dist)
    return TestClient(create_app(database_url=tmp_env["db_url"], run_worker=False))


@pytest.mark.regression
def test_the_front_end_never_serves_a_sibling_folder(built_frontend):
    """Regression: a built file's path was checked by string prefix, so `/../dist-private/…` (a
    folder beside `dist` whose name starts the same) was served."""
    r = built_frontend.get("/%2e%2e/dist-private/secret.txt")

    assert "not for the web" not in r.text
    assert r.text.startswith("<!doctype html>")
