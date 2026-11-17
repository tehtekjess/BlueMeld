"""The workspace's systems list reads columns, not ORM objects: every board page loads it, and with
1,000 systems it was the slowest read of the load test (DEV.md, "Load test")."""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Final

import pytest
from sqlalchemy import event

from bluemeld.environment.models import System
from bluemeld.observables.models import Observable

pytestmark = pytest.mark.regression

MACHINES: Final = 40


@contextmanager
def loaded_objects() -> Iterator[Counter[str]]:
    """How many System and Observable rows were loaded as ORM objects inside the block."""
    seen: Counter[str] = Counter()

    def note(target: Any, _context: object) -> None:
        seen[type(target).__name__] += 1

    for model in (System, Observable):
        event.listen(model, "load", note)
    try:
        yield seen
    finally:
        for model in (System, Observable):
            event.remove(model, "load", note)


def test_the_systems_list_loads_no_system_or_identifier_objects(demo, client_for):
    """Regression: the list loaded each system and each of its identifiers as an ORM object (about
    3,500 for 1,000 systems), 190 ms a read on an idle server and 1.2 s at the 95th percentile with
    fifty people on it."""
    lee, ws = client_for("lee"), demo["ws"]["blue-1"].id
    rows = "\n".join(f"LOAD-{n:03d},10.77.0.{n + 1},Server" for n in range(MACHINES))
    csv = f"hostname,ip,role\n{rows}\n".encode()
    lee.ok("post", f"/v1/workspaces/{ws}/environment/systems/import", files={"file": ("a.csv", csv, "text/csv")})

    with loaded_objects() as seen:
        listed = lee.ok("get", f"/v1/workspaces/{ws}/systems")

    assert sum(1 for s in listed if s["label"].startswith("LOAD-")) == MACHINES
    assert all(s["identifiers"] for s in listed if s["label"].startswith("LOAD-"))
    assert seen == Counter()
