"""`bluemeld close-out` (SPEC 4.17): the package on standard output only once it is whole, a summary
with the package's marking on standard error, the refusals, and a board made while it is built."""

from __future__ import annotations

from typing import Any

import pytest
from closeout_kit import closed_out, csv_rows, reports, sums_check_out, unzip
from sqlalchemy import select

from bluemeld import cli
from bluemeld.boards.models import Evidence, Investigation
from bluemeld.config import get_settings
from bluemeld.core.models import AuditLog
from bluemeld.incident import closeout_files
from bluemeld.reports.exports import replay as replay_export
from bluemeld.storage import get_storage

from helpers import new_board


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def test_the_command_line_writes_the_package_and_a_summary(demo, db, database, capsysbinary, replay_player):
    status = cli.main(["close-out", "--org", demo["org"].slug])

    out, err = capsysbinary.readouterr()
    z = unzip(out)
    entry = closed_out(db)
    summary = err.decode().splitlines()
    assert status == 0
    assert sums_check_out(z) and reports(z)
    assert "the bluemeld close-out command, on the server" in z.read("README.txt").decode()
    assert summary[0].startswith(f"Built the close-out package of {demo['org'].slug}: ")
    assert " versions (0 as PDF only), " in summary[0] and summary[0].endswith(" audit entries.")
    assert summary[1].startswith("Handle the whole package as TLP:RED")
    assert summary[2].startswith("The incident is not archived, so its data may still change: archive it")
    assert (entry.actor_kind, entry.actor_id) == ("system", None)


def test_the_command_line_builds_an_archived_incidents_package_with_a_mismatch_audited(
    demo, db, database, capsysbinary, client_for, replay_player
):
    changed = db.scalar(select(Evidence).join(Investigation).where(Investigation.org_id == demo["org"].id).limit(1))
    assert changed is not None and changed.storage_key
    archived_at = client_for("admin").ok("post", "/v1/admin/organization/archive")["archived_at"]
    get_storage().delete(changed.storage_key)
    get_storage().put(changed.storage_key, b"not what was uploaded")

    status = cli.main(["close-out", "--org", demo["org"].slug])

    out, err = capsysbinary.readouterr()
    z = unzip(out)
    assert status == 0
    assert f"Archived:            {archived_at}, by Admin" in z.read("README.txt").decode()
    assert f"The incident was archived {archived_at}: the package is final." in err.decode()
    assert db.scalar(select(AuditLog.target_id).where(AuditLog.action == "evidence.hash_mismatch")) == changed.id
    assert closed_out(db).detail["archived_at"] == archived_at


def test_the_command_line_leaves_out_reports_above_max_tlp(demo, db, database, capsysbinary, replay_player):
    status = cli.main(["close-out", "--org", demo["org"].slug, "--max-tlp", "GREEN"])

    out, err = capsysbinary.readouterr()
    z = unzip(out)
    assert status == 0
    assert not reports(z)  # every demo version is marked above GREEN
    assert "Reports up to TLP:GREEN" in z.read("README.txt").decode()
    assert " above TLP:GREEN left out)" in err.decode()
    assert closed_out(db).detail["max_tlp"] == "GREEN"


def test_the_command_line_warns_of_evidence_files_it_could_not_check(
    demo, db, database, capsysbinary, monkeypatch, replay_player
):
    monkeypatch.setattr(closeout_files, "check_file", lambda _ev: closeout_files.FileCheck.MISSING)

    cli.main(["close-out", "--org", demo["org"].slug])

    warning = capsysbinary.readouterr()[1].decode().splitlines()[-1]
    assert warning.startswith("Check evidence-index.csv: ")
    assert " evidence files are missing, unreadable or changed (missing " in warning


def test_the_command_line_refuses_an_unknown_organization(demo, database, capsysbinary, replay_player):
    with pytest.raises(SystemExit) as stopped:
        cli.main(["close-out", "--org", "nobody"])

    out, err = capsysbinary.readouterr()
    assert stopped.value.code == 1
    assert (out, err.decode()) == (b"", "bluemeld close-out: there is no organization with the slug nobody.\n")


def test_the_command_line_refuses_a_missing_player_before_writing(
    demo, database, capsysbinary, monkeypatch, tmp_path, temp_dir
):
    monkeypatch.setattr(replay_export, "PLAYER_PATH", tmp_path / "missing.js")

    with pytest.raises(SystemExit) as stopped:
        cli.main(["close-out", "--org", demo["org"].slug])

    out, err = capsysbinary.readouterr()
    assert (stopped.value.code, out) == (1, b"")
    assert err.decode() == "bluemeld close-out: the standalone replay player is not built; run the frontend build.\n"
    assert not list(temp_dir.iterdir())


def test_a_failure_while_building_leaves_nothing_on_standard_output(
    demo, database, capsysbinary, monkeypatch, replay_player, temp_dir
):
    def broken(*_args: Any) -> int:
        raise RuntimeError("the database went away")

    monkeypatch.setattr(closeout_files, "write_audit_log", broken)

    with pytest.raises(RuntimeError):
        cli.main(["close-out", "--org", demo["org"].slug])

    assert capsysbinary.readouterr()[0] == b""
    assert not list(temp_dir.iterdir())


def test_a_board_made_while_the_package_is_built_is_named_in_it(
    demo, database, capsysbinary, monkeypatch, client_for, replay_player
):
    lee = client_for("lee")
    write_timeline = closeout_files.write_timeline
    made: dict[str, str] = {}

    def board_first(*args: Any) -> int:
        board = new_board(lee, demo["ws"]["blue-1"].id, title="Made mid-build", complete=False)
        lee.ok("post", f"/v1/investigations/{board['id']}/events", json={"kind": "other", "description_analyst": "x"})
        made["evidence"] = board["evidence"]["id"]
        return write_timeline(*args)

    monkeypatch.setattr(closeout_files, "write_timeline", board_first)

    status = cli.main(["close-out", "--org", demo["org"].slug])

    z = unzip(capsysbinary.readouterr()[0])
    evidence = {r["evidence_id"]: r for r in csv_rows(z, "evidence-index.csv")}
    assert status == 0
    assert "Made mid-build" in {r["board_title"] for r in csv_rows(z, "timeline.csv")}
    assert evidence[made["evidence"]]["board_title"] == "Made mid-build"
