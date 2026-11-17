"""Team codes: an admin types each team's code; it prefixes every TTP report key (CYAN-T1) so
Management can tell which team filed what. Codes are unique per organization and fixed once the
team has filed a report. Management's dashboard also rolls reports up by team for scoring."""

from __future__ import annotations

import io
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog, Workspace
from bluemeld.ttp.assemble import team_code

from conftest import UserClient
from helpers import (
    new_board,
    to_management,
)
from small_org import SmallOrg

CODE_RULE = "A team code is 2 to 10 letters and digits, starting with a letter, for example BLUE1 or CYAN"


def _team(c, code):
    return next(t for t in c.ok("get", "/v1/teams") if t["code"] == code)


def test_keys_use_the_code_and_everyone_who_scores_sees_every_team(demo, client_for):
    mara, lee, ivy = client_for("mara"), client_for("lee"), client_for("ivy")
    teams = mara.ok("get", "/v1/teams")
    assert [(t["name"], t["code"], t["color"]) for t in teams] == [
        ("Blue team 1", "BLUE1", 0),
        ("Blue team 2", "BLUE2", 1),
    ]
    assert [t["code"] for t in ivy.ok("get", "/v1/teams")] == ["BLUE1", "BLUE2"]
    assert [t["code"] for t in lee.ok("get", "/v1/teams")] == ["BLUE1"]  # a team sees only itself
    assert all(t["key"].startswith("BLUE1-T") for t in ivy.ok("get", "/v1/intel/ttp-reports"))


def test_admin_types_the_code_and_it_is_checked(demo, db, client_for):
    admin = client_for("admin")
    w = admin.ok("post", "/v1/admin/workspaces", json={"name": "Cyan team", "code": " cyan "})
    assert w["code"] == "CYAN"  # trimmed and upper-cased
    assert (
        db.scalar(select(AuditLog).where(AuditLog.action == "admin.workspace.created", AuditLog.target_id == w["id"]))
        is not None
    )
    bad = admin.post("/v1/admin/workspaces", json={"name": "Bad", "code": "9-LIVES"})
    assert bad.status_code == 422 and "letters and digits" in bad.json()["detail"]
    dup = admin.post("/v1/admin/workspaces", json={"name": "Another", "code": "blue1"})
    assert dup.status_code == 409 and "Blue team 1 already uses the code BLUE1" in dup.json()["detail"]
    # no code: one is derived from the name, and never clashes
    assert admin.ok("post", "/v1/admin/workspaces", json={"name": "Blue reserve", "slug": "blue1"})["code"] == "BLUE12"
    rows = {r["code"]: r for r in admin.ok("get", "/v1/admin/workspaces")}
    assert rows["BLUE1"]["reports"] > 0 and rows["CYAN"]["reports"] == 0


def test_code_is_fixed_once_the_team_has_filed_a_report(demo, client_for):
    admin, bob = client_for("admin"), client_for("bob")
    ws1, ws2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id
    r = admin.patch(f"/v1/admin/workspaces/{ws1}", json={"code": "NAVY"})
    assert r.status_code == 409 and "can't change once it has filed a report" in r.json()["detail"]
    assert admin.patch(f"/v1/admin/workspaces/{ws2}", json={"code": "BLUE1"}).status_code == 409  # taken
    assert (
        admin.ok("patch", f"/v1/admin/workspaces/{ws2}", json={"code": "cyan", "name": "Cyan team"})["code"] == "CYAN"
    )
    ttp = new_board(bob, ws2)["ttp"]
    assert ttp["key"] == "CYAN-T1"
    assert admin.patch(f"/v1/admin/workspaces/{ws2}", json={"code": "TEAL"}).status_code == 409
    # renaming the team is still fine: the code keeps its reports' keys meaning the same team
    assert admin.ok("patch", f"/v1/admin/workspaces/{ws2}", json={"name": "Cyan"})["code"] == "CYAN"


def test_csv_import_takes_codes_and_names_the_bad_row(demo, client_for):
    admin = client_for("admin")
    ok = admin.post(
        "/v1/admin/import/workspaces",
        files={"file": ("ws.csv", io.BytesIO(b"name,slug,code\nRed team,red,RED\nGreen team,green,\n"), "text/csv")},
    )
    assert ok.json()["created"] == 2
    codes = {r["name"]: r["code"] for r in admin.ok("get", "/v1/admin/workspaces")}
    assert codes["Red team"] == "RED" and codes["Green team"] == "GREEN"
    bad = admin.post(
        "/v1/admin/import/workspaces",
        files={"file": ("ws.csv", io.BytesIO(b"name,code\nGold team,GOLD\nPink team,GOLD\n"), "text/csv")},
    )
    assert bad.status_code == 409 and bad.json()["detail"].startswith("Row 3 (Pink team)")


def test_management_scores_by_team(demo, client_for):
    mara, ian, bob = client_for("mara"), client_for("ian"), client_for("bob")
    ws2 = demo["ws"]["blue-2"].id
    ver = to_management(bob, ian, new_board(bob, ws2)["ttp"]["id"])
    mara.ok("post", f"/v1/management/versions/{ver['id']}/return", json={"feedback": "Which account was used?"})
    teams = {g["team"]["code"]: g for g in mara.ok("get", "/v1/management/dashboard")["teams"]}
    assert list(teams) == ["BLUE1", "BLUE2"]
    b1, b2 = teams["BLUE1"], teams["BLUE2"]
    assert b1["team"]["name"] == "Blue team 1" and b1["received"] == len(b1["accepted"]) + len(b1["awaiting_decision"])
    assert b1["accepted"] and b1["median_to_accept_s"] is not None and b1["returned"] == 0
    assert {v["key"][:6] for v in b1["accepted"] + b1["awaiting_decision"]} == {"BLUE1-"}
    assert b2["received"] == 1 and b2["returned"] == 1 and not b2["accepted"] and b2["median_to_accept_s"] is None


def _import_workspaces(admin: UserClient, text: str) -> Any:
    return admin.post("/v1/admin/import/workspaces", files={"file": ("ws.csv", io.BytesIO(text.encode()), "text/csv")})


def test_a_workspaces_csv_skips_slugs_that_exist(demo, client_for):
    admin = client_for("admin")
    _import_workspaces(admin, "name,slug\nRed team,red\n")

    again = _import_workspaces(admin, "name,slug\nRed team again,red\nAmber team,amber\n").json()

    names = [w["name"] for w in admin.ok("get", "/v1/admin/workspaces")]
    assert again["created"] == 1
    assert "Red team" in names and "Red team again" not in names and "Amber team" in names


def test_a_bad_code_fails_the_whole_workspaces_file(demo, client_for):
    admin = client_for("admin")
    before = {w["slug"] for w in admin.ok("get", "/v1/admin/workspaces")}

    r = _import_workspaces(admin, "name,slug,code\nAmber,amber,AMB\nTeal,teal,1X\n")

    assert r.status_code == 422 and r.json()["detail"].startswith("Row 3 (Teal): ")
    assert {w["slug"] for w in admin.ok("get", "/v1/admin/workspaces")} == before


@pytest.mark.parametrize("code", ["AB", "ABCDEFGHIJ", "a1"], ids=["two", "ten", "lower-case"])
def test_a_code_at_its_limits_is_taken(app, db, code):
    org = SmallOrg(app, db)

    team = org.admin.ok("post", "/v1/admin/workspaces", json={"name": f"Team {code}", "code": code})

    assert team["code"] == code.upper()


@pytest.mark.parametrize(
    "code",
    ["A", "ABCDEFGHIJK", "1AB", "AB-1", "AB 1", ""],
    ids=["one", "eleven", "digit-first", "hyphen", "space", "empty"],
)
def test_a_code_outside_the_rule_is_refused(app, db, code):
    org = SmallOrg(app, db)

    r = org.admin.post("/v1/admin/workspaces", json={"name": "Team", "code": code})

    assert (r.status_code, r.json()["detail"]) == (422, CODE_RULE)


@pytest.mark.unit
def test_a_team_without_a_code_keys_reports_by_its_slug():
    assert team_code(Workspace(slug="blue-team-number-1", code="")) == "BLUETEAMNU"
