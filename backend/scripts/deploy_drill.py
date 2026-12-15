"""Deployment drill: the shipped docker-compose.yml survives restarts, and its data can be backed up
and restored with the commands README.md ("Backups") gives operators.

    backend/.venv/Scripts/python backend/scripts/deploy_drill.py     # the deploy-drill step

It builds the image from the working tree and runs Compose project `bluemeld-drill` on port 8012
with the demo organization (DEV.md, "Deployment drill"), then:

1. starts from nothing (`down -v`, then `up -d --build --wait`) and signs in as several roles;
2. writes marker 1: a board with a note, and evidence of random bytes with a known SHA-256;
3. opens a live-update stream on the board;
4. restarts the app: its health, the marker, the evidence's hash, the sessions signed in before
   and the stream (reopened, it carries a new post) come back;
5. restarts the database under the running app: while it is down, requests fail at once and
   cleanly (500 or 503, with a JSON body); once it is back, none fails, the app was never
   restarted, and the worker still publishes a scheduled bulletin;
6. backs up as README.md says (the database dump, then the evidence objects), then writes
   marker 2 and signs in again;
7. throws the stack away (`down -v`) and restores it from the backup;
8. checks that marker 1, its evidence and its audit entries are back and marker 2 is not, that a
   session from before the backup works and one from after it is refused (401), and that
   smoke.py passes on the restored stack;
9. runs the app on S3 storage (MinIO with object lock, docker-compose.s3.yml): evidence is
   stored under COMPLIANCE lock and downloads intact, also after the app restarts;
10. starts a fresh install out of demo mode and sets it up in the browser, as README.md's "Set up
   your organization" says: the log says the setup is open and where, the setup makes the
   organization and signs its admin in, and the setup is gone from then on, after a restart too;

and removes the stack (`down -v`). It exits with 0 when every check passed; otherwise it prints
the failed check and its phase, with the end of the app's log, and exits with 1."""

from __future__ import annotations

import argparse
import json
import os
import subprocess  # nosec B404  # runs smoke.py on the restored stack
import sys
import tempfile
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime
from http import HTTPStatus
from pathlib import Path
from typing import Final

import httpx
from drill_kit import (
    REQUEST_TIMEOUT_SECONDS,
    Answer,
    DrillState,
    LiveStream,
    Prober,
    Stack,
    check,
    drill_env,
    drill_parser,
    expect,
    healthy,
    listed,
    run_phases,
    sha256_hex,
    sign_in,
    statuses,
    timed,
    wait_until,
)

ROOT: Final = Path(__file__).resolve().parents[2]
DEFAULT_PROJECT: Final = "bluemeld-drill"
DEFAULT_PORT: Final = 8012
TEAM_SLUG: Final = "blue-1"
PEOPLE: Final = {
    "lead": "lee@demo.test",
    "investigator": "alice@demo.test",
    "intel lead": "ian@demo.test",
    "management": "mara@demo.test",
    "gold": "gus@demo.test",
    "admin": "admin@demo.test",
}
EVIDENCE_BYTES: Final = 256 * 1024
BUILD_TIMEOUT_SECONDS: Final = 1800
START_TIMEOUT_SECONDS: Final = 300
RESTART_TIMEOUT_SECONDS: Final = 180
STREAM_TIMEOUT_SECONDS: Final = 20
# How long the old stream may take to notice the app went away (the server's keepalive is 15 s).
STREAM_END_SECONDS: Final = 45
# What uvicorn logs once the app has stopped by itself; a container Docker had to kill never says it.
CLEAN_SHUTDOWN: Final = "Application shutdown complete"
# The database outage: a request may take at most this long to fail (the app's connect timeout is
# 10 s), may fail only with these statuses, and none may fail later than this after the database
# answers again. Recovery is this many successful requests in a row (about 3 s of them).
HANG_SECONDS: Final = 12.0
CLEAN_FAILURES: Final = (HTTPStatus.INTERNAL_SERVER_ERROR, HTTPStatus.SERVICE_UNAVAILABLE)
RECOVERY_GRACE_SECONDS: Final = 2.0
RECOVERED_STREAK: Final = 40
PROBES_BEFORE_OUTAGE: Final = 4
SCHEDULE_AHEAD_SECONDS: Final = 5
SCHEDULE_TIMEOUT_SECONDS: Final = 60
SMOKE_TIMEOUT_SECONDS: Final = 900
# The stack's settings, whatever this shell's environment holds (Compose reads them from it).
STACK_SETTINGS: Final = {"BLUEMELD_DEMO_MODE": "true", "BLUEMELD_STORAGE_BACKEND": "local"}
# The S3 phase: MinIO beside the app (docker-compose.s3.yml), its host port clear of the python-s3
# step's store, and evidence written under a day of object lock.
S3_FILES: Final = ("docker-compose.yml", "docker-compose.s3.yml")
S3_SETTINGS: Final = {
    "BLUEMELD_STORAGE_BACKEND": "s3",
    "BLUEMELD_S3_ENDPOINT": "http://minio:9000",
    "BLUEMELD_S3_ACCESS_KEY": "bluemeld",
    "BLUEMELD_S3_SECRET_KEY": "bluemeld-secret",  # nosec B105  # the throwaway MinIO's (docker-compose.s3.yml)
    "BLUEMELD_S3_BUCKET": "bluemeld-evidence",
    "BLUEMELD_OBJECT_LOCK_DAYS": "1",
    "BLUEMELD_TEST_S3_PORT": "59001",
}
LOCK_MODE: Final = "COMPLIANCE"
# The fresh install of phase 10: out of demo mode, so the server starts with no organization and the
# sign-in page offers the setup; the organization and admin it makes are the throwaway stack's own.
FRESH_SETTINGS: Final = {"BLUEMELD_DEMO_MODE": "false"}
SETUP_LINE: Final = "Setup is open until "
SETUP_ORGANIZATION: Final = {"name": "Drill Health", "slug": "drill-health", "purpose": "incidents"}
SETUP_ADMIN: Final = {
    "name": "Drill Admin",
    "email": "admin@drill.test",
    "password": "copper kettle harbor",  # nosec B105  # the throwaway stack's own admin
}
SCHEDULED: Final = "scheduled"
PUBLISHED: Final = "published"

# The backup and restore, exactly as README.md ("Backups") gives them (the drill adds `-p`); the
# drill checks that README.md still shows each one.
DUMP: Final = "bluemeld.dump"
ARCHIVE: Final = "objects.tar"
BACKUP_DATABASE: Final = ("exec", "-T", "db", "pg_dump", "-U", "bluemeld", "-Fc", "bluemeld")
BACKUP_OBJECTS: Final = ("exec", "-T", "app", "tar", "-C", "/data", "-cf", "-", "objects")
START_DATABASE: Final = ("up", "-d", "--wait", "db")
RESTORE_DATABASE: Final = ("exec", "-T", "db", "pg_restore", "-U", "bluemeld", "-d", "bluemeld", "--single-transaction")
RESTORE_OBJECTS: Final = ("run", "--rm", "--no-deps", "-T", "app", "tar", "-C", "/data", "-xf", "-")
START_ALL: Final = ("up", "-d", "--wait")
DOCUMENTED: Final = (
    f"docker compose {' '.join(BACKUP_DATABASE)} > {DUMP}",
    f"docker compose {' '.join(BACKUP_OBJECTS)} > {ARCHIVE}",
    f"docker compose {' '.join(START_DATABASE)}",
    f"docker compose {' '.join(RESTORE_DATABASE)} < {DUMP}",
    f"docker compose {' '.join(RESTORE_OBJECTS)} < {ARCHIVE}",
    f"docker compose {' '.join(START_ALL)}",
)


@dataclass(frozen=True)
class Marker:
    """A board with a note and a piece of evidence, written to find again (or not) later."""

    title: str
    board: str
    note: str
    evidence: str
    sha256: str


@dataclass
class Drill(DrillState):
    """The stack under test and what the phases leave for the later ones."""

    run_id: str = field(default_factory=lambda: uuid.uuid4().hex[:8])
    people: dict[str, httpx.Client] = field(default_factory=dict)
    markers: list[Marker] = field(default_factory=list)
    # A session opened after the backup, which the restore must not bring back.
    late_session: httpx.Client | None = None

    @property
    def lead(self) -> httpx.Client:
        """Lee, the lead of Blue team 1, who writes the markers."""
        return self.people["lead"]


# ---- shared steps ---------------------------------------------------------------------------


def team_workspace(c: httpx.Client) -> str:
    """The id of Blue team 1's workspace, from the signed-in person's `/me`."""
    me = expect(c.get("/v1/me"))
    return str(next(w["id"] for w in me["workspaces"] if w["slug"] == TEAM_SLUG))


def write_marker(c: httpx.Client, label: str) -> Marker:
    """A new board with a note, and evidence of random bytes; checks the hash the server took."""
    title = f"Deployment drill {label}"
    board = expect(c.post(f"/v1/workspaces/{team_workspace(c)}/investigations", json={"title": title}))
    inv = board["investigation"]["id"]
    note = f"{title}: a note to find again"
    expect(c.post(f"/v1/investigations/{inv}/cards", json={"kind": "note", "body": note}))
    data = os.urandom(EVIDENCE_BYTES)
    upload = {"file": (f"{label}.bin", data, "application/octet-stream")}
    ev = expect(c.post(f"/v1/investigations/{inv}/evidence", files=upload))["evidence"]
    check(ev["sha256"] == sha256_hex(data), f"the server hashed the evidence as {ev['sha256']}, not {sha256_hex(data)}")
    print(f"  {label}: board {inv}, evidence {ev['id']} ({len(data)} bytes, sha256 {ev['sha256'][:12]}…)")
    return Marker(title, inv, note, ev["id"], ev["sha256"])


def verify_marker(c: httpx.Client, m: Marker) -> None:
    """The marker's board and note are there, and its evidence downloads with the same hash."""
    board = expect(c.get(f"/v1/investigations/{m.board}"))
    check(board["investigation"]["title"] == m.title, f"board {m.board} is titled {board['investigation']['title']!r}")
    cards = expect(c.get(f"/v1/investigations/{m.board}/cards"))
    check(any(card["body"] == m.note for card in cards), f"the note on {m.title!r} is missing")
    data = expect(c.get(f"/v1/evidence/{m.evidence}/download")).content
    check(
        sha256_hex(data) == m.sha256, f"evidence {m.evidence} downloads with sha256 {sha256_hex(data)}, not {m.sha256}"
    )


def server_time(c: httpx.Client) -> datetime:
    """The server's clock, from the Date header (Docker's clock may drift from this machine's)."""
    return parsedate_to_datetime(c.get("/v1/health").headers["date"])


# ---- the phases -----------------------------------------------------------------------------


def documented(_: Drill) -> None:
    """0. README.md shows the backup and restore commands exactly as the drill runs them."""
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    missing = [command for command in DOCUMENTED if command not in readme]
    check(not missing, f"README.md no longer shows these commands as the drill runs them: {missing}")


def start(d: Drill, build: bool) -> None:
    """1. From nothing, the stack comes up healthy with the demo, and each role signs in."""
    d.stack.run("down", "-v", "--remove-orphans")
    up = ("up", "-d", "--build", "--wait") if build else START_ALL
    took = timed(lambda: d.stack.run(*up, timeout=BUILD_TIMEOUT_SECONDS, quiet=False))
    check(healthy(d.base), "the health check fails after `up --wait`")
    for role, email in PEOPLE.items():
        d.people[role] = sign_in(d.base, email)
    print(f"  up in {took:.0f} s; signed in as {', '.join(PEOPLE)}")


def markers(d: Drill) -> None:
    """2. Marker 1: a board with a note, and evidence with a known hash."""
    d.markers.append(write_marker(d.lead, f"marker 1 {d.run_id}"))


def restart_app(d: Drill) -> None:
    """3 and 4. A stream is open; the app restarts, stopping cleanly; everything written and
    signed in comes back."""
    board = d.markers[0].board
    stream = LiveStream(d.people["investigator"], [f"inv:{board}"])
    stream.wait_for("event: hello", STREAM_TIMEOUT_SECONDS)
    took = timed(lambda: d.stack.run("restart", "app", timeout=RESTART_TIMEOUT_SECONDS))
    back = wait_until("the app's health check after its restart", lambda: healthy(d.base), RESTART_TIMEOUT_SECONDS)
    print(f"  `restart app` took {took:.1f} s, and the app was healthy {back:.1f} s later")
    check(
        CLEAN_SHUTDOWN in d.stack.run("logs", "--no-color", "app"),
        f"Docker killed the app before it finished shutting down ({took:.1f} s; no {CLEAN_SHUTDOWN!r} logged)",
    )
    check(stream.ended.wait(STREAM_END_SECONDS), "the live-update stream stayed open through the app's restart")
    stream.close()
    for role, c in d.people.items():
        check(c.get("/v1/me").status_code == HTTPStatus.OK, f"the {role}'s session from before the restart is gone")
    verify_marker(d.lead, d.markers[0])
    print("  the sessions signed in before, the marker and its evidence are back")
    stream_comes_back(d, board)


def stream_comes_back(d: Drill, board: str) -> None:
    """The live-update stream, reopened, follows the board and carries a new post on it."""
    again = LiveStream(d.people["investigator"], [f"inv:{board}"])
    topics = json.loads(again.wait_for("data:", STREAM_TIMEOUT_SECONDS).removeprefix("data:"))["topics"]
    check(f"inv:{board}" in topics, f"the reopened stream follows {topics}, not the marker's board")
    expect(d.lead.post(f"/v1/investigations/{board}/cards", json={"kind": "note", "body": "after the restart"}))
    event = again.wait_for("data:", STREAM_TIMEOUT_SECONDS)
    again.close()
    print(f"  the reopened stream carried {event[:90]}")


def restart_database(d: Drill) -> None:
    """5. The database restarts under the running app, which recovers by itself."""
    ian = d.people["intel lead"]
    bulletin = expect(ian.post("/v1/intel/bulletins", json={"title": f"Drill {d.run_id}", "all_workspaces": True}))
    app_started = d.stack.started_at("app")
    prober = Prober(d.lead, "/v1/me")
    wait_until(
        "the prober's first answers", lambda: len(prober.answers) >= PROBES_BEFORE_OUTAGE, STREAM_TIMEOUT_SECONDS
    )
    took = timed(lambda: d.stack.run("restart", "db", timeout=RESTART_TIMEOUT_SECONDS))
    pg_ready = ("exec", "-T", "db", "pg_isready", "-U", "bluemeld", "-d", "bluemeld")
    wait_until("the database after its restart", lambda: d.stack.succeeds(*pg_ready), RESTART_TIMEOUT_SECONDS)
    ready_at = prober.now()
    wait_until(
        "requests to succeed again",
        lambda: prober.succeeded_since(ready_at + RECOVERY_GRACE_SECONDS, RECOVERED_STREAK),
        RESTART_TIMEOUT_SECONDS,
    )
    print(f"  `restart db` took {took:.1f} s; the database answered at +{ready_at:.1f} s")
    judge_outage(prober.stop(), ready_at)
    check(d.stack.started_at("app") == app_started, "the app container restarted; it must recover by itself")
    print("  the app recovered by itself, without a restart")
    scheduled_bulletin(ian, bulletin["id"])


def judge_outage(answers: list[Answer], ready_at: float) -> None:
    """Requests failed at once and cleanly while the database was down, and none after it was back."""
    failed = [a for a in answers if a.status != HTTPStatus.OK]
    slowest = max(answers, key=lambda a: a.seconds)
    if failed:
        span = f"from +{failed[0].at:.1f} s to +{failed[-1].at + failed[-1].seconds:.1f} s"
        print(f"  {len(failed)} of {len(answers)} requests failed ({statuses(failed)}), {span};")
    else:
        print(f"  none of {len(answers)} requests failed;")
    print(f"  the slowest answer took {slowest.seconds:.2f} s")
    unclean = [a for a in failed if a.status not in CLEAN_FAILURES or not a.json_detail]
    check(not unclean, f"{len(unclean)} requests failed without a 500 or 503 JSON error, first: {listed(unclean)}")
    check(slowest.seconds <= HANG_SECONDS, f"a request hung while the database was down: {slowest}")
    late = [a for a in failed if a.at > ready_at + RECOVERY_GRACE_SECONDS]
    check(
        not late, f"{len(late)} requests failed after the database answered (+{ready_at:.1f} s), first: {listed(late)}"
    )


def scheduled_bulletin(ian: httpx.Client, bulletin: str) -> None:
    """The worker, which kept running through the outage, publishes a bulletin when its time comes."""
    when = server_time(ian) + timedelta(seconds=SCHEDULE_AHEAD_SECONDS)
    out = expect(ian.post(f"/v1/intel/bulletins/{bulletin}/publish", json={"scheduled_for": when.isoformat()}))
    check(out["status"] == SCHEDULED, f"the bulletin is {out['status']}, not scheduled")
    took = wait_until(
        "the worker to publish the scheduled bulletin",
        lambda: expect(ian.get(f"/v1/intel/bulletins/{bulletin}"))["status"] == PUBLISHED,
        SCHEDULE_TIMEOUT_SECONDS,
    )
    print(f"  the worker published the scheduled bulletin {took:.1f} s after it was scheduled")


def backup(d: Drill) -> None:
    """6. The documented backup: the database dump first, then the evidence objects. Then marker 2
    and a new session, which the restore must not bring back."""
    d.stack.run(*BACKUP_DATABASE, stdout=d.folder / DUMP)
    d.stack.run(*BACKUP_OBJECTS, stdout=d.folder / ARCHIVE)
    sizes = {name: (d.folder / name).stat().st_size for name in (DUMP, ARCHIVE)}
    check(all(sizes.values()), f"the backup files are empty: {sizes}")
    print(f"  backup: {', '.join(f'{name} {size // 1024} KB' for name, size in sizes.items())}")
    d.markers.append(write_marker(d.lead, f"marker 2 {d.run_id}"))
    d.late_session = sign_in(d.base, PEOPLE["investigator"])


def disaster_and_restore(d: Drill) -> None:
    """7. Everything is thrown away, then restored onto a fresh stack with the documented commands."""
    d.stack.run("down", "-v")
    check(not d.stack.volumes(), f"`down -v` left volumes behind: {d.stack.volumes()}")
    d.stack.run(*START_DATABASE, timeout=START_TIMEOUT_SECONDS)
    d.stack.run(*RESTORE_DATABASE, stdin=d.folder / DUMP)
    d.stack.run(*RESTORE_OBJECTS, stdin=d.folder / ARCHIVE)
    took = timed(lambda: d.stack.run(*START_ALL, timeout=START_TIMEOUT_SECONDS))
    check(healthy(d.base), "the health check fails after the restore")
    print(f"  restored; the app was healthy {took:.0f} s after `up`")


def verify_restore(d: Drill) -> None:
    """8. Marker 1 is back with its evidence and audit entries; marker 2 is not; the sessions are
    as the backup held them; smoke.py passes."""
    first, second = d.markers
    verify_marker(d.lead, first)  # on Lee's session from before the backup
    print("  a session from before the backup works again; marker 1 and its evidence are back")
    expect(d.lead.get(f"/v1/investigations/{second.board}"), HTTPStatus.NOT_FOUND)
    expect(d.lead.get(f"/v1/evidence/{second.evidence}"), HTTPStatus.NOT_FOUND)
    assert d.late_session is not None  # nosec B101  # backup() signed it in
    expect(d.late_session.get("/v1/me"), HTTPStatus.UNAUTHORIZED)
    print("  marker 2 is gone, and the session opened after the backup is refused (401)")
    admin = d.people["admin"]
    for target, action in ((first.board, "investigation.created"), (first.evidence, "evidence.created")):
        actions = [e["action"] for e in expect(admin.get("/v1/admin/audit", params={"target_id": target}))]
        check(action in actions, f"the audit log lost {action} for {target}: {actions}")
    gone = expect(admin.get("/v1/admin/audit", params={"target_id": second.board}))
    check(not gone, f"the audit log still has marker 2's entries: {gone}")
    print("  the audit log has marker 1's entries and none of marker 2's")
    smoke(d.base)


def smoke(base: str) -> None:
    """smoke.py passes against the restored stack."""
    script = ROOT / "backend" / "scripts" / "smoke.py"
    print(f"  $ {Path(sys.executable).name} {script.name} {base}", flush=True)
    done = subprocess.run(  # nosec B603  # this interpreter, running smoke.py; no shell
        [sys.executable, str(script), base], cwd=ROOT, timeout=SMOKE_TIMEOUT_SECONDS, check=False
    )
    check(done.returncode == 0, f"smoke.py failed on the restored stack (exit status {done.returncode})")


def s3_storage(d: Drill) -> None:
    """9. The app keeps evidence on S3 (MinIO, object lock): it is locked, and downloads intact."""
    d.stack.run("down", "-v")
    s3 = Stack(d.stack.root, d.stack.project, {**d.stack.env, **S3_SETTINGS}, S3_FILES)
    s3.run("up", "-d", "--wait", "minio", timeout=START_TIMEOUT_SECONDS)  # the bucket exists before the demo's evidence
    s3.run(*START_ALL, timeout=START_TIMEOUT_SECONDS)
    lee = sign_in(d.base, PEOPLE["lead"])
    marker = write_marker(lee, f"S3 marker {d.run_id}")
    verify_marker(lee, marker)
    key = stored_key(s3, marker.board)
    bucket = S3_SETTINGS["BLUEMELD_S3_BUCKET"]
    retention = json.loads(s3.run("exec", "-T", "minio", "mc", "retention", "info", "--json", f"store/{bucket}/{key}"))
    check(retention.get("mode") == LOCK_MODE, f"the evidence object is not under {LOCK_MODE} lock: {retention}")
    s3.run("restart", "app", timeout=RESTART_TIMEOUT_SECONDS)
    wait_until("the app's health check after its restart", lambda: healthy(d.base), RESTART_TIMEOUT_SECONDS)
    verify_marker(lee, marker)
    print(f"  evidence stored at {key} under {LOCK_MODE} lock until {retention.get('until')}; intact after a restart")


def browser_setup(d: Drill) -> None:
    """10. A fresh install out of demo mode is set up in the browser: the log says the setup is open
    and where; the setup makes the organization and signs its admin in; then it is gone, after a
    restart too, and the admin signs in with the password they chose."""
    d.stack.run("down", "-v", "--remove-orphans")
    fresh = Stack(d.stack.root, d.stack.project, {**d.stack.env, **FRESH_SETTINGS})
    fresh.run(*START_ALL, timeout=START_TIMEOUT_SECONDS)
    log = fresh.run("logs", "--no-color", "app")
    check(f"{SETUP_LINE}" in log and f" at {d.base}/:" in log, "the app's log doesn't say the setup is open, and where")
    browser = httpx.Client(base_url=d.base, timeout=REQUEST_TIMEOUT_SECONDS)
    check(expect(browser.get("/v1/auth/config"))["setup"] is True, "the sign-in page doesn't offer the setup")
    check(expect(browser.get("/v1/setup"))["open"] is True, "the setup isn't open after the start")
    me = expect(browser.post("/v1/setup", json={"organization": SETUP_ORGANIZATION, "admin": SETUP_ADMIN}))
    check(me["apps"] == ["admin"], f"the setup didn't sign its admin in to Admin: {me.get('apps')}")
    check(
        expect(browser.get("/v1/me"))["user"]["email"] == SETUP_ADMIN["email"], "the setup's session isn't the admin's"
    )
    expect(browser.get("/v1/setup"), HTTPStatus.NOT_FOUND)
    fresh.run("restart", "app", timeout=RESTART_TIMEOUT_SECONDS)
    wait_until("the app's health check after its restart", lambda: healthy(d.base), RESTART_TIMEOUT_SECONDS)
    expect(httpx.get(f"{d.base}/v1/setup", timeout=REQUEST_TIMEOUT_SECONDS), HTTPStatus.NOT_FOUND)
    sign_in(d.base, SETUP_ADMIN["email"], SETUP_ADMIN["password"])
    print(f"  set up in the browser as {SETUP_ADMIN['email']}; the setup is gone, also after a restart")


def stored_key(s3: Stack, board: str) -> str:
    """The key of the one object MinIO holds for `board` (keys are `org/workspace/board/object`)."""
    listing = s3.run(
        "exec", "-T", "minio", "mc", "ls", "--recursive", "--json", f"store/{S3_SETTINGS['BLUEMELD_S3_BUCKET']}"
    )
    keys = [json.loads(line)["key"] for line in listing.splitlines() if line.strip()]
    found = [k for k in keys if f"/{board}/" in k]
    check(len(found) == 1, f"MinIO holds {len(found)} objects for board {board}: {found}")
    return str(found[0])


# ---- running it -----------------------------------------------------------------------------


def phases(d: Drill, args: argparse.Namespace) -> list[tuple[str, Callable[[], None]]]:
    """The drill's phases, in order, each with a name to report a failure under."""
    chosen: list[tuple[str, Callable[[], None]]] = [
        ("0. backup commands in README.md", lambda: documented(d)),
        ("1. start from nothing", lambda: start(d, build=not args.no_build)),
        ("2. marker 1", lambda: markers(d)),
        ("3-4. app restart", lambda: restart_app(d)),
        ("5. database restart", lambda: restart_database(d)),
        ("6. backup", lambda: backup(d)),
        ("7. disaster and restore", lambda: disaster_and_restore(d)),
        ("8. verify the restore", lambda: verify_restore(d)),
    ]
    if not args.no_s3:
        chosen.append(("9. S3 storage", lambda: s3_storage(d)))
    chosen.append(("10. set up in the browser", lambda: browser_setup(d)))
    return chosen


def parse(argv: list[str]) -> argparse.Namespace:
    """The command line."""
    parser = drill_parser(__doc__.split("\n\n", maxsplit=1)[0], DEFAULT_PROJECT, DEFAULT_PORT)
    parser.add_argument("--no-s3", action="store_true", help="leave out the S3 phase")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    """Run every phase; returns the exit status."""
    args = parse(argv)
    base, env = drill_env(args.port, STACK_SETTINGS)
    stack = Stack(ROOT, args.project, env)
    teardown = Stack(ROOT, args.project, {**env, **S3_SETTINGS}, S3_FILES)  # removes MinIO too
    with tempfile.TemporaryDirectory(prefix="bluemeld-drill-") as folder:
        d = Drill(stack, base, Path(folder))
        return run_phases(phases(d, args), stack, teardown=teardown, keep=args.keep)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
