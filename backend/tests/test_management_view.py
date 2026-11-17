"""What Management sees of the teams' boards (SPEC 3.12, "Management view"): by default only the boards
a report it has received relies on; with the organization's `management_view` set to `live`, every
board of its organization, live and read-only, from the Boards page."""

from __future__ import annotations

import io
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog, User
from bluemeld.core.principal import load_user_principal
from bluemeld.integrations.topics import allowed_topics

from conftest import UserClient, inv_by_prefix
from helpers import new_board, to_management
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _view(org: SmallOrg, view: str) -> Any:
    return org.admin.ok("put", "/v1/admin/organization", json={"settings": {"management_view": view}})


def _listed(c: UserClient) -> list[str]:
    return [b["id"] for b in c.ok("get", "/v1/management/investigations")]


def test_by_default_management_opens_only_a_board_a_report_relies_on(org):
    reported = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, reported["ttp"]["id"])
    working = new_board(org.lead, org.ws_id)

    assert org.mgmt.ok("get", "/v1/me")["org"]["management_view"] == "reviewed"
    assert org.mgmt.get(f"/v1/management/investigations/{working['id']}").status_code == 404
    assert org.mgmt.ok("get", f"/v1/management/investigations/{reported['id']}")["investigation"]["id"]
    assert _listed(org.mgmt) == [reported["id"]]


def test_reading_live_management_opens_and_lists_every_board_of_its_organization(org):
    reported = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, reported["ttp"]["id"])
    working = new_board(org.lead, org.ws_id)

    _view(org, "live")

    assert org.mgmt.ok("get", "/v1/me")["org"]["management_view"] == "live"
    live = org.mgmt.ok("get", f"/v1/management/investigations/{working['id']}")
    assert live["investigation"]["id"] == working["id"]
    rows = org.mgmt.ok("get", "/v1/management/investigations")
    assert [r["id"] for r in rows] == [working["id"], reported["id"]]  # most recently active first
    assert rows[0]["workspace_name"] == "Other WS"


def test_management_comments_on_any_board_it_reads_live(org):
    working = new_board(org.lead, org.ws_id)
    _view(org, "live")

    card = org.mgmt.ok("post", f"/v1/management/investigations/{working['id']}/comments", json={"body": "Contained?"})

    assert card["kind"] == "management"


def test_reading_live_reaches_no_other_organization(demo, app, db, client_for):
    org = SmallOrg(app, db)  # after the demo organization, which replaces the database
    _view(org, "live")
    demo_board = inv_by_prefix(demo, "Finance workstation").id
    small_board = new_board(org.lead, org.ws_id)["id"]
    mara = client_for("mara")
    client_for("admin").ok("put", "/v1/admin/organization", json={"settings": {"management_view": "live"}})

    assert org.mgmt.get(f"/v1/management/investigations/{demo_board}").status_code == 404
    assert demo_board not in _listed(org.mgmt)
    assert mara.get(f"/v1/management/investigations/{small_board}").status_code == 404
    assert small_board not in _listed(mara)


def test_reading_live_releases_no_evidence(org):
    """The live view still withholds text evidence and unreleased files: reading boards live is about
    which boards Management opens, not about which evidence it reads (SPEC 3.12)."""
    working = new_board(org.lead, org.ws_id)
    files = {"file": ("shot.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 32), "image/png")}
    shot = org.lead.ok("post", f"/v1/investigations/{working['id']}/evidence", files=files, data={"caption": "x"})
    _view(org, "live")

    live = org.mgmt.ok("get", f"/v1/management/investigations/{working['id']}")

    assert next(e for e in live["evidence"] if e["id"] == shot["evidence"]["id"])["released"] is False
    assert org.mgmt.get(f"/v1/evidence/{shot['evidence']['id']}/download").status_code == 404
    assert org.mgmt.ok("get", f"/v1/evidence/{shot['evidence']['id']}")["id"] == shot["evidence"]["id"]  # metadata


def test_an_unknown_management_view_is_refused(org):
    r = org.admin.put("/v1/admin/organization", json={"settings": {"management_view": "everything"}})

    assert r.status_code == 422
    assert r.json()["detail"] == "The Management view setting must be one of reviewed, live"
    assert org.admin.ok("get", "/v1/admin/organization")["options"]["management_views"] == ["reviewed", "live"]


def test_only_management_lists_the_boards(org):
    _view(org, "live")

    assert org.lead.get("/v1/management/investigations").status_code == 403
    assert org.intel_lead.get("/v1/management/investigations").status_code == 403


def test_reading_live_management_follows_any_boards_live_updates(org, db):
    working = new_board(org.lead, org.ws_id)["id"]
    mgmt = load_user_principal(db, db.scalar(select(User).where(User.email == "mgmt@other.test")))
    assert allowed_topics(db, mgmt, [f"inv:{working}"]) == set()

    _view(org, "live")
    db.expire_all()

    assert allowed_topics(db, mgmt, [f"inv:{working}"]) == {f"inv:{working}"}


def test_by_default_a_report_above_managements_clearance_opens_nothing(org, db):
    reported = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, reported["ttp"]["id"], tlp="RED")
    db.scalar(select(User).where(User.email == "mgmt@other.test")).tlp_clearance = "AMBER"
    db.commit()

    assert org.mgmt.get(f"/v1/management/investigations/{reported['id']}").status_code == 404
    assert _listed(org.mgmt) == []

    _view(org, "live")

    assert org.mgmt.ok("get", f"/v1/management/investigations/{reported['id']}")["investigation"]["id"]
    assert _listed(org.mgmt) == [reported["id"]]


def test_going_back_to_reviewed_work_closes_the_boards_again(org):
    working = new_board(org.lead, org.ws_id)["id"]
    _view(org, "live")
    assert org.mgmt.get(f"/v1/management/investigations/{working}").status_code == 200

    _view(org, "reviewed")

    assert org.mgmt.get(f"/v1/management/investigations/{working}").status_code == 404
    assert org.mgmt.post(f"/v1/management/investigations/{working}/comments", json={"body": "?"}).status_code == 404
    assert _listed(org.mgmt) == []


def test_the_list_filters_by_state_and_carries_no_board_texts(org):
    open_board = new_board(org.lead, org.ws_id)["id"]
    closed_board = new_board(org.lead, org.ws_id)["id"]
    org.lead.ok("post", f"/v1/investigations/{closed_board}/close")
    _view(org, "live")

    open_rows = org.mgmt.ok("get", "/v1/management/investigations?state=open")
    closed_rows = org.mgmt.ok("get", "/v1/management/investigations?state=closed")

    assert [r["id"] for r in open_rows] == [open_board]
    assert [r["id"] for r in closed_rows] == [closed_board]
    assert set(open_rows[0]) == {
        "id",
        "number",
        "workspace_id",
        "workspace_name",
        "title",
        "status",
        "raw_status",
        "last_activity_at",
    }
    r = org.mgmt.get("/v1/management/investigations?state=draft")
    assert r.status_code == 422
    assert r.json()["detail"] == "The state must be open, closed or all"


def test_changing_what_management_sees_is_audited_with_both_values(org, db):
    _view(org, "live")

    row = db.scalars(select(AuditLog).where(AuditLog.action == "admin.organization.updated")).all()[-1]
    assert row.detail["management_view"] == {"from": "reviewed", "to": "live"}
