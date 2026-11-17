"""The authorization matrix (`authz_matrix.py`), asked of the API.

Every route, as every kind of caller, gets exactly the access the matrix gives, and a service
account needs exactly the scopes the matrix names. The tenancy walk (test_tenancy.py) proves
outsiders reach nothing; this proves each insider reaches what SPEC.md gives them, no more.

Where the answer depends on state (a closed board, a report under review, TLP clearance, an open
question or an approved task), test_authz_states.py takes over. Here, after the walk, come the
regression tests for the permission defects the matrix found, and for the product decisions on
what Gold and service accounts may read."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from http import HTTPStatus
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from bluemeld import realtime
from bluemeld.actions.models import AssistanceRequest
from bluemeld.boards.models import Investigation
from bluemeld.ttp.models import TTPReport

from authz_matrix import ALL_SCOPES, MATRIX, PENDING, SPEC_GAPS
from authz_requests import NOT_WALKED, REQUESTS, route_of, walk_order
from authz_walk import COLUMNS, OUTCOMES, PENDING_FORMS, World, ask, board_2_ids, build_world, routes, send, without
from conftest import UserClient, inv_by_prefix
from helpers import client_token

# The rows the walk sends (signing in and the live-update stream have tests of their own below).
WALKED = [key for key in MATRIX if route_of(key) not in NOT_WALKED]
# The rows a service account's scopes can change: where every scope and no scope differ.
SCOPE_DEPENDENT = [key for key in WALKED if MATRIX[key].expected("S") != MATRIX[key].expected("Z")]
OUTCOME_OF_STATUS = {HTTPStatus.UNAUTHORIZED: "U", HTTPStatus.FORBIDDEN: "F", HTTPStatus.NOT_FOUND: "N"}
SERVER_ERROR = HTTPStatus.INTERNAL_SERVER_ERROR


def outcome(status: int) -> str:
    """A response status as a matrix cell: `U`, `F`, `N`, `+`, or the status itself for a 5xx."""
    if status >= SERVER_ERROR:
        return str(status)
    return OUTCOME_OF_STATUS.get(HTTPStatus(status), "+")


def mismatches(world: World, caller_key: str, keys: Iterable[str], expected: Callable[[str], str]) -> list[str]:
    """Send each row's request as one caller; the rows whose answer is not the expected cell."""
    caller = world.caller(caller_key)
    found = []
    for key in walk_order(list(keys)):
        r = send(world, caller, key)
        if outcome(r.status_code) != expected(key):
            found.append(f"{key}: the matrix says {expected(key)}, the API answered {r.status_code} {r.text[:120]}")
    return found


@pytest.fixture
def world(app, demo, db, client_for) -> World:
    return build_world(app, demo, db, client_for)


# ---- the matrix itself ---------------------------------------------------------------------


def test_matrix_covers_every_route(app):
    served = {f"{method} {path}" for method, path in routes(app)}
    listed = {route_of(key) for key in MATRIX}

    assert sorted(served - listed) == [], "Give these routes a row in authz_matrix.py"
    assert sorted(listed - served) == [], "These rows name routes the app no longer serves"


@pytest.mark.unit
def test_every_cell_is_an_outcome():
    cells = {cell for row in MATRIX.values() for cell in row.cells.values()}

    assert cells <= OUTCOMES | set(PENDING_FORMS)


@pytest.mark.unit
def test_cells_awaiting_a_decision_have_a_reason():
    marked = {key for key, row in MATRIX.items() if any(row.pending(c) for c in COLUMNS)}

    assert marked == set(PENDING)


@pytest.mark.unit
def test_requests_and_notes_name_matrix_rows():
    named = set(REQUESTS) | set(SPEC_GAPS)

    assert sorted(named - set(MATRIX)) == []


@pytest.mark.unit
def test_the_scopes_named_are_real_scopes():
    named = {scope for row in MATRIX.values() for scope in row.scopes()}

    assert named <= ALL_SCOPES


# ---- every route, as every caller ---------------------------------------------------------


@pytest.mark.slow
@pytest.mark.parametrize("column", COLUMNS)
def test_each_caller_gets_exactly_the_access_the_matrix_gives(world, column):
    wrong = mismatches(world, column, WALKED, lambda key: MATRIX[key].expected(column))

    assert not wrong, "\n".join(wrong)


@pytest.mark.slow
@pytest.mark.parametrize("scope", sorted(ALL_SCOPES))
def test_service_accounts_need_exactly_the_scopes_the_matrix_names(world, scope):
    wrong = mismatches(world, without(scope), SCOPE_DEPENDENT, lambda key: MATRIX[key].expected_without(scope))

    assert not wrong, "\n".join(wrong)


def test_signing_in_needs_no_session(app, demo):
    r = TestClient(app).post("/v1/auth/login", json={"email": "alice@demo.test", "password": "bluemeld"})

    assert r.status_code == HTTPStatus.OK


def test_a_signed_in_person_may_sign_in_again(demo, client_for):
    alice = client_for("alice")

    r = alice.post("/v1/auth/login", json={"email": "alice@demo.test", "password": "bluemeld"})

    assert r.status_code == HTTPStatus.OK


def test_a_service_account_gets_a_token_without_a_session(app, demo, client_for):
    created = client_for("admin").ok("post", "/v1/admin/api-clients", json={"name": "token", "scopes": []})

    token = client_token(TestClient(app), created)

    assert token


def test_the_live_update_stream_needs_a_session(app):
    r = TestClient(app).get("/v1/stream?topics=intel")

    assert r.status_code == HTTPStatus.UNAUTHORIZED


# ---- regression tests for the defects the matrix found ------------------------------------


def _bearer(app: FastAPI, admin: UserClient, scopes: list[str]) -> dict[str, str]:
    """Request headers for a new service account holding `scopes`, for every workspace."""
    created = admin.ok("post", "/v1/admin/api-clients", json={"name": "regression", "scopes": scopes})
    return {"Authorization": f"Bearer {client_token(TestClient(app), created)}"}


@pytest.mark.regression
def test_regression_only_who_may_lock_a_card_may_unlock_it(demo, db, client_for):
    """Regression: anyone who could read a board (Gold, an executor, a service account with
    reports:read) could call the unlock route, which told the board's viewers the card was free."""
    ids = board_2_ids(demo, db)
    card = client_for("alice").ok("post", f"/v1/investigations/{ids['inv']}/cards", json={"body": "Mine"})["id"]

    r = client_for("gus").delete(f"/v1/cards/{card}/lock")

    assert r.status_code == HTTPStatus.FORBIDDEN


@pytest.mark.regression
def test_regression_releasing_someone_elses_lock_keeps_it_and_announces_nothing(demo, db, client_for, monkeypatch):
    """Regression: a team member's unlock of a card someone else was editing left the lock but told
    every viewer the card was unlocked."""
    ids = board_2_ids(demo, db)
    card = client_for("alice").ok("post", f"/v1/investigations/{ids['inv']}/cards", json={"body": "Mine"})["id"]
    sent: list[dict[str, Any]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: sent.append(dict(payload)))

    client_for("lee").ok("delete", f"/v1/cards/{card}/lock")

    cards = client_for("lee").ok("get", f"/v1/investigations/{ids['inv']}/cards")
    assert next(c for c in cards if c["id"] == card)["locked_by"] == demo["users"]["alice"].id
    assert [p for p in sent if p.get("type") == "lock"] == []


@pytest.mark.regression
@pytest.mark.parametrize("who", ["gus", "mara"])
def test_regression_an_empty_evidence_edit_needs_the_right_to_edit(demo, db, client_for, who):
    """Regression: anyone who could read a piece of evidence (Gold, Management through an action
    request, a service account) could PATCH it with an empty body, which bumped the board's
    activity time and told its viewers it changed."""
    ids = board_2_ids(demo, db)
    body = {"action_key": "block_ip_firewall", "target": "203.0.113.87", "evidence_ids": [ids["ev"]]}
    task = client_for("alice").ok("post", f"/v1/investigations/{ids['inv']}/action-requests", json=body)["id"]
    client_for("ivy").ok("post", f"/v1/action-requests/{task}/endorse", json={})
    client_for("mara").ok("post", f"/v1/action-requests/{task}/approve", json={})  # both may now read the evidence
    db.expire_all()
    before = db.get(Investigation, ids["inv"]).last_activity_at

    r = client_for(who).patch(f"/v1/evidence/{ids['ev']}", json={})

    db.expire_all()
    assert r.status_code == HTTPStatus.FORBIDDEN
    assert db.get(Investigation, ids["inv"]).last_activity_at == before


@pytest.mark.regression
@pytest.mark.parametrize("path", ["/v1/techniques", "/v1/techniques/T1053.005"])
def test_regression_a_teams_technique_use_needs_reports_read(app, demo, client_for, path):
    """Regression: a service account with no scope read a team's boards and TTP reports on a
    technique (`?workspace_id=`), which SPEC 1.4 opens with reports:read only."""
    headers = _bearer(app, client_for("admin"), [])

    r = TestClient(app).get(path, params={"workspace_id": demo["ws"]["blue-1"].id}, headers=headers)

    assert r.status_code == HTTPStatus.FORBIDDEN
    assert "Suspicious scheduled task" not in r.text


@pytest.mark.regression
def test_regression_a_resolved_template_needs_reports_read(app, demo, client_for):
    """Regression: the template list needed reports:read but a resolved template did not."""
    headers = _bearer(app, client_for("admin"), [])

    r = TestClient(app).get("/v1/ttp-templates/resolve", params={"attack_id": "T1059"}, headers=headers)

    assert r.status_code == HTTPStatus.FORBIDDEN


@pytest.mark.regression
@pytest.mark.parametrize("who", ["bob", "mara"])
def test_regression_who_cannot_read_the_board_cannot_learn_its_gold_question_exists(demo, db, client_for, who):
    """Regression: resolving another team's Ask-Gold question answered 403, not 404, so it told
    the caller the question existed."""
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    asr = db.scalar(select(AssistanceRequest.id).where(AssistanceRequest.investigation_id == b2.id))

    r = client_for(who).post(f"/v1/gold/assistance/{asr}/resolve")

    assert r.status_code == HTTPStatus.NOT_FOUND


@pytest.mark.regression
@pytest.mark.parametrize(
    "call",
    [
        ("post", "/v1/workspaces/{ws}/systems", {"label": "INTEL-1"}),
        ("put", "/v1/workspaces/{ws}/map/positions", {"positions": []}),
        ("post", "/v1/workspaces/{ws}/investigations", {"title": "Intel's board"}),
        ("post", "/v1/workspaces/{ws}/investigations/deconflict", {"title": "Scheduled task"}),
    ],
)
def test_regression_intel_is_refused_not_hidden_on_a_teams_member_routes(demo, db, client_for, call):
    """Regression: Intel, which reads every workspace, got 404 from a team's member-only routes
    instead of 403 (SPEC conventions: visible but not allowed is 403)."""
    ids = board_2_ids(demo, db)

    r = ask(client_for("ivy"), call, ids)

    assert r.status_code == HTTPStatus.FORBIDDEN


@pytest.mark.regression
def test_regression_service_accounts_may_not_replay_an_actor(app, demo, client_for):
    """Regression: a service account with reports:read got an actor replay (empty), though SPEC 1.3
    gives service accounts no actor replay."""
    headers = _bearer(app, client_for("admin"), ["reports:read"])
    spider = next(a for a in client_for("ivy").ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")

    r = TestClient(app).get(f"/v1/threat-actors/{spider['id']}/replay", headers=headers)

    assert r.status_code == HTTPStatus.FORBIDDEN


# ---- product decisions (SPEC 1.2, 1.4) ----------------------------------------------------


@pytest.mark.regression
def test_regression_kd53_gold_lists_only_its_tasks_among_a_boards_requests(demo, client_for):
    """Regression KD-53: Gold reading a board listed every action request on it (raised, declined,
    routed to other groups); SPEC 1.2 gives Gold only approved, executed or failed requests in its groups."""
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")  # a raised request for Gold's group
    alice = client_for("alice")
    body = {"action_key": "block_ip_firewall", "target": "203.0.113.86", "justification": "C2"}
    task = alice.ok("post", f"/v1/investigations/{b2.id}/action-requests", json=body)["id"]
    client_for("ivy").ok("post", f"/v1/action-requests/{task}/endorse", json={})
    client_for("mara").ok("post", f"/v1/action-requests/{task}/approve", json={})

    rows = client_for("gus").ok("get", f"/v1/investigations/{b2.id}/action-requests")

    assert [r["id"] for r in rows] == [task]


@pytest.mark.regression
def test_regression_kd54_a_service_account_reads_its_own_audit_entries(app, demo, client_for):
    """Regression KD-54: SPEC 1.2 said service accounts read no audit entries, while the API answered
    them with their own; everyone, service accounts included, reads their own."""
    headers = _bearer(app, client_for("admin"), ["reports:read"])
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    ev = TestClient(app).get(f"/v1/investigations/{b2.id}/evidence", headers=headers).json()[0]
    TestClient(app).get(f"/v1/evidence/{ev['id']}/download", headers=headers)  # audited as evidence.downloaded

    r = TestClient(app).get("/v1/admin/audit/mine", headers=headers)

    assert r.status_code == HTTPStatus.OK and "evidence.downloaded" in {e["action"] for e in r.json()}


@pytest.mark.regression
@pytest.mark.parametrize("scope", ["investigation", "campaign"])
def test_regression_kd55_events_read_alone_replays_a_board(app, demo, client_for, scope):
    """Regression KD-55: a board's events needed only events:read, but its replay reports:read too;
    events:read alone opens a board's events and its replays (SPEC 1.4)."""
    headers = _bearer(app, client_for("admin"), ["events:read"])
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")

    r = TestClient(app).get("/v1/replay", params={"scope": scope, "investigation_id": b2.id}, headers=headers)

    assert r.status_code == HTTPStatus.OK and r.json()["steps"]


@pytest.mark.regression
def test_regression_kd55_events_read_alone_replays_a_workspace(app, demo, client_for):
    """Regression KD-55: a workspace replay with events:read alone came back empty."""
    headers = _bearer(app, client_for("admin"), ["events:read"])

    r = TestClient(app).get(
        "/v1/replay", params={"scope": "workspace", "workspace_id": demo["ws"]["blue-1"].id}, headers=headers
    )

    assert r.status_code == HTTPStatus.OK and r.json()["steps"]


@pytest.mark.parametrize(
    ("path", "scope"),
    [
        ("/v1/workspaces/{ws}/bulletins", "reports:read"),
        ("/v1/workspaces/{ws}/people", "reports:read"),
        ("/v1/workspaces/{ws}/cop/releases", "systems:read"),
        ("/v1/workspaces/{ws}/cop/lookup?value=WKS-HR-02", "systems:read"),
    ],
)
def test_a_service_account_reads_a_workspaces_bulletins_people_and_cop_releases_with_a_read_scope(
    app, demo, client_for, path, scope
):
    admin, url = client_for("admin"), path.format(ws=demo["ws"]["blue-1"].id)

    without = TestClient(app).get(url, headers=_bearer(app, admin, ["feed:read"]))
    granted = TestClient(app).get(url, headers=_bearer(app, admin, [scope]))

    assert (without.status_code, granted.status_code) == (HTTPStatus.FORBIDDEN, HTTPStatus.OK)
    assert scope in without.json()["detail"]


def test_service_accounts_never_see_review_internals(app, demo, db, client_for):
    b3 = inv_by_prefix(demo, "Password spraying")  # its report is under review by the Fusion cell
    ttp = db.scalar(select(TTPReport.id).where(TTPReport.investigation_id == b3.id))
    headers = _bearer(app, client_for("admin"), ["reports:read"])

    r = TestClient(app).get(f"/v1/ttp-reports/{ttp}", headers=headers)

    assert r.status_code == HTTPStatus.OK and r.json()["status_label"]["label"] == "Under review: Fusion cell"
    assert not {"stage", "held", "version_draft"} & r.json().keys()
