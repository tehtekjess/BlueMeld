"""A range of addresses (`10.4.0.0/24`) names a subnet, never a system (SPEC 4.3, 4.5).

Regression: a range typed where a system goes (a TTP report's target, an event's endpoint, a system's
identifier, an action's target) made a "system" named by the range: grey, of unknown kind, outside the
subnet it named, drawn on the map as a stray machine."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.environment.matching import names_a_range
from bluemeld.environment.models import System
from bluemeld.environment.systems import RANGE_IS_NOT_A_SYSTEM, find_system

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, new_board

DMZ = "10.4.0.0/24"


def _systems_named(db: Session, label: str) -> list[str]:
    db.expire_all()
    return list(db.scalars(select(System.id).where(System.label == label)))


def test_a_range_is_refused_as_a_ttp_reports_target(demo, db, client_for):
    lee: UserClient = client_for("lee")
    ttp = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]

    r = lee.put(f"/v1/ttp-reports/{ttp}/systems", json={"systems": [{"type": "ip", "value": DMZ, "role": "target"}]})

    assert (r.status_code, r.json()["detail"]) == (422, RANGE_IS_NOT_A_SYSTEM)
    assert not _systems_named(db, DMZ)


def test_a_range_is_refused_as_an_events_endpoint(demo, db, client_for):
    lee: UserClient = client_for("lee")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)

    r = lee.post(
        f"/v1/investigations/{board['id']}/events",
        json={
            "occurred_at": "2026-09-20T10:00:00Z",
            "kind": "connection",
            "source": {"type": "ip", "value": "203.0.113.44"},
            "target": {"type": "ip", "value": DMZ},
            "description_analyst": "Scan of the DMZ",
        },
    )

    assert (r.status_code, r.json()["detail"]) == (422, RANGE_IS_NOT_A_SYSTEM)
    assert not _systems_named(db, DMZ)


def test_a_range_is_refused_as_a_systems_identifier(demo, client_for):
    lee: UserClient = client_for("lee")
    web = next(s for s in lee.ok("get", f"/v1/workspaces/{demo['ws']['blue-1'].id}/systems") if s["label"] == "WEB-01")

    r = lee.post(f"/v1/systems/{web['id']}/identifiers", json={"type": "ip", "value": "10.4.0.0/28"})

    assert (r.status_code, r.json()["detail"]) == (422, RANGE_IS_NOT_A_SYSTEM)


def test_isolating_a_subnet_keeps_the_range_as_its_target_and_makes_no_system(demo, db, client_for):
    lee: UserClient = client_for("lee")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    body = {**URGENT_BLOCK_REQUEST, "action_key": "isolate_subnet_router", "target": "10.4.3.0/24"}

    ar = lee.ok("post", f"/v1/investigations/{board['id']}/action-requests", json=body)

    assert (ar["target"], ar["target_system"]) == ("10.4.3.0/24", None)
    assert not _systems_named(db, "10.4.3.0/24") and not _systems_named(db, "10.4.3.0")


def test_only_an_address_with_a_prefix_length_is_a_range(demo, db):
    ws = demo["ws"]["blue-1"].id

    assert [names_a_range("ip", v) for v in (DMZ, "10.4.0.5/32", "2001:db8::/48", "10[.]4[.]0[.]0/24")] == [True] * 4
    assert [names_a_range(t, v) for t, v in (("ip", "10.4.0.5"), ("host", "WEB-01"), ("domain", "a.example"))] == [
        False
    ] * 3
    assert find_system(db, ws, "ip", DMZ) is None
