"""The close-out package through the Admin download (SPEC 4.17): every accepted version as PDF and
standalone replay, the timeline, the evidence index with every file read back, the action and audit
logs, the README with the package's marking, and SHA256SUMS. `bluemeld close-out` is in
test_closeout_cli.py."""

from __future__ import annotations

import io
import json
import zipfile
from typing import TYPE_CHECKING

from closeout_kit import PLAYER_MISSING, closed_out, csv_rows, reports, sums_check_out, unzip
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.boards.models import Evidence, Investigation
from bluemeld.core.models import AuditLog
from bluemeld.incident.closeout import build_closeout
from bluemeld.reports.exports import replay as replay_export
from bluemeld.reports.models import Version, VersionState
from bluemeld.storage import StorageReadError, get_storage

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, new_board, to_management
from small_org import SmallOrg, another_org

if TYPE_CHECKING:
    from conftest import Demo

# Whose word an urgent approval rests on (SPEC 2.9).
COMMANDERS_WORD = {"kind": "delegated", "by": "Dana Reyes (incident commander)", "via": "call"}


def _package(admin: UserClient, org_id: str, **params: str) -> zipfile.ZipFile:
    r = admin.get(f"/v1/organizations/{org_id}/close-out", params=params)
    assert r.status_code == 200, r.text
    return unzip(r.content)


def _version(db: Session, demo: Demo, attack_id: str) -> Version:
    """The latest version of the demo TTP report for this technique."""
    ver = db.scalar(
        select(Version)
        .where(Version.org_id == demo["org"].id, Version.attack_id == attack_id)
        .order_by(Version.number.desc())
    )
    assert ver is not None, attack_id
    return ver


def _accepted(db: Session, demo: Demo) -> list[Version]:
    return list(
        db.scalars(
            select(Version).where(Version.org_id == demo["org"].id, Version.state == VersionState.ACCEPTED)
        ).all()
    )


def _evidence(db: Session, demo: Demo, n: int) -> list[Evidence]:
    """The first `n` live evidence items of the demo that have a stored file."""
    return list(
        db.scalars(
            select(Evidence)
            .join(Investigation, Investigation.id == Evidence.investigation_id)
            .where(
                Investigation.org_id == demo["org"].id,
                Evidence.tombstoned_at.is_(None),
                Evidence.storage_key.is_not(None),
            )
            .order_by(Evidence.id)
            .limit(n)
        ).all()
    )


class _NoSeek(io.BytesIO):
    """A stream that takes bytes but can't tell or seek, as a pipe."""

    def tell(self) -> int:
        raise OSError("a pipe can't tell")

    def seekable(self) -> bool:
        return False


# ---- what the package holds -------------------------------------------------------------------------


def test_the_package_holds_every_accepted_version_as_pdf_and_replay(demo, db, client_for, replay_player):
    accepted = _accepted(db, demo)

    z = _package(client_for("admin"), demo["org"].id)

    names = reports(z)
    pdfs = {n for n in names if n.endswith(".pdf")}
    assert accepted and len(pdfs) == len(accepted)
    assert names - pdfs == {n.removesuffix(".pdf") + ".replay.html" for n in pdfs}
    assert all(z.read(f"reports/{n}").startswith(b"%PDF") for n in pdfs)
    assert all(b"window.__player" in z.read(f"reports/{n}") for n in names - pdfs)


def test_a_recalled_version_is_left_out(demo, db, client_for, replay_player):
    admin = client_for("admin")
    before = reports(_package(admin, demo["org"].id))
    recalled = _version(db, demo, "T1071.001")
    assert recalled.state == VersionState.ACCEPTED

    client_for("ian").ok("post", f"/v1/intel/versions/{recalled.id}/recall", json={"reason": "Wrong host."})

    after = reports(_package(admin, demo["org"].id))
    assert len(before - after) == 2  # its PDF and its replay
    assert all(f"-v{recalled.number}-TLP-{recalled.tlp}." in n for n in before - after)
    assert after < before


def test_the_readme_says_what_the_package_is_who_built_it_and_its_marking(demo, client_for, replay_player):
    z = _package(client_for("admin"), demo["org"].id)

    readme = z.read("README.txt").decode()
    assert "BlueMeld close-out package" in readme
    assert f"{demo['org'].name} ({demo['org'].slug})" in readme
    assert "Built by:            Admin (admin@demo.test)" in readme
    assert "Marking:             TLP:RED" in readme  # the demo's Kerberoasting version, still with Management
    assert "Handle the whole package as TLP:RED" in readme
    assert "Versions the Fusion cell recalled are left out" in readme  # in the organization's labels
    assert all(f in readme for f in ("timeline.csv", "evidence-index.csv", "action-log.json", "sha256sum -c"))


def test_sha256sums_checks_every_other_file(demo, client_for, replay_player):
    z = _package(client_for("admin"), demo["org"].id)

    assert sums_check_out(z)


def test_a_red_version_without_the_setting_comes_as_pdf_only(demo, db, client_for, replay_player):
    kerb = _version(db, demo, "T1558.003")
    assert kerb.tlp == "RED"
    client_for("casey").ok("post", f"/v1/management/versions/{kerb.id}/accept")
    admin = client_for("admin")

    z = _package(admin, demo["org"].id)

    red = {n for n in reports(z) if "TLP-RED" in n}
    assert len(red) == 1 and red.pop().endswith(".pdf")
    assert "Reports as PDF only" in z.read("README.txt").decode()
    admin.ok("put", "/v1/admin/organization", json={"allow_restricted_html_export": True})
    assert len({n for n in reports(_package(admin, demo["org"].id)) if "TLP-RED" in n}) == 2


def test_an_amber_strict_version_without_the_setting_comes_as_pdf_only(demo, client_for, replay_player):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    version = to_management(lee, ian, board["ttp"]["id"], tlp="AMBER+STRICT")
    client_for("casey").ok("post", f"/v1/management/versions/{version['id']}/accept")

    z = _package(client_for("admin"), demo["org"].id)

    strict = {n for n in reports(z) if "TLP-AMBER-STRICT" in n}
    assert len(strict) == 1 and strict.pop().endswith(".pdf")


def test_max_tlp_leaves_out_versions_marked_above_it(demo, db, client_for, replay_player):
    kerb = _version(db, demo, "T1558.003")
    client_for("casey").ok("post", f"/v1/management/versions/{kerb.id}/accept")

    z = _package(client_for("admin"), demo["org"].id, max_tlp="AMBER")

    readme = z.read("README.txt").decode()
    entry = closed_out(db)
    assert reports(z) and not any("TLP-RED" in n for n in reports(z))
    assert "1 accepted version marked above\nit was left out" in readme
    assert "share only the\nreports/ folder" in readme
    assert "Marking:             TLP:RED" in readme  # the records still hold the RED material
    assert (entry.detail["max_tlp"], entry.detail["above_max_tlp"], entry.detail["marking"]) == ("AMBER", 1, "RED")


def test_an_unknown_max_tlp_is_refused_and_leaves_no_temporary_file(demo, client_for, replay_player, temp_dir):
    r = client_for("admin").get(f"/v1/organizations/{demo['org'].id}/close-out", params={"max_tlp": "PURPLE"})

    assert r.status_code == 422
    assert r.json()["detail"].startswith("The TLP must be one of")
    assert not list(temp_dir.iterdir())


def test_the_package_can_be_written_to_a_stream_that_cannot_seek(demo, db, replay_player):
    out = _NoSeek()

    build_closeout(db, None, demo["org"], out)

    z = unzip(out.getvalue())
    assert z.testzip() is None and sums_check_out(z)


# ---- the record files -------------------------------------------------------------------------------


def test_the_timeline_is_in_time_order_with_unknown_times_last(demo, client_for, replay_player):
    lee = client_for("lee")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    events = f"/v1/investigations/{board['id']}/events"
    lee.ok("post", events, json={"kind": "other", "description_analyst": "When this happened is unknown"})
    lee.ok(
        "post", events, json={"kind": "other", "occurred_at": "2001-01-01T00:00:00Z", "description_analyst": "Early"}
    )

    rows = csv_rows(_package(client_for("admin"), demo["org"].id), "timeline.csv")

    timed = [r["time"] for r in rows if r["time"]]
    assert timed == sorted(timed) and len(timed) > 1
    assert (rows[0]["time"], rows[0]["description_analyst"]) == ("2001-01-01T00:00:00Z", "Early")
    assert (rows[-1]["time"], rows[-1]["description_analyst"]) == ("", "When this happened is unknown")
    assert (rows[-1]["team"], rows[-1]["board_title"]) == (demo["ws"]["blue-1"].name, "Beacon from WKS-OPS-11")


def test_missing_evidence_and_a_hash_mismatch_are_reported_not_skipped(demo, db, client_for, replay_player):
    gone, changed = _evidence(db, demo, 2)
    get_storage().delete(gone.storage_key or "")
    get_storage().delete(changed.storage_key or "")
    get_storage().put(changed.storage_key or "", b"not what was uploaded")

    rows = {r["evidence_id"]: r for r in csv_rows(_package(client_for("admin"), demo["org"].id), "evidence-index.csv")}

    assert (rows[gone.id]["file"], rows[changed.id]["file"]) == ("missing", "hash mismatch")
    assert rows[changed.id]["sha256"] == changed.sha256
    assert {r["file"] for r in rows.values()} == {"verified", "missing", "hash mismatch"}
    counts = closed_out(db).detail
    assert (counts["evidence_missing"], counts["evidence_hash_mismatch"]) == (1, 1)
    assert db.scalar(select(AuditLog.target_id).where(AuditLog.action == "evidence.hash_mismatch")) == changed.id


def test_a_store_that_fails_to_answer_is_reported_unreadable_not_missing(
    demo, db, client_for, replay_player, monkeypatch
):
    throttled, refused = _evidence(db, demo, 2)
    store = get_storage()
    read = store.get
    failures = {throttled.storage_key: StorageReadError("throttled"), refused.storage_key: PermissionError("denied")}

    def flaky_get(key: str) -> bytes:
        if key in failures:
            raise failures[key]
        return read(key)

    monkeypatch.setattr(store, "get", flaky_get)

    rows = {r["evidence_id"]: r for r in csv_rows(_package(client_for("admin"), demo["org"].id), "evidence-index.csv")}

    assert (rows[throttled.id]["file"], rows[refused.id]["file"]) == ("unreadable", "unreadable")
    assert closed_out(db).detail["evidence_unreadable"] == 2


def test_evidence_without_a_stored_key_is_reported_missing(demo, db, client_for, replay_player):
    (item,) = _evidence(db, demo, 1)
    item.storage_key = None
    db.commit()

    rows = {r["evidence_id"]: r for r in csv_rows(_package(client_for("admin"), demo["org"].id), "evidence-index.csv")}

    assert rows[item.id]["file"] == "missing"


def test_a_tombstoned_items_file_is_not_read(demo, db, client_for, replay_player):
    (item,) = _evidence(db, demo, 1)
    client_for("lee").ok("post", f"/v1/evidence/{item.id}/tombstone", json={"reason": "Customer data not needed"})

    rows = {r["evidence_id"]: r for r in csv_rows(_package(client_for("admin"), demo["org"].id), "evidence-index.csv")}

    assert (rows[item.id]["file"], rows[item.id]["tombstone_reason"]) == ("tombstoned", "Customer data not needed")


def test_the_action_log_names_each_requests_authority_and_history(app, db, replay_player):
    # A request of its own: an upgraded demo's requests were approved before approvals recorded authority.
    org = SmallOrg(app, db)
    board = new_board(org.lead, org.ws_id)
    body = {**URGENT_BLOCK_REQUEST, "evidence_ids": [board["evidence"]["id"]]}
    ar = org.lead.ok("post", f"/v1/investigations/{board['id']}/action-requests", json=body)
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={"authority": COMMANDERS_WORD})

    z = _package(org.admin, org.org_id)

    (row,) = csv_rows(z, "action-log.csv")
    (history,) = json.loads(z.read("action-log.json"))
    assert (row["authority_kind"], row["authority_by"]) == ("delegated", COMMANDERS_WORD["by"])
    assert row["request_id"] == history["request_id"] == ar["id"]
    assert row["raised_at"] and row["action"] and row["team"]
    assert history["history"] and history["board"].startswith("#")


def test_the_audit_log_is_the_whole_log_oldest_first(demo, db, client_for, replay_player):
    z = _package(client_for("admin"), demo["org"].id)

    rows = csv_rows(z, "audit-log.csv")
    ids = [int(r["entry_id"]) for r in rows]
    assert ids == sorted(ids) and len(ids) == closed_out(db).detail["audit_entries"]
    assert {r["action"] for r in rows} >= {"auth.login", "version.accepted"}


def test_a_cell_a_spreadsheet_would_run_is_guarded(demo, client_for, replay_player):
    lee = client_for("lee")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    lee.ok("post", f"/v1/investigations/{board['id']}/events", json={"kind": "other", "description_analyst": "=1+1"})

    rows = csv_rows(_package(client_for("admin"), demo["org"].id), "timeline.csv")

    assert rows[-1]["description_analyst"] == "'=1+1"


def test_the_readme_says_the_incident_was_live_when_it_was_not_archived(demo, db, client_for, replay_player):
    readme = _package(client_for("admin"), demo["org"].id).read("README.txt").decode()

    assert "Archived:            no: the incident was live, so its data may have changed since" in readme
    assert closed_out(db).detail["archived_at"] is None


def test_the_readme_says_when_and_by_whom_the_incident_was_archived(demo, db, client_for, replay_player):
    admin = client_for("admin")
    archived_at = admin.ok("post", "/v1/admin/organization/archive")["archived_at"]

    readme = _package(admin, demo["org"].id).read("README.txt").decode()

    assert f"Archived:            {archived_at}, by Admin" in readme
    assert closed_out(db).detail["archived_at"] == archived_at


def test_an_archived_incident_gets_its_package_with_a_mismatch_audited(demo, db, client_for, replay_player):
    (changed,) = _evidence(db, demo, 1)
    admin = client_for("admin")
    admin.ok("post", "/v1/admin/organization/archive")
    get_storage().delete(changed.storage_key or "")
    get_storage().put(changed.storage_key or "", b"not what was uploaded")

    z = _package(admin, demo["org"].id)

    files = {r["evidence_id"]: r["file"] for r in csv_rows(z, "evidence-index.csv")}
    assert files[changed.id] == "hash mismatch"
    assert db.scalar(select(AuditLog.target_id).where(AuditLog.action == "evidence.hash_mismatch")) == changed.id
    assert closed_out(db).actor_id == demo["users"]["admin"].id


# ---- who, and refusals --------------------------------------------------------------------------------


def test_only_the_organizations_admin_builds_the_package(demo, db, client_for, replay_player):
    r = client_for("lee").get(f"/v1/organizations/{demo['org'].id}/close-out")

    assert r.status_code == 403
    assert db.scalar(select(AuditLog).where(AuditLog.action == "organization.closed_out")) is None


def test_each_organizations_package_holds_only_its_own_records(app, demo, db, client_for, replay_player):
    other = another_org(db, "other", "root@other.test", "pw-other-org-2026")
    root = UserClient(app, "root@other.test", "pw-other-org-2026")

    theirs = _package(root, other.id)
    ours = _package(client_for("admin"), demo["org"].id)

    their_entries = {r["entry_id"] for r in csv_rows(theirs, "audit-log.csv")}
    assert root.get(f"/v1/organizations/{demo['org'].id}/close-out").status_code == 403
    assert not reports(theirs) and not csv_rows(theirs, "timeline.csv") and not csv_rows(theirs, "evidence-index.csv")
    assert their_entries and not their_entries & {r["entry_id"] for r in csv_rows(ours, "audit-log.csv")}
    assert "Marking:             none" in theirs.read("README.txt").decode()


def test_the_download_is_audited_with_its_counts(demo, db, client_for, replay_player):
    r = client_for("admin").get(f"/v1/organizations/{demo['org'].id}/close-out")

    entry = closed_out(db)
    assert r.headers["content-disposition"].startswith('attachment; filename="bluemeld-close-out-')
    assert entry.actor_id == demo["users"]["admin"].id
    assert entry.detail["versions"] == len(_accepted(db, demo)) and entry.detail["events"] > 0
    assert (entry.detail["max_tlp"], entry.detail["marking"]) == (None, "RED")


def test_a_missing_player_refuses_the_package_and_leaves_no_temporary_file(
    demo, client_for, monkeypatch, tmp_path, temp_dir
):
    monkeypatch.setattr(replay_export, "PLAYER_PATH", tmp_path / "missing.js")

    r = client_for("admin").get(f"/v1/organizations/{demo['org'].id}/close-out")

    assert (r.status_code, r.json()["detail"]) == (503, PLAYER_MISSING)
    assert not list(temp_dir.iterdir())


def test_the_admin_sees_the_marking_a_package_is_handled_at(demo, client_for):
    assert client_for("admin").ok("get", "/v1/admin/organization")["close_out_marking"] == "RED"
