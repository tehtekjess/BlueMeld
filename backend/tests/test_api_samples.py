"""The API still returns every field the frontend's recorded samples have (see api_samples.py).

A failure names the sample and the field paths that disappeared. If the change is intended,
update the pages that read those fields, then re-record with `python scripts/record_api_samples.py`."""

from __future__ import annotations

import json
from typing import Any

from bluemeld.firstrun.codes import issue_code

from api_samples import FIXTURES, SAMPLES, SETUP_SAMPLES, missing_fields, record, record_setup


def _missing(live: dict[str, Any]) -> dict[str, list[str]]:
    """The fields each recording has that the live answer lacks, by sample name."""
    problems = {}
    for name, body in live.items():
        path = FIXTURES / f"{name}.json"
        if not path.exists():
            continue
        gone = missing_fields(json.loads(path.read_text(encoding="utf-8")), body)
        if gone:
            problems[name] = gone
    return problems


def test_recordings_exist_for_every_sample():
    names = [name for name, _, _ in SAMPLES] + list(SETUP_SAMPLES)
    missing = [name for name in names if not (FIXTURES / f"{name}.json").exists()]
    assert not missing, f"Run `python scripts/record_api_samples.py` from backend/ to record: {missing}"


def test_live_api_still_has_every_recorded_field(demo, client_for):
    clients = {who: client_for(who) for who in {user for _, user, _ in SAMPLES}}
    problems = _missing(record(clients))
    assert not problems, f"The API no longer returns fields the frontend samples rely on: {problems}"


def test_live_setup_api_still_has_every_recorded_field(app, db):
    code = issue_code(db)
    db.commit()

    live = record_setup(app, code)

    assert sorted(live) == sorted(SETUP_SAMPLES)
    problems = _missing(live)
    assert not problems, f"The setup's API no longer returns fields the frontend samples rely on: {problems}"
