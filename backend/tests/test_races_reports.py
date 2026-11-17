"""Two people deciding on one TTP report or version at the same instant, filling its form at the
same instant, and numbers taken as `max + 1` (versions, brief versions, COP releases).

Each test holds the requests together just past their own checks (`helpers.held_together`), then
lets them run at once in threads of their own: the interleaving that loses an update when nothing
holds the row. Exactly one decision wins; the other is refused with a 4xx that says why, and the
stored state is the winner's. Numbered things both go through, with their own numbers.
"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus

import pytest

from bluemeld.boards import merge
from bluemeld.cop import releases
from bluemeld.core.unique import SAVED_MEANWHILE
from bluemeld.db import is_postgres
from bluemeld.reports import pipeline
from bluemeld.reports.pipeline import decisions
from bluemeld.reports.pipeline.flow import DECIDED_MEANWHILE
from bluemeld.ttp import briefs
from bluemeld.ttp import service as ttp_service

from helpers import at_once, held_together, new_board, outbox, outcomes, report_with_intel, tab, to_management, winner

pytestmark = pytest.mark.regression


def test_a_return_and_a_forward_at_the_same_instant_one_decides(app, demo, client_for, monkeypatch):
    """Regression: an analyst's Return and the Intel lead's Forward at the same instant both went
    through: the report was with Management, with a version, and returned to the team at once."""
    ivy, ian = client_for("ivy"), client_for("ian")
    tid = report_with_intel(client_for("lee"), ian, demo["ws"]["blue-1"].id)
    sends = [
        partial(tab(app, ivy).post, f"/v1/intel/ttp-reports/{tid}/return", json={"feedback": "Name the interval."}),
        partial(tab(app, ian).post, f"/v1/intel/ttp-reports/{tid}/forward"),
    ]

    with held_together(monkeypatch, [(pipeline, "return_ttp"), (pipeline, "forward")], len(sends)):
        responses = at_once(sends)

    decided = winner(responses, ["return", "forward"])
    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, DECIDED_MEANWHILE)]
    report = ian.ok("get", f"/v1/ttp-reports/{tid}")
    versions = ian.ok("get", f"/v1/ttp-reports/{tid}/versions")
    assert (report["status"], len(versions)) == {"return": ("returned", 0), "forward": ("with_management", 1)}[decided]


def test_a_hold_and_a_return_at_the_same_instant_leave_the_report_returned(app, demo, client_for, monkeypatch):
    """Regression: a hold landing just after a return marked the returned report held, so the
    team's report showed as held by the Intel cell. A hold that lands first is fine: the return
    then takes the report off hold, as it does one after the other."""
    ivy, ian = client_for("ivy"), client_for("ian")
    tid = report_with_intel(client_for("lee"), ian, demo["ws"]["blue-1"].id)
    sends = [
        partial(tab(app, ivy).post, f"/v1/intel/ttp-reports/{tid}/return", json={"feedback": "Name the interval."}),
        partial(tab(app, ian).post, f"/v1/intel/ttp-reports/{tid}/hold", json={"held": True, "note": "DNS logs"}),
    ]

    with held_together(monkeypatch, [(pipeline, "return_ttp"), (pipeline, "hold")], len(sends)):
        responses = at_once(sends)

    returned, held = outcomes(responses)
    assert returned == (HTTPStatus.OK, None)
    assert held in {(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, DECIDED_MEANWHILE)}
    report = ian.ok("get", f"/v1/ttp-reports/{tid}")
    assert (report["status"], report["held"]) == ("returned", False)


def test_two_submits_at_the_same_instant_enter_review_once(app, db, demo, client_for, monkeypatch):
    """Regression: a double click on Submit opened two reviews of the first stage, and told the
    board and the outbox twice."""
    lee = client_for("lee")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    tabs = [tab(app, lee), tab(app, lee)]

    with held_together(monkeypatch, [(pipeline, "submit")], len(tabs)):
        responses = at_once([partial(c.post, f"/v1/ttp-reports/{tid}/submit") for c in tabs])

    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, "Only a draft or returned TTP report can be submitted"),
    ]
    submitted = [e for e in outbox(db, "ttp_report.submitted") if e.payload["ttp_report"]["id"] == tid]
    assert len(submitted) == 1


def test_management_accept_and_return_at_the_same_instant_one_decides(app, demo, client_for, monkeypatch):
    """Regression: two people in Management deciding one version at the same instant both went
    through: the version was accepted, then returned, and the report sat returned with an
    accepted version."""
    lee, mara = client_for("lee"), client_for("mara")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    vid = to_management(lee, client_for("ian"), tid)["id"]
    sends = [
        partial(tab(app, mara).post, f"/v1/management/versions/{vid}/accept"),
        partial(
            tab(app, client_for("casey")).post, f"/v1/management/versions/{vid}/return", json={"feedback": "Hosts?"}
        ),
    ]

    with held_together(monkeypatch, [(pipeline, "management_accept"), (pipeline, "management_return")], len(sends)):
        responses = at_once(sends)

    decided = winner(responses, ["accepted", "returned"])
    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, "This version is not awaiting a decision"),
    ]
    version = mara.ok("get", f"/v1/management/versions/{vid}")
    report = lee.ok("get", f"/v1/ttp-reports/{tid}")
    assert (version["state"], report["status"]) == (decided, decided)


def test_two_template_fields_filled_at_the_same_instant_are_both_kept(app, demo, client_for, monkeypatch):
    """Regression: a report's template values are one JSON column; two people filling different
    fields at the same instant each wrote back the values as they had read them plus their own, so
    the field saved first was lost."""
    lee, alice = client_for("lee"), client_for("alice")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"]
    tid = lee.ok("post", f"/v1/investigations/{board}/ttp-reports", json={"attack_id": "T1048"})["id"]
    sends = [
        partial(tab(app, lee).patch, f"/v1/ttp-reports/{tid}", json={"template_values": {"bytes": 52000000}}),
        partial(tab(app, alice).patch, f"/v1/ttp-reports/{tid}", json={"template_values": {"protocol": "DNS"}}),
    ]

    with held_together(monkeypatch, [(ttp_service, "update")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    assert lee.ok("get", f"/v1/ttp-reports/{tid}")["template_values"] == {"bytes": 52000000, "protocol": "DNS"}


def test_two_cop_releases_at_the_same_instant_get_their_own_numbers(app, demo, client_for, monkeypatch):
    """Regression: two COP releases published at the same instant took the same number (the second
    failed with a 500 on the organization's unique release number), or both brought in the same
    red infrastructure (the second failed with a 409 naming a COP system it had not seen)."""
    ian = client_for("ian")
    before = [r["number"] for r in ian.ok("get", "/v1/cop/releases")]
    body = {"layers": ["baseline", "red_infra"], "workspace_ids": [demo["ws"]["blue-1"].id]}
    tabs = [tab(app, ian), tab(app, ian)]

    with held_together(monkeypatch, [(releases, "release")], len(tabs)):
        responses = at_once([partial(c.post, "/v1/intel/cop/releases", json=body) for c in tabs])

    assert [r.status_code for r in responses] == [HTTPStatus.CREATED, HTTPStatus.CREATED]
    top = max(before, default=0)
    assert sorted(r.json()["number"] for r in responses) == [top + 1, top + 2]


def test_two_brief_versions_published_at_the_same_instant_get_their_own_numbers(app, demo, client_for, monkeypatch):
    """Regression: an actor brief published twice at the same instant took the same version
    number, and the second failed with a 500 on the actor's unique version number."""
    ian = client_for("ian")
    actor = next(a for a in ian.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    url = f"/v1/intel/threat-actors/{actor['id']}/brief/publish"
    before = [v["number"] for v in ian.ok("get", f"/v1/threat-actors/{actor['id']}")["brief_versions"]]
    tabs = [tab(app, ian), tab(app, ian)]

    with held_together(monkeypatch, [(briefs, "publish_brief")], len(tabs)):
        responses = at_once([partial(c.post, url, json={"change_note": "Adds the exfiltration report."}) for c in tabs])

    assert [r.status_code for r in responses] == [HTTPStatus.CREATED, HTTPStatus.CREATED]
    assert sorted(r.json()["number"] for r in responses) == [max(before) + 1, max(before) + 2]


def test_a_forward_and_a_merge_of_its_board_that_deadlock_lose_cleanly(app, db, demo, client_for, monkeypatch):
    """Regression: a forward holds its report and then touches the board; a merge holds the board
    and then moves the report. At the same instant each waits for the other, and PostgreSQL ends
    the deadlock by aborting one of them, which answered 500 instead of a 409 that says to try
    again. PostgreSQL only: SQLite has one writer at a time, so it cannot deadlock."""
    if not is_postgres(db):
        pytest.skip("needs PostgreSQL: SQLite has one writer at a time")
    lee, ian = client_for("lee"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    tid = report_with_intel(lee, ian, ws)
    board = lee.ok("get", f"/v1/ttp-reports/{tid}")["investigation_id"]
    other = new_board(lee, ws, title="Same beacon", complete=False)["id"]
    sends = [
        partial(tab(app, ian).post, f"/v1/intel/ttp-reports/{tid}/forward"),
        partial(tab(app, lee).post, f"/v1/investigations/{board}/merge", json={"into_id": other}),
    ]

    with held_together(monkeypatch, [(decisions, "current_stage"), (merge, "_check_merge")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, SAVED_MEANWHILE)]
