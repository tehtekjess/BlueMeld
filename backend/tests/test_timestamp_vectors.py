"""The golden vectors of timestamps in pasted text (`timestamp_vectors.json`): whether the backend's finder
(boards/timestamps.py) reads a time in each line. The frontend's hint (`hasTimestamp` in
frontend/src/investigator/data.ts) runs the same file against its own column, and its copy is byte-identical."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Final

import pytest

from bluemeld.boards.timestamps import extract_times

pytestmark = pytest.mark.unit

HERE: Final = Path(__file__).resolve().parent
VECTORS_PATH: Final = HERE / "timestamp_vectors.json"
FRONTEND_VECTORS_PATH: Final = HERE.parents[1] / "frontend" / "src" / "investigator" / "timestamp_vectors.json"
VECTORS: Final[list[dict[str, Any]]] = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))["cases"]

CASES: Final = [pytest.param(c, id=c["kind"]) for c in VECTORS]


@pytest.mark.parametrize("case", CASES)
def test_the_backend_reads_a_time_where_the_vectors_say(case):
    assert bool(extract_times(case["text"])) is case["backend"]


def test_the_frontend_copy_of_the_timestamp_vectors_is_identical():
    if not FRONTEND_VECTORS_PATH.exists():
        pytest.skip("frontend sources not present")

    assert FRONTEND_VECTORS_PATH.read_bytes() == VECTORS_PATH.read_bytes(), f"copy {VECTORS_PATH.name} to the frontend"
