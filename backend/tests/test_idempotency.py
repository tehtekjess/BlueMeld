"""Repeated and overlapping writes: a Forward or a Promote sent twice (a double click, a retry, or
two tabs) must not create a second version or a second COP system.

Back-to-back duplicates are refused by the checks: the second forward because the report has left
the Intel cell, and the second promote finds the system already linked. Two requests that overlap
both pass those checks before either writes, so the write holds the row (`core.locks`) and looks
again. The overlap tests hold both requests at the start of the write (a barrier around the
function the route calls, which then runs unchanged), so the interleaving is the same on every
run."""

from __future__ import annotations

from collections.abc import Callable
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest

from bluemeld.cop import curation
from bluemeld.reports import pipeline
from bluemeld.reports.pipeline.flow import DECIDED_MEANWHILE

from conftest import Demo, UserClient
from helpers import add_connection, at_once, held_together, new_board, outcomes, report_with_intel, tab, to_management

# The address one demo team already has on a system; a second team's connection to it makes the
# value a promote candidate.
SHARED_IP = "198.51.100.23"


def _promote_candidate(demo: Demo, client_for: Callable[[str], UserClient]) -> Any:
    """A value two teams' unlinked systems share (the Intel cell's promote candidate)."""
    bob, ivy = client_for("bob"), client_for("ivy")
    board = bob.ok(
        "post", f"/v1/workspaces/{demo['ws']['blue-2'].id}/investigations", json={"title": "Beacon on blue-2"}
    )
    add_connection(bob, board["investigation"]["id"], "WKS-FIN-07", SHARED_IP)
    cands = ivy.ok("get", "/v1/cop/link-candidates")
    return next(c for c in cands if c["kind"] == "promote" and c["value"] == SHARED_IP)


def _promote_body(candidate: Any) -> dict[str, Any]:
    """What the COP screen's Promote sends: the first team's system, and the others to link to it."""
    first, *rest = candidate["systems"]
    return {"system_id": first["id"], "also_link": [s["id"] for s in rest]}


def test_a_repeated_forward_creates_no_second_version(demo, client_for):
    """A second Forward after the first has gone through (a double click or a retry) leaves the
    report with the one version the first created."""
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    first = to_management(lee, ian, tid)

    ian.post(f"/v1/intel/ttp-reports/{tid}/forward")

    assert [v["id"] for v in ian.ok("get", f"/v1/ttp-reports/{tid}/versions")] == [first["id"]]


def test_a_repeated_forward_is_refused(demo, client_for):
    """The second Forward is refused: the report is with Management now, not the Intel cell."""
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    to_management(lee, ian, tid)

    again = ian.post(f"/v1/intel/ttp-reports/{tid}/forward")

    assert (again.status_code, again.json()["detail"]) == (HTTPStatus.CONFLICT, "The report is not with the Intel cell")


@pytest.mark.regression
def test_overlapping_forwards_make_one_version_and_refuse_the_other(app, demo, client_for, monkeypatch):
    """Two Forwards sent at once (two tabs): one version, and the other request is refused with
    409 and says why.

    Regression: both passed the Intel-stage check; the second failed on the version number's
    unique constraint (500) or made a second version."""
    ian = client_for("ian")
    tid = report_with_intel(client_for("lee"), ian, demo["ws"]["blue-1"].id)
    tabs = [tab(app, ian), tab(app, ian)]

    with held_together(monkeypatch, [(pipeline, "forward")], len(tabs)):
        responses = at_once([partial(c.post, f"/v1/intel/ttp-reports/{tid}/forward") for c in tabs])

    assert len(ian.ok("get", f"/v1/ttp-reports/{tid}/versions")) == 1
    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, DECIDED_MEANWHILE)]


def test_a_repeated_promote_reuses_the_cop_system(demo, client_for):
    """A second Promote of the same value (a double click or a retry) answers with the COP system
    the first created, and makes no other."""
    ivy = client_for("ivy")
    body = _promote_body(_promote_candidate(demo, client_for))
    first = ivy.ok("post", "/v1/cop/links", json=body)
    count = len(ivy.ok("get", "/v1/cop/systems"))

    again = ivy.ok("post", "/v1/cop/links", json=body)

    assert again["cop_system_id"] == first["cop_system_id"]
    assert len(ivy.ok("get", "/v1/cop/systems")) == count


@pytest.mark.regression
def test_overlapping_promotes_make_one_cop_system(app, demo, client_for, monkeypatch):
    """Two Promotes of the same value sent at once (two tabs) make one COP system, and both
    requests answer with it.

    Regression: both found the team's system unlinked and each created a COP system, leaving the
    first one orphaned (on PostgreSQL the second failed with a 500 on the identifier's unique key)."""
    ivy = client_for("ivy")
    body = _promote_body(_promote_candidate(demo, client_for))
    before = len(ivy.ok("get", "/v1/cop/systems"))
    tabs = [tab(app, ivy), tab(app, ivy)]

    with held_together(monkeypatch, [(curation, "promote")], len(tabs)):
        responses = at_once([partial(c.post, "/v1/cop/links", json=body) for c in tabs])

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    assert len(ivy.ok("get", "/v1/cop/systems")) == before + 1
    assert len({r.json()["cop_system_id"] for r in responses}) == 1
