"""0033_containment: an upgraded deployment stops calling a system contained because of an action that cut
nothing off, and keeps what was isolated."""

from __future__ import annotations

from typing import Any

import pytest
from lan_kit import Lan, carry_out, contain, state, two_teams
from sqlalchemy import text

from bluemeld.db import engine
from bluemeld.environment.models import COP_CONTAINED_AT, COP_CONTAINED_BY, System

from small_org import SmallOrg
from upgrade import downgrade_to, upgrade_to

OLD_RELEASE = "0032_setup_windows"


@pytest.fixture
def lan(app, db) -> Lan:
    return two_teams(SmallOrg(app, db), "shared_network")


def _mark_as_the_old_release_did(db: Any, lan: Lan, label: str) -> None:
    """It marked every linked copy of the machine an action named, whatever the action was."""
    mine, theirs = (db.get(System, lan.system(ws, label)["id"]) for ws in (lan.ws1, lan.ws2))
    mine.cop_synced = {**mine.cop_synced, COP_CONTAINED_AT: "2026-12-01T10:00:00Z"}
    theirs.cop_synced = {**mine.cop_synced, COP_CONTAINED_BY: "another team (shared network)"}
    db.commit()


def test_an_upgrade_keeps_isolated_systems_contained_and_no_locked_out_one(lan, db):
    fs = lan.system(lan.ws1, "FS-01")["id"]
    lockout = carry_out(lan.org, lan.ws1, action_key="lockout_user", target_system_id=fs)
    contain(lan, "WKS-02")
    _mark_as_the_old_release_did(db, lan, "FS-01")
    db.close()
    downgrade_to(OLD_RELEASE)

    upgrade_to("head")

    for team, ws in ((lan.org.lead, lan.ws1), (lan.lead2, lan.ws2)):
        assert state(team, ws, "FS-01") != "contained" and state(team, ws, "WKS-02") == "contained"
    cop = {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}
    assert cop["FS-01"] != "contained" and cop["WKS-02"] == "contained"
    events = lan.org.lead.ok("get", f"/v1/investigations/{lockout['investigation']['id']}/events")
    assert [e["contained_system_ids"] for e in events if e["id"] == lockout["containment_event_id"]] == [[]]


def test_an_upgrade_reads_from_its_name_whether_an_organizations_own_action_contains(app, db):
    org = SmallOrg(app, db)
    items = [{"label": "Quarantine a laptop"}, {"label": "Reset a password"}, {"label": "Stop a container"}]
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
    }
