"""The audit trail (SPEC 4.21): the changes it records outside the admin area (systems, environment
rows, templates, the COP, the mind map, the coach and Intel's libraries), and the work it leaves
out (the team's board work, events, TTP field edits, Gold's replies, live brief edits, a person's own
preferences). Claims are audited (test_review_decisions.py). Admin changes are in test_admin_audit.py;
each area's own audit rows are asserted in its tests."""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from bluemeld.core.models import AuditLog

from conftest import UserClient
from helpers import add_connection, new_board


def _actions(admin: UserClient, prefix: str) -> set[str]:
    """The distinct audit actions recorded so far that start with `prefix`."""
    return {e["action"] for e in admin.ok("get", "/v1/admin/audit", params={"action": prefix, "limit": 1000})}


def _targets(admin: UserClient, action: str) -> list[Any]:
    return [
        e["target_id"] for e in admin.ok("get", "/v1/admin/audit", params={"action": action}) if e["action"] == action
    ]


def _count(db: Session) -> int:
    db.expire_all()
    return int(db.scalar(select(func.count()).select_from(AuditLog)) or 0)


# ---- what is audited ------------------------------------------------------------------------


def test_system_changes_are_audited(demo, client_for):
    lee, admin = client_for("lee"), client_for("admin")
    ws = demo["ws"]["blue-1"].id
    a = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/systems",
        json={
            "label": "AUD-A",
            "identifiers": [{"type": "host", "value": "AUD-A"}, {"type": "ip", "value": "10.70.0.1"}],
        },
    )
    b = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/systems",
        json={"label": "AUD-B", "identifiers": [{"type": "host", "value": "AUD-B"}]},
    )
    address = next(i for i in lee.ok("get", f"/v1/systems/{a['id']}")["identifiers"] if i["value"] == "10.70.0.1")

    lee.ok("post", f"/v1/systems/{a['id']}/merge", json={"system_ids": [b["id"]]})
    lee.ok("post", f"/v1/systems/{b['id']}/unmerge")
    lee.ok("post", f"/v1/systems/{a['id']}/split", json={"observable_ids": [address["observable_id"]]})
    lee.ok("patch", f"/v1/systems/{a['id']}", json={"band": "red"})
    lee.ok("patch", f"/v1/systems/{a['id']}", json={"band_locked": False})

    assert _actions(admin, "system.") == {
        "system.created",
        "system.merged",
        "system.unmerged",
        "system.split",
        "system.reclassified",
        "system.band_unlocked",
    }


def test_environment_rows_created_and_updated_are_audited(demo, client_for):
    lee, admin = client_for("lee"), client_for("admin")
    ws = demo["ws"]["blue-1"].id
    subnet = lee.ok("post", f"/v1/workspaces/{ws}/environment/subnets", json={"cidr": "10.71.0.0/24", "name": "Lab"})

    lee.ok(
        "patch",
        f"/v1/workspaces/{ws}/environment/subnets/{subnet['id']}",
        json={"cidr": "10.71.0.0/24", "name": "Lab 2"},
    )

    assert _targets(admin, "environment.subnets.created") == [subnet["id"]]
    assert _targets(admin, "environment.subnets.updated") == [subnet["id"]]


def test_template_changes_are_audited(demo, client_for):
    ivy, admin = client_for("ivy"), client_for("admin")
    template = next(t for t in ivy.ok("get", "/v1/ttp-templates") if t["attack_id"] == "T1071.001")

    ivy.ok("put", "/v1/intel/ttp-templates/T1071.001", json={"fields": template["fields"]})
    ivy.ok("delete", "/v1/intel/ttp-templates/T1071.001")

    assert _targets(admin, "ttp_template.updated") == ["T1071.001"]
    assert _targets(admin, "ttp_template.deleted") == ["T1071.001"]


def test_cop_links_releases_and_imports_are_audited(demo, client_for):
    ivy, ian, lee, bob = client_for("ivy"), client_for("ian"), client_for("lee"), client_for("bob")
    ws1, ws2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id
    board = bob.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "Beacon on blue-2"})
    add_connection(bob, board["investigation"]["id"], "WKS-FIN-07", "198.51.100.23")
    candidate = next(
        c for c in ivy.ok("get", "/v1/cop/link-candidates") if c["kind"] == "promote" and c["value"] == "198.51.100.23"
    )
    system = candidate["systems"][0]["id"]

    ivy.ok("post", "/v1/cop/links", json={"system_id": system})
    ivy.ok("delete", f"/v1/cop/links/{system}")
    release = ian.ok(
        "post", "/v1/intel/cop/releases", json={"title": "Audit", "layers": ["baseline"], "workspace_ids": [ws1]}
    )
    lee.ok("post", f"/v1/workspaces/{ws1}/cop/releases/{release['id']}/import", json={"mark_only": True})
    lee.ok("post", f"/v1/workspaces/{ws1}/cop/releases/{release['id']}/import", json={"all": True})

    assert {"cop.linked", "cop.unlinked", "cop.released", "cop.marked_imported", "cop.imported"} <= _actions(
        client_for("admin"), "cop."
    )


def test_chart_actions_are_audited(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    first, second = lee.ok("get", f"/v1/workspaces/{ws}/chart")["suggestions"][:2]

    lee.ok(
        "post",
        f"/v1/workspaces/{ws}/chart/suggestions/accept",
        json={"investigation_id": first["investigation_id"], "observable_id": first["observable_id"]},
    )
    lee.ok(
        "post",
        f"/v1/workspaces/{ws}/chart/suggestions/dismiss",
        json={"investigation_id": second["investigation_id"], "observable_id": second["observable_id"]},
    )
    lee.ok("post", f"/v1/workspaces/{ws}/chart/positions/reset")

    assert _actions(client_for("admin"), "chart.") == {
        "chart.suggestion_accepted",
        "chart.suggestion_dismissed",
        "chart.layout_reset",
    }


def test_coach_pause_and_library_changes_are_audited(demo, client_for):
    ian, admin = client_for("ian"), client_for("admin")
    bank, sources = ian.ok("get", "/v1/intel/question-bank"), ian.ok("get", "/v1/intel/data-sources")

    ian.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})
    ian.ok("put", "/v1/intel/question-bank", json={"items": bank})
    ian.ok("put", "/v1/intel/data-sources", json={"items": sources})

    assert _targets(admin, "coach.paused") and _targets(admin, "question_bank.updated")
    assert _targets(admin, "data_sources.updated")


# ---- what is not audited ------------------------------------------------------------------


def test_canned_question_changes_are_not_audited(demo, db, client_for):
    ian = client_for("ian")
    canned = ian.ok("get", "/v1/intel/canned-questions")
    before = _count(db)

    ian.ok("put", "/v1/intel/canned-questions", json={"items": canned})

    assert _count(db) == before


def test_team_work_on_a_board_is_not_audited(demo, db, client_for):
    lee = client_for("lee")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    remediation = lee.ok("post", f"/v1/investigations/{board['id']}/remediations", json={"text": "Reimage WKS-OPS-11"})
    before = _count(db)

    card = lee.ok("post", f"/v1/investigations/{board['id']}/cards", json={"body": "Note on the beacon"})
    lee.ok("patch", f"/v1/cards/{card['id']}", json={"body": "Note on the beacon, edited"})
    lee.ok("post", f"/v1/investigations/{board['id']}/observables", json={"type": "domain", "value": "quiet.example"})
    lee.ok("post", f"/v1/investigations/{board['id']}/hypotheses", json={"text": "C2 over HTTPS"})
    lee.ok("patch", f"/v1/remediations/{remediation['id']}", json={"text": "Reimage WKS-OPS-11 today"})

    assert _count(db) == before


def test_event_creation_and_edits_are_not_audited(demo, db, client_for):
    lee = client_for("lee")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    before = _count(db)

    event = add_connection(lee, board["id"], "WKS-OPS-11", "198.51.100.99")
    lee.ok("patch", f"/v1/events/{event['id']}", json={"description_analyst": "Beacon, edited"})

    assert _count(db) == before


def test_ttp_field_edits_are_not_audited(demo, db, client_for):
    lee = client_for("lee")
    ttp = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    before = _count(db)

    lee.ok("patch", f"/v1/ttp-reports/{ttp}", json={"behavior": "Beacons every minute over HTTPS to one address"})

    assert _count(db) == before


def test_gold_replies_and_resolves_are_not_audited(demo, db, client_for):
    lee, gus = client_for("lee"), client_for("gus")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ticket = lee.ok(
        "post",
        f"/v1/investigations/{board['id']}/assistance-requests",
        json={"question": "Which query finds the beacon?", "platform": "splunk"},
    )
    before = _count(db)

    gus.ok("post", f"/v1/gold/assistance/{ticket['id']}/reply", json={"body": "index=proxy dst=198.51.100.99"})
    gus.ok("post", f"/v1/gold/assistance/{ticket['id']}/resolve")

    assert _count(db) == before


def test_live_brief_edits_are_not_audited(demo, db, client_for):
    ian = client_for("ian")
    actor = next(a for a in ian.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    before = _count(db)

    ian.ok(
        "put", f"/v1/intel/threat-actors/{actor['id']}/brief", json={"brief_text": "Invoice lures, then Cobalt Strike."}
    )

    assert _count(db) == before


def test_a_persons_own_preferences_are_not_audited(demo, db, client_for):
    alice = client_for("alice")
    before = _count(db)

    alice.ok("patch", "/v1/me", json={"show_advanced_tools": True})

    assert _count(db) == before
