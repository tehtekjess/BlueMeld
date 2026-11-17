"""The golden vectors of a TTP report's core items (`core_item_vectors.json`), which the frontend's
step-by-step report reads to put each core gap in its step (frontend/src/investigator/board/ttp/steps.ts):
they are the backend's `CORE_ITEMS`, and the frontend's copy is byte-identical."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Final

import pytest

from bluemeld.ttp import form

pytestmark = pytest.mark.unit

HERE: Final = Path(__file__).resolve().parent
VECTORS_PATH: Final = HERE / "core_item_vectors.json"
FRONTEND_VECTORS_PATH: Final = (
    HERE.parents[1] / "frontend" / "src" / "investigator" / "board" / "ttp" / "core_item_vectors.json"
)
VECTORS: Final[dict[str, Any]] = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))


def test_the_vectors_list_every_core_item_and_the_field_its_gap_points_at():
    items = [{"code": code, "field": field} for code, (_text, field) in form.CORE_ITEMS.items()]

    assert VECTORS["items"] == items, f"update {VECTORS_PATH.name} from CORE_ITEMS and copy it to the frontend"


def test_the_vectors_name_the_core_gap_prefix():
    assert VECTORS["prefix"] == form.CORE_GAP_PREFIX
    assert all(item["code"].startswith(form.CORE_GAP_PREFIX) for item in VECTORS["items"])


def test_the_frontend_copy_of_the_core_item_vectors_is_identical():
    if not FRONTEND_VECTORS_PATH.exists():
        pytest.skip("frontend sources not present")

    assert FRONTEND_VECTORS_PATH.read_bytes() == VECTORS_PATH.read_bytes(), f"copy {VECTORS_PATH.name} to the frontend"
