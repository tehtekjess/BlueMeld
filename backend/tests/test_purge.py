"""Sanitizing (SPEC 4.25): the purge destroys an archived organization's stored files and every row of
it, leaves another organization on the server untouched, checks that nothing of it is left, and
returns the record the firm keeps. The organization's own row goes only once the check passes, so a
purge that left something can be run again to finish. It is refused before the incident is archived,
under a legal hold, and for a handover SHA-256 the incident never had."""

from __future__ import annotations

from typing import Any

import pytest
from purge_kit import HANDOVER_SHA256, archived, handed_over
from sqlalchemy import func, select, text

from bluemeld.boards.models import Investigation
from bluemeld.core.models import AuditLog, OidcState, Organization
from bluemeld.core.request_errors import StateError
from bluemeld.incident import purge as purge_module
from bluemeld.incident.org_rows import count_rows, delete_rows, org_tables
from bluemeld.incident.purge import LEGAL_HOLD, NO_SUCH_HANDOVER, NOT_ARCHIVED, PurgeInterruptedError, purge
from bluemeld.integrations.models import Job
from bluemeld.storage import LocalStorage, get_storage, set_storage

from helpers import new_board
from small_org import SmallOrg


def _rows_of(db: Any, org_id: str) -> dict[str, int]:
    return {t.name: n for t in org_tables() if (n := count_rows(db, t, org_id))}


def _files_of(org_id: str) -> list[str]:
    return get_storage().keys(f"{org_id}/")


def _org_exists(db: Any, org_id: str) -> bool:
    return bool(db.scalar(select(func.count()).where(Organization.id == org_id)))


# ---- the purge ----------------------------------------------------------------------------------


def test_the_purge_destroys_the_organization_and_spares_another(app, demo, db):
    other = SmallOrg(app, db)
    new_board(other.lead, other.ws_id)
    other_rows, other_files = _rows_of(db, other.org_id), _files_of(other.org_id)
    demo_id = demo["org"].id
    assert _files_of(demo_id) and other_files

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["check"] == "passed"
    assert _rows_of(db, demo_id) == {} and _files_of(demo_id) == [] and not _org_exists(db, demo_id)
    assert (_rows_of(db, other.org_id), _files_of(other.org_id)) == (other_rows, other_files)
    assert record["server_state_deleted"] == {}  # another organization still uses the server


def test_the_record_says_what_was_destroyed(demo, db):
    org = archived(db, demo["org"])
    handed_over(db, org)
    rows_before, files_before = _rows_of(db, org.id), _files_of(org.id)

    record = purge(db, org, handover_sha256=HANDOVER_SHA256)

    assert record["organization"]["id"] == org.id and record["organization"]["slug"] == "demo"
    assert record["organization"]["archived_at"] is not None
    assert record["rows_deleted"] == {**rows_before, "organizations": 1}
    assert record["files_deleted"] == len(files_before)
    assert record["handover_sha256"] == HANDOVER_SHA256
    assert record["purged_by"] == "the bluemeld purge-org command, on the server"
    assert record["left"] == {"rows": {}, "files": [], "kept_files": [], "scratch_databases": []}
    started, finished = record["started_at"], record["finished_at"]
    assert record["bluemeld_version"] and started is not None and finished is not None and started <= finished


def test_the_last_organization_takes_the_servers_sign_ins_and_jobs_with_it(demo, db):
    db.add(OidcState(state="s-1", nonce="n", code_verifier="v"))
    db.add(Job(kind="coach", payload={}, org_id=None))
    db.commit()

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["server_state_deleted"] == {"jobs": 1, "oidc_states": 1}
    assert db.scalar(select(func.count()).select_from(OidcState)) == 0


def test_jobs_from_before_0018_that_name_the_organization_go_too(app, demo, db):
    """Regression: a finished job from before migration 0018 has no `org_id`, so a purge on a server
    with another organization left it, with the analyst's question in its payload, and passed."""
    SmallOrg(app, db)
    board = db.scalars(select(Investigation).where(Investigation.org_id == demo["org"].id)).first()
    theirs = Job(kind="coach", status="done", org_id=None, payload={"investigation_id": board.id, "message": "IOC"})
    someone_elses = Job(kind="coach", status="done", org_id=None, payload={"investigation_id": "inv_other"})
    db.add_all([theirs, someone_elses])
    db.commit()

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["check"] == "passed" and record["rows_deleted"]["jobs"] >= 1
    assert [j.id for j in db.scalars(select(Job).where(Job.org_id.is_(None))).all()] == [someone_elses.id]


# ---- when something is left ---------------------------------------------------------------------


def test_files_a_lock_keeps_are_listed_and_a_second_purge_finishes_once_it_ends(demo, db, tmp_env):
    org_id = demo["org"].id
    set_storage(LocalStorage(tmp_env["objects"], lock_days=30))  # every demo file was written just now
    files = _files_of(org_id)

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["check"] == "failed" and record["files_deleted"] == 0
    assert [f["key"] for f in record["left"]["kept_files"]] == files
    assert all(f["locked_until"] for f in record["left"]["kept_files"])
    assert not record["left"]["rows"] and _org_exists(db, org_id)  # archived and empty, to finish later
    set_storage(LocalStorage(tmp_env["objects"]))  # the lock has ended
    db.expire_all()
    again = purge(db, db.get(Organization, org_id), handover_sha256=None)
    assert again["check"] == "passed" and again["files_deleted"] == len(files) and not _org_exists(db, org_id)


def test_a_row_the_purge_missed_fails_the_check_and_keeps_the_organization(demo, db, monkeypatch):
    real = delete_rows
    monkeypatch.setattr(purge_module, "delete_rows", lambda d, t, o: 0 if t.name == "audit_log" else real(d, t, o))

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["check"] == "failed" and record["left"]["rows"]["audit_log"] > 0
    assert _org_exists(db, demo["org"].id)


def test_a_file_the_store_says_it_deleted_but_kept_fails_the_check(demo, db, monkeypatch):
    monkeypatch.setattr(LocalStorage, "delete", lambda self, key: None)

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["check"] == "failed" and record["left"]["files"] == _files_of(demo["org"].id)


def test_an_interrupted_purge_says_what_it_deleted_and_keeps_its_rows(demo, db, monkeypatch):
    org = archived(db, demo["org"])
    rows = _rows_of(db, org.id)
    files = _files_of(org.id)

    def fails(*_: Any) -> int:
        raise OSError("the database went away")

    monkeypatch.setattr(purge_module, "delete_rows", fails)

    with pytest.raises(PurgeInterruptedError) as stopped:
        purge(db, org, handover_sha256=None)

    assert stopped.value.record["check"] == "interrupted"
    assert stopped.value.record["files_deleted"] == len(files) and stopped.value.record["finished_at"]
    assert _rows_of(db, org.id) == rows


def test_the_check_finds_a_handover_scratch_database(demo, db, monkeypatch):
    monkeypatch.setattr(purge_module, "is_postgres", lambda _db: True)
    monkeypatch.setattr(purge_module, "SCRATCH_DATABASES", text("SELECT 'bluemeld_handover_123'"))

    record = purge(db, archived(db, demo["org"]), handover_sha256=None)

    assert record["check"] == "failed" and record["left"]["scratch_databases"] == ["bluemeld_handover_123"]


# ---- refusals -----------------------------------------------------------------------------------


def test_a_purge_is_refused_before_the_incident_isarchived(demo, db):
    rows = _rows_of(db, demo["org"].id)

    with pytest.raises(StateError, match=NOT_ARCHIVED):
        purge(db, demo["org"], handover_sha256=None)

    assert _rows_of(db, demo["org"].id) == rows


@pytest.mark.parametrize("held", ["organization", "board"])
def test_a_purge_is_refused_under_a_legal_hold(demo, db, held):
    org = demo["org"]
    if held == "organization":
        org.legal_hold = True
    else:
        db.scalars(select(Investigation).where(Investigation.org_id == org.id)).first().legal_hold = True
    db.commit()
    files = _files_of(org.id)

    with pytest.raises(StateError, match=LEGAL_HOLD):
        purge(db, archived(db, org), handover_sha256=None)

    assert _files_of(org.id) == files and _org_exists(db, org.id)


@pytest.mark.parametrize("built", ["never", "with-another-hash", "before-it-was-archived-again"])
def test_a_handover_hash_the_archived_incident_never_had_is_refused(demo, db, built):
    org = archived(db, demo["org"])
    if built == "with-another-hash":
        handed_over(db, org, "b" * 64)
    elif built == "before-it-was-archived-again":
        handed_over(db, org)
        org.archived_at = None
        db.commit()
        archived(db, org)

    with pytest.raises(StateError, match=NO_SUCH_HANDOVER):
        purge(db, org, handover_sha256=HANDOVER_SHA256)

    assert _org_exists(db, org.id)
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.org_id == org.id)) > 0
