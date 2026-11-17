"""The worker's housekeeping (retention of closed boards, expired sessions and abandoned OIDC
sign-ins) and its loop, which outlives a failing round. Clocks and the object store are faked at
the worker's boundary; nothing sleeps."""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from bluemeld import storage, worker
from bluemeld.actions.models import ActionRequest, AssistanceRequest
from bluemeld.agents.models import AgentMessage
from bluemeld.boards.models import (
    Card,
    CardRevision,
    Event,
    Evidence,
    Hypothesis,
    Investigation,
    InvestigationMember,
    Remediation,
)
from bluemeld.config import get_settings
from bluemeld.core.models import OidcState
from bluemeld.db import utcnow
from bluemeld.observables.models import InvestigationObservable
from bluemeld.reports.models import Review, ReviewGap, Version
from bluemeld.storage import LocalStorage, get_storage
from bluemeld.ttp.models import TTPReport
from bluemeld.worker import Worker, clean_sessions, retention_sweep

from agents_testkit import FlakyStorage, Team, other_team
from conftest import run_jobs
from helpers import URGENT_BLOCK_REQUEST, close_new_board, new_board, to_management

RETENTION_DAYS = 30


@pytest.fixture
def team(app, db):
    return other_team(app, db)


@pytest.fixture
def now(monkeypatch):
    """The worker's wall clock, held where a test sets it."""
    clock = SimpleNamespace(at=utcnow())
    monkeypatch.setattr(worker, "utcnow", lambda: clock.at)
    return clock


def _closed_board(team: Team, db: Session) -> tuple[str, str, datetime]:
    """A closed board with evidence in the store: its id, the evidence's object key, and when it closed."""
    inv = close_new_board(team.lead, team.ws_id, db)
    ev = db.scalar(select(Evidence).where(Evidence.investigation_id == inv.id))
    assert inv.closed_at is not None and ev is not None and ev.storage_key
    return inv.id, ev.storage_key, inv.closed_at


def _with_retention(team: Team, **settings: Any) -> None:
    team.admin.ok("put", "/v1/admin/organization", json={"retention_days": RETENTION_DAYS, **settings})


def _board_status(team: Team, inv_id: str) -> int:
    return team.lead.get(f"/v1/investigations/{inv_id}").status_code


# ---- retention ------------------------------------------------------------------------------


def test_closed_board_past_retention_is_removed_with_its_evidence(team, db, now):
    _with_retention(team)
    inv_id, key, closed_at = _closed_board(team, db)
    now.at = closed_at + timedelta(days=RETENTION_DAYS, seconds=1)

    removed = retention_sweep()

    assert removed == 1
    assert _board_status(team, inv_id) == 404
    assert not get_storage().exists(key)
    [entry] = team.admin.ok("get", "/v1/admin/audit", params={"action": "retention."})
    assert (entry["action"], entry["target_id"], entry["actor_kind"]) == ("retention.removed", inv_id, "system")


def test_closed_board_is_kept_until_its_retention_has_passed(team, db, now):
    _with_retention(team)
    inv_id, key, closed_at = _closed_board(team, db)
    now.at = closed_at + timedelta(days=RETENTION_DAYS)

    assert retention_sweep() == 0
    assert _board_status(team, inv_id) == 200 and get_storage().exists(key)


def test_board_on_legal_hold_is_kept(team, db, now):
    _with_retention(team)
    inv_id, _, closed_at = _closed_board(team, db)
    team.lead.ok("put", f"/v1/investigations/{inv_id}/legal-hold", json={"legal_hold": True})
    now.at = closed_at + timedelta(days=365)

    assert retention_sweep() == 0
    assert _board_status(team, inv_id) == 200


def test_organization_on_legal_hold_keeps_every_board(team, db, now):
    _with_retention(team, legal_hold=True)
    inv_id, _, closed_at = _closed_board(team, db)
    now.at = closed_at + timedelta(days=365)

    assert retention_sweep() == 0
    assert _board_status(team, inv_id) == 200


def test_organization_without_retention_keeps_every_board(team, db, now):
    inv_id, _, closed_at = _closed_board(team, db)
    now.at = closed_at + timedelta(days=3650)

    assert retention_sweep() == 0
    assert _board_status(team, inv_id) == 200


def test_open_board_is_never_removed(team, now):
    _with_retention(team)
    b = new_board(team.lead, team.ws_id, complete=False)
    now.at = utcnow() + timedelta(days=365)

    assert retention_sweep() == 0
    assert _board_status(team, b["id"]) == 200


def test_evidence_under_object_lock_stays_when_its_board_is_removed(team, db, now, tmp_env):
    _with_retention(team)
    inv_id, key, closed_at = _closed_board(team, db)
    storage.set_storage(LocalStorage(tmp_env["objects"], lock_days=RETENTION_DAYS * 12))
    now.at = closed_at + timedelta(days=RETENTION_DAYS, seconds=1)

    assert retention_sweep() == 1
    assert _board_status(team, inv_id) == 404 and get_storage().exists(key)


def _rows(db: Session, model: Any, column: Any, value: str) -> int:
    return int(db.scalar(select(func.count()).select_from(model).where(column == value)) or 0)


def _busy_board(team: Team, db: Session, *, accept: bool) -> tuple[str, str, str]:
    """A closed board holding every kind of row, with a TTP report forwarded to Management (and
    accepted with `accept`), a draft report beside it, and a card edited once. Returns the board's,
    the forwarded report's and its version's ids; the clock stands past the board's retention."""
    b = new_board(team.lead, team.ws_id)
    inv, tid = b["id"], b["ttp"]["id"]
    version = to_management(team.lead, team.intel, tid)
    if accept:
        team.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    note = team.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Beacon every 30s"})["id"]
    team.lead.ok("delete", f"/v1/cards/{note}/lock")
    assert team.lead.ok("patch", f"/v1/cards/{note}", json={"body": "Beacon every 60s"})["revision_count"] == 1
    team.lead.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": "T1059.001"})
    team.lead.ok("post", f"/v1/investigations/{inv}/hypotheses", json={"text": "C2 over HTTPS"})
    team.lead.ok("post", f"/v1/investigations/{inv}/remediations", json={"text": "Block the address"})
    team.lead.ok("post", f"/v1/investigations/{inv}/action-requests", json=URGENT_BLOCK_REQUEST)
    team.lead.ok(
        "post", f"/v1/investigations/{inv}/assistance-requests", json={"question": "Can you pull the EDR timeline?"}
    )
    run_jobs()
    team.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": "Done"})
    db.expire_all()
    closed = db.get(Investigation, inv)
    assert closed is not None and closed.closed_at is not None
    return inv, tid, version["id"]


def _board_rows(db: Session, inv: str) -> dict[str, int]:
    """How many rows of each kind the board still holds."""
    db.expire_all()
    return {
        "cards": _rows(db, Card, Card.investigation_id, inv),
        "card edit history": _rows(db, CardRevision, CardRevision.investigation_id, inv),
        "evidence": _rows(db, Evidence, Evidence.investigation_id, inv),
        "events": _rows(db, Event, Event.investigation_id, inv),
        "observable links": _rows(db, InvestigationObservable, InvestigationObservable.investigation_id, inv),
        "hypotheses": _rows(db, Hypothesis, Hypothesis.investigation_id, inv),
        "members": _rows(db, InvestigationMember, InvestigationMember.investigation_id, inv),
        "remediations": _rows(db, Remediation, Remediation.investigation_id, inv),
        "action requests": _rows(db, ActionRequest, ActionRequest.investigation_id, inv),
        "assistance requests": _rows(db, AssistanceRequest, AssistanceRequest.investigation_id, inv),
        "TTP reports": _rows(db, TTPReport, TTPReport.investigation_id, inv),
        "agent exchange log": _rows(db, AgentMessage, AgentMessage.investigation_id, inv),
    }


def _past_retention(db: Session, now: Any, inv: str) -> None:
    closed = db.get(Investigation, inv)
    assert closed is not None and closed.closed_at is not None
    now.at = closed.closed_at + timedelta(days=RETENTION_DAYS, seconds=1)


def test_retention_removes_everything_a_closed_board_holds_without_an_accepted_version(team, db, now):
    _with_retention(team)
    inv, tid, _ = _busy_board(team, db, accept=False)
    _past_retention(db, now, inv)

    retention_sweep()

    left = {
        **_board_rows(db, inv),
        "versions": _rows(db, Version, Version.ttp_report_id, tid),
        "reviews": _rows(db, Review, Review.ttp_report_id, tid),
        "gaps": _rows(db, ReviewGap, ReviewGap.ttp_report_id, tid),
    }
    assert left == dict.fromkeys(left, 0)
    assert _board_status(team, inv) == 404


@pytest.mark.parametrize("accept", [False, True], ids=["board deleted", "board kept for its report"])
def test_retention_removes_the_boards_coach_transcript(team, db, now, accept):
    """Regression: the coach's exchange log names its board without a foreign key, so it outlived the board."""
    _with_retention(team)
    inv, _, _ = _busy_board(team, db, accept=accept)
    board = db.get(Investigation, inv)
    assert board is not None
    db.add(AgentMessage(org_id=board.org_id, investigation_id=inv, agent="coach", trigger="on_demand", prompt_hash="0"))
    db.commit()
    _past_retention(db, now, inv)

    assert retention_sweep() == 1

    assert _rows(db, AgentMessage, AgentMessage.investigation_id, inv) == 0


def test_retention_keeps_an_accepted_report_and_its_versions_and_removes_the_rest(team, db, now):
    _with_retention(team)
    inv, tid, version_id = _busy_board(team, db, accept=True)
    keys = [e.storage_key for e in db.scalars(select(Evidence).where(Evidence.investigation_id == inv)).all()]
    _past_retention(db, now, inv)

    assert retention_sweep() == 1

    left = _board_rows(db, inv)
    assert left == {**dict.fromkeys(left, 0), "TTP reports": 1}
    assert _rows(db, Version, Version.ttp_report_id, tid) == 1
    assert not [k for k in keys if k and get_storage().exists(k)]
    board = team.lead.ok("get", f"/v1/investigations/{inv}")["investigation"]
    assert (board["raw_status"], board["summary"], board["assessment"]) == ("closed", "", "")
    assert team.mgmt.ok("get", f"/v1/management/versions/{version_id}")["state"] == "accepted"
    assert team.mgmt.get(f"/v1/versions/{version_id}/export?format=pdf").status_code == 200
    [entry] = team.admin.ok("get", "/v1/admin/audit", params={"action": "retention."})
    assert (entry["target_id"], entry["detail"]["kept_ttp_reports"]) == (inv, [tid])


def test_a_board_kept_for_its_reports_is_not_swept_again_until_something_is_added(team, db, now):
    _with_retention(team)
    inv, _, _ = _busy_board(team, db, accept=True)
    _past_retention(db, now, inv)
    retention_sweep()

    assert retention_sweep() == 0
    assert len(team.admin.ok("get", "/v1/admin/audit", params={"action": "retention."})) == 1


def test_a_kept_board_goes_once_its_last_accepted_version_is_recalled(team, db, now):
    _with_retention(team)
    inv, tid, _ = _busy_board(team, db, accept=True)
    _past_retention(db, now, inv)
    retention_sweep()
    team.lead.ok("post", f"/v1/ttp-reports/{tid}/withdraw", json={"reason": "Duplicate"})  # recalls the version

    assert retention_sweep() == 1

    assert _board_status(team, inv) == 404
    assert _rows(db, Version, Version.ttp_report_id, tid) == 0


def test_retention_never_removes_draft_or_merged_boards(team, db, now):
    _with_retention(team)
    draft = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/intake", json={"payload": {"title": "From the SIEM"}})
    survivor = new_board(team.lead, team.ws_id, complete=False)["id"]
    merged = new_board(team.lead, team.ws_id, title="Same beacon", complete=False)["id"]
    team.lead.ok("post", f"/v1/investigations/{merged}/merge", json={"into_id": survivor})
    now.at = utcnow() + timedelta(days=3650)

    retention_sweep()

    assert (_board_status(team, draft["id"]), _board_status(team, merged)) == (200, 200)


def test_a_removed_boards_number_is_not_given_again(team, db, now):
    _with_retention(team)
    inv_id, _, closed_at = _closed_board(team, db)
    removed = db.get(Investigation, inv_id)
    assert removed is not None
    now.at = closed_at + timedelta(days=RETENTION_DAYS, seconds=1)
    retention_sweep()

    nxt = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Next"})

    assert nxt["investigation"]["number"] == removed.number + 1


# ---- sessions and sign-ins ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("later", "signed_in"),
    [(timedelta(hours=11, minutes=59), True), (timedelta(hours=12, seconds=1), False)],
    ids=["before-expiry", "after-expiry"],
)
def test_expired_sessions_are_deleted(team, now, later, signed_in):
    team.lead.ok("get", "/v1/me")
    now.at = utcnow() + later

    clean_sessions()

    assert (team.lead.get("/v1/me").status_code == 200) is signed_in


@pytest.mark.parametrize(
    ("later", "signed_in"),
    [(timedelta(minutes=59), True), (timedelta(hours=1, seconds=1), False)],
    ids=["before-expiry", "after-expiry"],
)
def test_sessions_last_the_configured_hours(team, now, monkeypatch, later, signed_in):
    monkeypatch.setattr(get_settings(), "session_hours", 1)
    team.lead.ok("get", "/v1/me")
    now.at = utcnow() + later

    clean_sessions()

    assert (team.lead.get("/v1/me").status_code == 200) is signed_in


@pytest.mark.parametrize(
    ("age", "kept"),
    [(timedelta(minutes=15), True), (timedelta(minutes=15, seconds=1), False)],
    ids=["fifteen-minutes-old", "just-older"],
)
def test_oidc_sign_ins_left_unfinished_for_fifteen_minutes_are_dropped(app, db, now, age, kept):
    db.add(OidcState(state="state-1", nonce="nonce-1", code_verifier="verifier-1", created_at=now.at - age))
    db.commit()

    clean_sessions()

    db.expire_all()
    assert (db.get(OidcState, "state-1") is not None) is kept


# ---- the loop -------------------------------------------------------------------------------


def test_loop_logs_a_failing_round_and_goes_on_to_the_next(team, db, now, tmp_env, monkeypatch, caplog):
    _with_retention(team)
    inv_id, _, closed_at = _closed_board(team, db)
    now.at = closed_at + timedelta(days=RETENTION_DAYS, seconds=1)
    loop = Worker()
    storage.set_storage(FlakyStorage(tmp_env["objects"], failures=1, on_delete=loop.stop))
    readings = iter([10 * 3600.0, 12 * 3600.0])  # each round more than an hour after the last
    monkeypatch.setattr(worker, "time", SimpleNamespace(monotonic=lambda: next(readings)))
    monkeypatch.setattr(get_settings(), "worker_poll_seconds", 0)

    with caplog.at_level(logging.ERROR, logger="bluemeld.worker"):
        loop.run()

    assert [(r.name, r.getMessage()) for r in caplog.records] == [("bluemeld.worker", "worker tick failed")]
    failure = caplog.records[0].exc_info
    assert failure is not None and isinstance(failure[1], OSError)
    db.expire_all()
    assert db.get(Investigation, inv_id) is None  # the second round's sweep removed it


def test_worker_runs_on_its_own_thread_until_stopped(app):
    loop = Worker()

    loop.start()
    running = {t.name for t in threading.enumerate()}
    loop.stop()

    assert "bluemeld-worker" in running
    assert "bluemeld-worker" not in {t.name for t in threading.enumerate()}
