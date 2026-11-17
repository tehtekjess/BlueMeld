"""The API still returns every field the frontend's recorded samples have (see api_samples.py).

A failure names the sample and the field paths that disappeared. If the change is intended,
update the pages that read those fields, then re-record with `python scripts/record_api_samples.py`."""

from __future__ import annotations

import json

from api_samples import FIXTURES, SAMPLES, missing_fields, record


def test_recordings_exist_for_every_sample():
    missing = [name for name, _, _ in SAMPLES if not (FIXTURES / f"{name}.json").exists()]
    assert not missing, f"Run `python scripts/record_api_samples.py` from backend/ to record: {missing}"


def test_live_api_still_has_every_recorded_field(demo, client_for):
    clients = {who: client_for(who) for who in {user for _, user, _ in SAMPLES}}
    live = record(clients)
    problems = {}
    for name, body in live.items():
        path = FIXTURES / f"{name}.json"
        if not path.exists():
            continue
        gone = missing_fields(json.loads(path.read_text(encoding="utf-8")), body)
        if gone:
            problems[name] = gone
    assert not problems, f"The API no longer returns fields the frontend samples rely on: {problems}"
