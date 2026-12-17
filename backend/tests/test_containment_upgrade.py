"""0033_containment: an upgraded deployment stops calling a system contained because of an action that cut
nothing off, and keeps what was isolated."""

from __future__ import annotations

from typing import Any

import pytest
from lan_kit import Lan, carry_out, contain, record, state, two_teams
from sqlalchemy import text

from bluemeld.db import engine
from bluemeld.environment.models import System

from small_org import SmallOrg
from upgrade import downgrade_to, upgrade_to

OLD_RELEASE = "0032_setup_windows"


@pytest.fixture
def lan(app, db) -> Lan:
    return two_teams(SmallOrg(app, db), "shared_network")


def _marks_of_the_old_release(db: Any, lan: Lan, label: str) -> None:
    """It kept containment on every team's copy of a machine any action named, at the time it was recorded."""
    for ws, by in ((lan.ws1, {}), (lan.ws2, {"_contained_by": "another team (shared network)"})):
        system = db.get(System, lan.system(ws, label)["id"])
        system.cop_synced = {**system.cop_synced, "_contained_at": "2099-06-01T10:00:00Z", **by}
    db.commit()


def _seen(lan: Lan, label: str) -> set[str]:
    """What both teams' maps and the COP show the machine as."""
    cop = {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}
    return {state(lan.org.lead, lan.ws1, label), state(lan.lead2, lan.ws2, label), cop[label]}


def test_an_upgrade_keeps_isolated_systems_contained_and_no_locked_out_one(lan, db):
    fs = lan.system(lan.ws1, "FS-01")["id"]
    lockout = carry_out(lan.org, lan.ws1, action_key="lockout_user", target_system_id=fs)
    contain(lan, "WKS-02")
    _marks_of_the_old_release(db, lan, "FS-01")
    db.close()
    downgrade_to(OLD_RELEASE)

    upgrade_to("head")

    assert "contained" not in _seen(lan, "FS-01") and _seen(lan, "WKS-02") == {"contained"}
    events = lan.org.lead.ok("get", f"/v1/investigations/{lockout['investigation']['id']}/events")
    assert [e["contained_system_ids"] for e in events if e["id"] == lockout["containment_event_id"]] == [[]]


def test_after_an_upgrade_every_map_agrees_that_a_system_is_active_again(lan, db):
    """The old release stamped its marks again at each later action, whatever it was."""
    fs = lan.system(lan.ws1, "FS-01")["id"]
    contain(lan, "FS-01")
    record(lan.org.lead, lan.ws1, fs)
    carry_out(lan.org, lan.ws1, action_key="lockout_user", target_system_id=fs)
    _marks_of_the_old_release(db, lan, "FS-01")
    db.close()
    downgrade_to(OLD_RELEASE)

    upgrade_to("head")

    assert _seen(lan, "FS-01") == {"compromised"}
    db.expire_all()
    assert "_contained_at" not in db.get(System, fs).cop_synced


def test_an_upgrade_reads_from_its_name_whether_an_organizations_own_action_contains(app, db):
    org = SmallOrg(app, db)
    items = [
        {"label": "Quarantine a laptop"},
        {"label": "Reset a password"},
        {"label": "Stop a container"},
        {"label": "Lift containment"},
    ]
    org.admin.ok("put", "/v1/admin/action-types", json={"items": items})
    db.close()
    downgrade_to(OLD_RELEASE)
    with engine().connect() as conn:
        assert "contains_target" not in conn.execute(text("SELECT * FROM action_types")).keys()

    upgrade_to("head")

    catalog = org.admin.ok("get", "/v1/admin/action-types")
    assert {a["key"]: a["contains_target"] for a in catalog} == {
        "block_ip_firewall": False,
        "block_dns": False,
        "lockout_user": False,
        "isolate_host_edr": True,
        "isolate_subnet_router": True,
        "quarantine_a_laptop": True,
        "reset_a_password": False,
        "stop_a_container": False,
        "lift_containment": False,
    }
