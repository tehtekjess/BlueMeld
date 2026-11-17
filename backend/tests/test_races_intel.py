"""Two people acting at the same instant on the Intel cell's and Management's objects: one action
request, one IOC value, one threat actor (merges and its first brief), and one read receipt.

Each test holds the requests together just past their own checks (`helpers.held_together`), then
lets them run at once in threads of their own. Exactly one decision wins and the other is refused
with a 4xx that says why; what should simply exist once (a brief, a receipt) is made once.
"""

from __future__ import annotations

from collections.abc import Callable
from functools import partial
from http import HTTPStatus

import pytest
from sqlalchemy import select

from bluemeld.actions import decisions as action_decisions
from bluemeld.core.models import Acknowledgement, AuditLog
from bluemeld.observables import service as observables
from bluemeld.reports import portal
from bluemeld.ttp import actors, briefs

from conftest import Demo, UserClient
from helpers import URGENT_BLOCK_REQUEST, at_once, held_together, new_board, outcomes, tab, to_management, winner

pytestmark = pytest.mark.regression


# ---- action requests ------------------------------------------------------------------------


def _raised_request(demo: Demo, lee: UserClient) -> str:
    """An urgent request to block an address, raised by the team; returns its id."""
    b = new_board(lee, demo["ws"]["blue-1"].id)
    body = {**URGENT_BLOCK_REQUEST, "evidence_ids": [b["evidence"]["id"]]}
    return str(lee.ok("post", f"/v1/investigations/{b['id']}/action-requests", json=body)["id"])


def _refused_as(status: str) -> str:
    """What a step on an action request in `status` is refused with."""
    return f"This action request is {status}, so that step is not open to it"


def test_an_approve_and_a_deny_at_the_same_instant_one_decides(app, demo, client_for, monkeypatch):
    """Regression: Management's approve and deny of one request at the same instant both went
    through; the request ended denied with an approval in its history, or approved and routed to
    Gold after it was denied."""
    mara = client_for("mara")
    ar_id = _raised_request(demo, client_for("lee"))
    client_for("ivy").ok("post", f"/v1/action-requests/{ar_id}/endorse", json={})
    sends = [
        partial(tab(app, mara).post, f"/v1/action-requests/{ar_id}/approve", json={}),
        partial(tab(app, client_for("casey")).post, f"/v1/action-requests/{ar_id}/deny", json={"note": "Too broad"}),
    ]

    with held_together(monkeypatch, [(action_decisions, "approve"), (action_decisions, "deny")], len(sends)):
        responses = at_once(sends)

    decided = winner(responses, ["approved", "denied"])
    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, _refused_as(decided))]
    ar = mara.ok("get", f"/v1/action-requests/{ar_id}")
    steps = [h["action"] for h in ar["history"]]
    assert (ar["status"], steps[-1], steps.count(decided)) == (decided, decided, 1)


def test_two_endorsements_at_the_same_instant_endorse_once(app, demo, client_for, monkeypatch):
    """Regression: two analysts endorsing one request at the same instant both went through, and
    the request's history and its board said so twice."""
    ar_id = _raised_request(demo, client_for("lee"))
    tabs = [tab(app, client_for("ivy")), tab(app, client_for("ian"))]

    with held_together(monkeypatch, [(action_decisions, "endorse")], len(tabs)):
        responses = at_once([partial(c.post, f"/v1/action-requests/{ar_id}/endorse", json={}) for c in tabs])

    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, _refused_as("endorsed"))]
    history = client_for("ivy").ok("get", f"/v1/action-requests/{ar_id}")["history"]
    assert [h["action"] for h in history].count("endorsed") == 1


# ---- IOC decisions --------------------------------------------------------------------------


def _observable(demo: Demo, lee: UserClient, ip: str) -> str:
    """The id of the observable for `ip` on a new board of the team's."""
    b = new_board(lee, demo["ws"]["blue-1"].id, ip=ip)
    return str(next(o["id"] for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == ip))


def test_two_intel_decisions_on_one_value_at_the_same_instant_one_decides(app, demo, client_for, monkeypatch):
    """Regression: two analysts deciding one value at the same instant (yes and no) both went
    through, and the one who wrote first never learnt that their decision was overwritten."""
    ivy = client_for("ivy")
    oid = _observable(demo, client_for("lee"), "198.51.100.61")
    sends = [
        partial(tab(app, ivy).post, f"/v1/observables/{oid}/ioc", json={"action": "yes", "note": "C2 per sandbox"}),
        partial(tab(app, client_for("ian")).post, f"/v1/observables/{oid}/ioc", json={"action": "no"}),
    ]

    with held_together(monkeypatch, [(observables, "set_ioc")], len(sends)):
        responses = at_once(sends)

    decided = winner(responses, ["yes", "no"])
    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, observables.IOC_DECIDED_MEANWHILE),
    ]
    assert ivy.ok("get", f"/v1/observables/{oid}")["ioc"] == decided


def test_a_team_flag_never_overwrites_an_intel_decision_made_at_the_same_instant(app, demo, client_for, monkeypatch):
    """Regression: a hunter's flag at the same instant as the Intel cell's "no" could land second
    and turn the value back into an IOC the team had flagged; the team may not change Intel's
    decision."""
    lee, ivy = client_for("lee"), client_for("ivy")
    oid = _observable(demo, lee, "198.51.100.62")
    sends = [
        partial(tab(app, lee).post, f"/v1/observables/{oid}/ioc", json={"action": "flag"}),
        partial(tab(app, ivy).post, f"/v1/observables/{oid}/ioc", json={"action": "no"}),
    ]

    with held_together(monkeypatch, [(observables, "set_ioc")], len(sends)):
        responses = at_once(sends)

    decided = winner(responses, ["flag", "no"])
    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, observables.IOC_DECIDED_MEANWHILE),
    ]
    stored = ivy.ok("get", f"/v1/observables/{oid}")
    assert (stored["ioc"], stored["ioc_by_role"]) == {"flag": ("candidate", "team"), "no": ("no", "intel")}[decided]


# ---- threat actors --------------------------------------------------------------------------


def _new_actors(client_for: Callable[[str], UserClient], *names: str) -> list[str]:
    """Add catalog actors (clusters) through the Intel cell; their ids."""
    ivy = client_for("ivy")
    return [ivy.ok("post", "/v1/threat-actors", json={"name": n, "kind": "cluster"})["id"] for n in names]


def test_two_actors_merged_into_each_other_at_the_same_instant_one_survives(app, demo, client_for, monkeypatch):
    """Regression: merging actor X into Y and Y into X at the same instant pointed each at the
    other, and every later look-up of either actor (its page, a brief, a report's actor) looped
    for ever."""
    x, y = _new_actors(client_for, "Cluster X", "Cluster Y")
    sends = [
        partial(tab(app, client_for("ivy")).post, f"/v1/threat-actors/{x}/merge", json={"into_id": y}),
        partial(tab(app, client_for("ian")).post, f"/v1/threat-actors/{y}/merge", json={"into_id": x}),
    ]

    with held_together(monkeypatch, [(actors, "merge")], len(sends)):
        responses = at_once(sends)

    survivor = winner(responses, [y, x])
    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, actors.MERGED_MEANWHILE)]
    assert {client_for("ivy").ok("get", f"/v1/threat-actors/{i}")["id"] for i in (x, y)} == {survivor}


def test_two_actors_merged_into_one_at_the_same_instant_both_names_become_aliases(app, demo, client_for, monkeypatch):
    """Regression: two merges into one actor at the same instant each wrote the survivor's alias
    list from what it had read, so the first duplicate's name was lost from the aliases."""
    x, y, z = _new_actors(client_for, "Cluster X", "Cluster Y", "Cluster Z")
    sends = [
        partial(tab(app, client_for("ivy")).post, f"/v1/threat-actors/{x}/merge", json={"into_id": z}),
        partial(tab(app, client_for("ian")).post, f"/v1/threat-actors/{y}/merge", json={"into_id": z}),
    ]

    with held_together(monkeypatch, [(actors, "merge")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    assert sorted(client_for("ivy").ok("get", f"/v1/threat-actors/{z}")["aliases"]) == ["Cluster X", "Cluster Y"]


def test_a_new_actor_brief_saved_twice_at_the_same_instant_is_one_brief(app, demo, client_for, monkeypatch):
    """Regression: an actor's live brief is made on first use; two analysts saving a new actor's
    first draft at the same instant both made it, and the second failed on its unique key."""
    (actor,) = _new_actors(client_for, "Cluster W")
    url = f"/v1/intel/threat-actors/{actor}/brief"
    drafts = {"ivy": "Draft by Ivy", "ian": "Draft by Ian"}
    sends = [partial(tab(app, client_for(who)).put, url, json={"brief_text": text}) for who, text in drafts.items()]

    with held_together(monkeypatch, [(briefs, "live")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    assert client_for("ivy").ok("get", f"/v1/threat-actors/{actor}")["brief"]["text"] in set(drafts.values())


# ---- read receipts --------------------------------------------------------------------------


def test_a_version_acknowledged_twice_at_the_same_instant_is_acknowledged_once(app, db, demo, client_for, monkeypatch):
    """Regression: SPEC says acknowledging is once per person and idempotent; a double click sent
    two acknowledgements at the same instant and the second failed on the receipt's unique key."""
    lee, mara = client_for("lee"), client_for("mara")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    vid = to_management(lee, client_for("ian"), tid)["id"]
    tabs = [tab(app, mara), tab(app, mara)]

    with held_together(monkeypatch, [(portal, "acknowledge")], len(tabs)):
        responses = at_once([partial(c.post, f"/v1/management/versions/{vid}/acknowledge", json={}) for c in tabs])

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    receipts = db.scalars(select(Acknowledgement).where(Acknowledgement.target_id == vid)).all()
    assert len(receipts) == 1


def test_two_actors_of_one_name_added_at_the_same_instant_make_one(app, demo, client_for, monkeypatch):
    """Regression: an actor's name is refused when the catalog has it already; two analysts adding
    the same new name at the same instant both passed that check and made two actors of one name."""
    sends = [
        partial(tab(app, client_for(who)).post, "/v1/threat-actors", json={"name": "Cluster Q"})
        for who in ("ivy", "ian")
    ]

    with held_together(monkeypatch, [(actors, "create")], len(sends)):
        responses = at_once(sends)

    statuses = sorted(r.status_code for r in responses)
    assert statuses == [HTTPStatus.CREATED, HTTPStatus.CONFLICT]
    assert [a["name"] for a in client_for("ivy").ok("get", "/v1/threat-actors")].count("Cluster Q") == 1


def test_a_version_acknowledged_again_is_audited_once(db, demo, client_for):
    """Regression: on PostgreSQL an acknowledgement that found the receipt already there was still
    taken for a new one (the insert's row count is not known there), so every repeat wrote another
    `version.acknowledged` audit entry."""
    lee, mara = client_for("lee"), client_for("mara")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    vid = to_management(lee, client_for("ian"), tid)["id"]
    mara.ok("post", f"/v1/management/versions/{vid}/acknowledge", json={"note": "Read."})

    mara.ok("post", f"/v1/management/versions/{vid}/acknowledge", json={"note": "Read again."})

    audited = db.scalars(
        select(AuditLog).where(AuditLog.action == "version.acknowledged", AuditLog.target_id == vid)
    ).all()
    assert len(audited) == 1
