"""Action requests, bulletins, actors and the admin pages (SPEC 1.2, 2.9, 2.11, 2.12, 3, 3.9, 6),
as wave 2 of the bug hunt found them: a task queue that listed requests not yet approved, limits a
resubmission skipped, and edits and settings saved though they break a rule."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from bluemeld.config import Settings

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, new_board
from small_org import SmallOrg


def _raise(lee: UserClient, inv_id: str, **body: Any) -> Any:
    return lee.ok("post", f"/v1/investigations/{inv_id}/action-requests", json={**URGENT_BLOCK_REQUEST, **body})


# ---- action requests ----------------------------------------------------------------------------


@pytest.mark.parametrize("status", ["raised", "endorsed", "raised,approved", "returned,declined,denied"])
def test_the_task_queue_lists_only_tasks_whatever_the_status_asked_for(demo, client_for, status):
    """Regression: `GET /gold/tasks?status=raised` listed requests not yet approved (target, scope,
    justification and board) to anyone in the executor group, though SPEC 1.2 gives executors only
    approved, executed and failed requests, and opening one of them answered 404."""
    lee, ivy, gus = client_for("lee"), client_for("ivy"), client_for("gus")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    raised = _raise(lee, b["id"], justification="Not for the executors yet")
    endorsed = _raise(lee, b["id"])
    ivy.ok("post", f"/v1/action-requests/{endorsed['id']}/endorse", json={})

    rows = gus.ok("get", "/v1/gold/tasks", params={"status": status})

    assert {r["status"] for r in rows} <= {"approved", "executed", "failed"}
    assert not {raised["id"], endorsed["id"]} & {r["id"] for r in rows}


def test_a_resubmission_keeps_the_limits_a_new_request_keeps(demo, client_for):
    """Regression: a resubmitted scope and justification were stored whole, though a new request
    keeps 5,000 and 10,000 characters of them (SPEC 6.1)."""
    lee, ivy = client_for("lee"), client_for("ivy")
    ar = _raise(lee, new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"])
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/return", json={"note": "Which hosts?"})

    out = lee.ok("patch", f"/v1/action-requests/{ar['id']}", json={"scope": "s" * 6000, "justification": "j" * 11000})

    assert (len(out["scope"]), len(out["justification"])) == (5000, 10000)


def test_a_resubmission_refuses_an_unknown_urgency(demo, client_for):
    """Regression: a resubmission ignored an urgency it didn't know, where a new request refuses it."""
    lee, ivy = client_for("lee"), client_for("ivy")
    ar = _raise(lee, new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"])
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/return", json={"note": "Which hosts?"})

    r = lee.patch(f"/v1/action-requests/{ar['id']}", json={"urgency": "now"})

    assert (r.status_code, r.json()["detail"]) == (422, "The urgency must be routine or urgent")
    assert lee.ok("get", f"/v1/action-requests/{ar['id']}")["status"] == "returned"


def test_a_narrower_approved_scope_keeps_the_scope_limit(demo, client_for):
    """Regression: Management's narrower scope was stored whole, past the 5,000 characters a scope keeps."""
    lee, ivy, mara = client_for("lee"), client_for("ivy"), client_for("mara")
    ar = _raise(lee, new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"])
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})

    out = mara.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={"approved_scope": "n" * 6000})

    assert len(out["approved_scope"]) == 5000


# ---- bulletins and actors -------------------------------------------------------------------------


def test_a_bulletins_title_cannot_be_emptied(demo, client_for):
    """Regression: an edit could empty a draft's title, though a title is required (SPEC 2.11)."""
    ivy = client_for("ivy")
    b = ivy.ok("post", "/v1/intel/bulletins", json={"title": "Beacon"})

    r = ivy.patch(f"/v1/intel/bulletins/{b['id']}", json={"title": "  "})

    assert (r.status_code, r.json()["detail"]) == (422, "A title is required")
    assert ivy.ok("get", f"/v1/intel/bulletins/{b['id']}")["title"] == "Beacon"


@pytest.mark.parametrize(
    ("name", "status"),
    [("   ", 422), ("invoice spider", 409), ("GHOST FINCH", 200), ("Ghost Finch II", 200)],
    ids=["blank", "another-actors-name", "same-name", "new-name"],
)
def test_renaming_an_actor_keeps_the_rules_of_a_new_name(demo, client_for, name, status):
    """Regression: an actor could be renamed to nothing, or to the name of an actor already in the
    catalog, though a new actor needs a name no visible actor has (SPEC 2.12)."""
    ivy = client_for("ivy")
    a = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    r = ivy.patch(f"/v1/threat-actors/{a['id']}", json={"name": name})

    assert r.status_code == status


# ---- users ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("email", [" LEE@demo.test ", "Lee@Demo.Test"])
def test_an_email_in_use_in_another_case_or_with_spaces_is_refused(demo, client_for, email):
    """Regression: the email was compared before its spaces were trimmed, so a padded or re-cased
    copy of someone's email made a second account with it (SPEC 6.4)."""
    admin = client_for("admin")
    body = {"display_name": "Lee two", "email": email, "password": "other-pw", "roles": []}

    r = admin.post("/v1/admin/users", json=body)

    assert (r.status_code, r.json()["detail"]) == (409, "That email is already in use")
    assert [u["email"].lower() for u in admin.ok("get", "/v1/admin/users")].count("lee@demo.test") == 1


@pytest.mark.parametrize(
    "body",
    [{"display_name": "  ", "email": "blank-name@demo.test"}, {"display_name": "Blank email", "email": "   "}],
    ids=["blank-name", "blank-email"],
)
def test_a_person_needs_a_name_and_an_email(demo, client_for, body):
    """Regression: a name or email of spaces only made an account (201)."""
    admin = client_for("admin")
    lee = next(u for u in admin.ok("get", "/v1/admin/users") if u["email"] == "lee@demo.test")

    created = admin.post("/v1/admin/users", json={**body, "roles": []})
    edited = admin.patch(f"/v1/admin/users/{lee['id']}", json=body)

    assert (created.status_code, edited.status_code) == (422, 422)
    assert created.json()["detail"] == "Name and email are required"


# ---- the action catalog, workspaces and labels ----------------------------------------------------


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _raw(org: SmallOrg, app) -> TestClient:
    return TestClient(app, raise_server_exceptions=False, cookies=org.admin.http.cookies)


@pytest.mark.parametrize(
    "item",
    [
        {"label": "X", "executor_group": 5},
        {"label": "X", "enabled": "no"},
        {"label": 5},
        {"key": 7, "label": "X"},
        {"label": "X", "target_kind": ["ip"]},
        {"label": "X", "platform": {"a": 1}},
        {"label": "X", "target_kind": "printer"},
    ],
    ids=["group-number", "enabled-text", "label-number", "key-number", "kind-list", "platform-object", "kind-unknown"],
)
def test_a_catalog_action_of_the_wrong_shape_is_refused(org, app, item):
    """Regression: a field of the wrong JSON type failed with a server error (500), and a target
    kind outside SPEC 3.9's list ("printer") was saved."""
    items = org.admin.ok("get", "/v1/admin/action-types")

    r = _raw(org, app).put(
        "/v1/admin/action-types", json={"items": [*items, item]}, headers={"x-csrf-token": org.admin.csrf}
    )

    assert r.status_code == 422
    assert len(org.admin.ok("get", "/v1/admin/action-types")) == len(items)


@pytest.mark.parametrize("kind", ["url", "email", "subnet", ""])
def test_a_catalog_action_takes_any_observable_type_or_a_subnet_as_its_target_kind(org, kind):
    """Regression (the other side of the refusal above): the admin page offers every observable
    type, so those, a subnet and none still save."""
    items = org.admin.ok("get", "/v1/admin/action-types")

    saved = org.admin.ok("put", "/v1/admin/action-types", json={"items": [*items, {"label": "X", "target_kind": kind}]})

    assert next(a for a in saved if a["key"] == "x")["target_kind"] == kind


def test_an_unknown_workspace_coach_mode_is_refused(org):
    """Regression: an unknown coach mode silently cleared the workspace's override."""
    org.admin.ok("patch", f"/v1/admin/workspaces/{org.ws_id}", json={"coach_mode": "guided"})

    created = org.admin.post("/v1/admin/workspaces", json={"name": "Red team", "coach_mode": "strict"})
    edited = org.admin.patch(f"/v1/admin/workspaces/{org.ws_id}", json={"coach_mode": "strict"})

    assert (created.status_code, edited.status_code) == (422, 422)
    row = next(w for w in org.admin.ok("get", "/v1/admin/workspaces") if w["id"] == org.ws_id)
    assert row["coach_mode"] == "guided"


def test_an_empty_workspace_coach_mode_clears_the_override(org):
    """Regression (the other side of the refusal above): an empty mode, as the admin page sends for
    "no override", still clears it."""
    org.admin.ok("patch", f"/v1/admin/workspaces/{org.ws_id}", json={"coach_mode": "guided"})

    out = org.admin.ok("patch", f"/v1/admin/workspaces/{org.ws_id}", json={"coach_mode": ""})

    assert out["coach_mode"] is None


def test_a_label_of_spaces_only_falls_back_to_the_default(org):
    """Regression: a label of spaces was stored, and every screen showed a blank where the name
    belongs; empty labels are dropped (SPEC 3.5)."""
    out = org.admin.ok("put", "/v1/admin/organization", json={"labels": {"intel_cell": "   ", "gold": " Gold cell "}})

    assert out["labels"]["intel_cell"] == "Intel cell" and out["labels"]["gold"] == "Gold cell"
    assert out["labels_override"] == {"gold": "Gold cell"}


# ---- intake and settings ----------------------------------------------------------------------------


def test_intake_keeps_a_summary_to_the_boards_limit(demo, client_for):
    """Regression: intake cut the summary at 5,000 characters; a board keeps 20,000 (SPEC 6.1)."""
    lee = client_for("lee")
    payload = {"title": "Alert", "summary": "s" * 20_001}

    out = lee.ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/intake", json={"payload": payload})

    assert len(lee.ok("get", f"/v1/investigations/{out['id']}")["investigation"]["summary"]) == 20_000


def test_an_empty_setting_keeps_its_default(monkeypatch):
    """Regression: docker-compose passes every setting it lists, as "" when `.env` leaves it out,
    and an empty S3 endpoint reached boto3, which refuses it (every upload then failed)."""
    monkeypatch.setenv("BLUEMELD_S3_ENDPOINT", "")
    monkeypatch.setenv("BLUEMELD_S3_ACCESS_KEY", "")
    monkeypatch.setenv("BLUEMELD_SESSION_HOURS", "")

    s = Settings(_env_file=None)

    assert (s.s3_endpoint, s.s3_access_key, s.session_hours) == (None, None, 12)
