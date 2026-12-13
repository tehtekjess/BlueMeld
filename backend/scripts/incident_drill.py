"""Incident drill: the operator's guide (docs/user-guide.md) run end to end on a throwaway stack, with
the guide's own commands (`incident_steps.py`), checking each result.

    backend/.venv/Scripts/python backend/scripts/incident_drill.py     # the incident-drill step

It builds the image from the working tree and runs Compose project `bluemeld-incident` on port 8014,
with no demo organization (DEV.md, "Incident drill"), then:

0. checks that the guide still shows every command the drill runs;
1. stands the stack up from nothing (part 1);
2. creates the organization with one command, from a kit, a teams file and a users file (part 2);
3. creates a second organization the browser's way (a bare create-org, then Admin's Import kit and the
   two CSV imports, through the API the buttons call), and checks that both came out the same;
4. does some work in the first: a board, a note, and evidence of random bytes;
5. archives and purges the second, and checks that the first is untouched (part 5);
6. archives the first, and checks that a change is refused (part 3);
7. builds the close-out package and checks it (part 3);
8. builds the handover and checks it: every file against SHA256SUMS, the evidence, no password hash
   (part 4);
9. makes the restorable dump and the objects tar (part 4);
10. purges the first with the handover's SHA-256, and checks the record (part 5);
11. restores the dump and the tar onto a fresh stack (README, Backups), gives the admin a password
    with reset-password, and checks the evidence comes back unchanged (part 4);

and removes the stack (`down -v`). It exits with 0 when every check passed; otherwise it prints the
failed check and its phase, with the end of the app's log, and exits with 1."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import sys
import tempfile
import zipfile
from dataclasses import dataclass, field
from http import HTTPStatus
from pathlib import Path
from typing import Any, Final

import httpx
import incident_steps as guide
from deploy_drill import RESTORE_DATABASE, RESTORE_OBJECTS, START_ALL, START_DATABASE
from drill_kit import (
    DrillState,
    Phase,
    Stack,
    check,
    drill_env,
    drill_parser,
    expect,
    healthy,
    run_phases,
    sha256_hex,
    sign_in,
    wait_until,
)

ROOT: Final = Path(__file__).resolve().parents[2]
GUIDE: Final = ROOT / "docs" / "user-guide.md"
DEFAULT_PROJECT: Final = "bluemeld-incident"
DEFAULT_PORT: Final = 8014
BUILD_TIMEOUT_SECONDS: Final = 1800
START_TIMEOUT_SECONDS: Final = 300
EVIDENCE_BYTES: Final = 64 * 1024
PASSWORD_BYTES: Final = 18
# The stack's settings, whatever this shell's environment holds: no demo, files on the local volume.
STACK_SETTINGS: Final = {"BLUEMELD_SEED_DEMO": "false", "BLUEMELD_STORAGE_BACKEND": "local"}
SUMS: Final = "SHA256SUMS"
README: Final = "README.txt"
ARCHIVED_LINE: Final = "Archived:"
NOT_ARCHIVED: Final = "no"
CLOSE_OUT_FOLDER: Final = "close-out/"
# What a stored password hash starts with (Argon2): no copy for the customer may hold one.
PASSWORD_HASH_MARK: Final = b"$argon2"
# A purge record whose check found nothing of the organization left (SPEC 4.25).
PASSED: Final = "passed"
# How `_people` writes a role held across the organization: `role@`, with no team.
ADMIN_ROLE: Final = "admin@"
# What Admin's buttons send, in the order the guide's browser route takes them.
BROWSER_IMPORTS: Final = (
    ("/v1/admin/kit", "kit.json"),
    ("/v1/admin/import/workspaces", "teams.csv"),
    ("/v1/admin/import/users", "users.csv"),
)
# Whose passwords the drill makes up: the first admin, the lead, the second admin, the restored admin.
PEOPLE: Final = ("admin", "lead", "second", "restored")


@dataclass
class Drill(DrillState):
    """The stack under test, its folder of host files, and what the phases leave for the later ones."""

    passwords: dict[str, str] = field(
        default_factory=lambda: {who: secrets.token_urlsafe(PASSWORD_BYTES) for who in PEOPLE}
    )
    clients: dict[str, httpx.Client] = field(default_factory=dict)
    board: str = ""
    evidence: str = ""
    evidence_sha256: str = ""
    handover_sha256: str = ""

    def file(self, name: str) -> Path:
        """A host file in the drill's folder."""
        return self.folder / name

    def run(self, step: guide.Step, *, stdin: Path | None = None, **options: Any) -> str:
        """Run one of the guide's commands, with the drill's folder for its host files; `values` fills
        in its placeholders, and the rest of `options` go to `Stack.run`."""
        source = stdin or (self.file(step.stdin) if step.stdin else None)
        sink = self.file(step.stdout) if step.stdout else None
        args = step.run_args(self.folder, options.pop("values", {}))
        return self.stack.run(*args, stdin=source, stdout=sink, **options)

    def secret(self, who: str) -> Path:
        """A file holding one password and a newline, as `printf '%s\\n' "$PASSWORD"` pipes it."""
        path = self.file(f"{who}.secret")
        path.write_bytes(f"{self.passwords[who]}\n".encode())
        return path


# ---- the phases -----------------------------------------------------------------------------


def documented(_: Drill) -> None:
    """0. The guide shows every command the drill runs, as a shell would read it."""
    missing = guide.missing_from(GUIDE.read_text(encoding="utf-8"), guide.documented())
    check(not missing, f"docs/user-guide.md no longer shows these commands as the drill runs them: {missing}")


def stand_up(d: Drill, build: bool) -> None:
    """1. A stack from nothing."""
    d.stack.run("down", "-v", "--remove-orphans")
    if build:
        d.stack.run("build", timeout=BUILD_TIMEOUT_SECONDS, quiet=False)  # the image the guide pulls
    d.run(guide.START, timeout=BUILD_TIMEOUT_SECONDS, quiet=False)  # builds it if no image of that name is here
    wait_until("the app's health check", lambda: healthy(d.base), START_TIMEOUT_SECONDS)


def one_command(d: Drill) -> None:
    """2. The organization, its kit, its team and its people, with one command."""
    d.file("kit.json").write_bytes(guide.kit_json().encode())
    d.file("teams.csv").write_bytes(guide.teams_csv().encode())
    d.file("users.csv").write_bytes(guide.users_csv(d.passwords["lead"]).encode())
    for step in guide.COPY_IN:
        d.run(step)
    out = d.run(guide.CREATE_ORG, stdin=d.secret("admin"))
    d.run(guide.CLEAN_INPUTS)
    for line in ("Imported the kit:", "Imported teams: 1", "Imported people: 3 created, 0 updated"):
        check(line in out, f"create-org did not say {line!r}: {out}")
    d.clients["admin"] = sign_in(d.base, guide.ADMIN_EMAIL, d.passwords["admin"])
    # Before the second organization exists: its users file gives a Lee the same email and password.
    d.clients["lead"] = sign_in(d.base, guide.LEAD_EMAIL, d.passwords["lead"])


def browser_route(d: Drill) -> None:
    """3. A second organization the browser's way: the same setup, teams and people come out."""
    bare = ("exec", "-T", "app", "bluemeld", "create-org", "--name", "Beta incident", "--slug", guide.SECOND)
    d.stack.run(*bare, "--admin-email", guide.SECOND_ADMIN, "--admin-password", "-", stdin=d.secret("second"))
    second = sign_in(d.base, guide.SECOND_ADMIN, d.passwords["second"])
    for route, name in BROWSER_IMPORTS:
        expect(second.post(route, files={"file": (name, d.file(name).read_bytes())}))
    first = d.clients["admin"]
    check(_kit(first) == _kit(second), "the browser route's kit differs from the one command's")
    check(_teams(first) == _teams(second), "the browser route's teams differ from the one command's")
    check(_people(first) == _people(second), "the browser route's people differ from the one command's")


def do_work(d: Drill) -> None:
    """4. A board in the first organization, with a note and evidence of random bytes."""
    lead = d.clients["lead"]
    ws = next(w["id"] for w in expect(lead.get("/v1/me"))["workspaces"] if w["slug"] == guide.TEAM_SLUG)
    board = expect(lead.post(f"/v1/workspaces/{ws}/investigations", json={"title": "Beacon from FS-01"}))
    d.board = board["investigation"]["id"]
    note = {"kind": "note", "body": "FS-01 beacons to 203.0.113.7 every 60 s."}
    expect(lead.post(f"/v1/investigations/{d.board}/cards", json=note))
    data = os.urandom(EVIDENCE_BYTES)
    upload = {"file": ("capture.bin", data, "application/octet-stream")}
    ev = expect(lead.post(f"/v1/investigations/{d.board}/evidence", files=upload))["evidence"]
    check(ev["sha256"] == sha256_hex(data), f"the server hashed the evidence as {ev['sha256']}")
    d.evidence, d.evidence_sha256 = ev["id"], ev["sha256"]


def purge_the_second(d: Drill) -> None:
    """5. The second organization archived and purged, with no handover; the first is untouched."""
    d.stack.run("exec", "-T", "app", "bluemeld", "archive", "--org", guide.SECOND)
    purge = f"bluemeld purge-org --org {guide.SECOND} --confirm {guide.SECOND} > {guide.TMP}/{guide.SECOND}-record.json"
    d.stack.run("exec", "-T", "app", "sh", "-c", purge)
    record_file = d.file(f"{guide.SECOND}-record.json")
    d.stack.run("cp", f"app:{guide.TMP}/{guide.SECOND}-record.json", str(record_file))
    d.stack.run("exec", "-T", "app", "rm", f"{guide.TMP}/{guide.SECOND}-record.json")
    record = json.loads(record_file.read_bytes())
    check(record["check"] == PASSED, f"the second organization's purge left something: {record['left']}")
    check(not record["server_state_deleted"], "the purge took the server's state while another organization had it")
    data = expect(d.clients["lead"].get(f"/v1/evidence/{d.evidence}/download")).content
    check(sha256_hex(data) == d.evidence_sha256, "the first organization's evidence changed")


def archive(d: Drill) -> None:
    """6. The kit exported as the guide shows, then the first organization archived: a change is
    refused."""
    d.run(guide.EXPORT_KIT)
    exported = json.loads(d.file("kit.json").read_bytes())
    exported.pop("source")
    check(exported == _kit(d.clients["admin"]), "export-kit wrote a different kit from Admin's")
    d.run(guide.ARCHIVE)
    late = {"kind": "note", "body": "After the archive."}
    expect(d.clients["lead"].post(f"/v1/investigations/{d.board}/cards", json=late), HTTPStatus.CONFLICT)


def close_out(d: Drill) -> None:
    """7. The close-out package: every file matches SHA256SUMS, and it was built archived."""
    for step in guide.CLOSE_OUT:
        d.run(step)
    files = _unzipped(d.file(f"{guide.ORG}-closeout.zip"))
    _sums_hold(files, "the close-out package")
    archived = _archived(files[README])
    check(bool(archived) and not archived.startswith(NOT_ARCHIVED), f"the close-out package says Archived: {archived}")


def handover(d: Drill) -> None:
    """8. The handover: every file matches SHA256SUMS, the evidence and the close-out package are in
    it, and no password hash is."""
    for step in guide.HANDOVER:
        d.run(step)
    zipped = d.file(f"{guide.ORG}-handover.zip")
    d.handover_sha256 = sha256_hex(zipped.read_bytes())
    files = _unzipped(zipped)
    _sums_hold(files, "the handover")
    held = [data for name, data in files.items() if f"/{d.evidence}-" in name]
    check([sha256_hex(data) for data in held] == [d.evidence_sha256], "the handover lacks the evidence, or changed it")
    check(any(name.startswith(CLOSE_OUT_FOLDER) for name in files), "the handover lacks the close-out package")
    leaked = [name for name, data in files.items() if PASSWORD_HASH_MARK in data]
    check(not leaked, f"the handover holds password hashes, in {leaked}")


def dump(d: Drill) -> None:
    """9. The restorable dump and the objects tar; the drill passes the scrub SQL through a file."""
    for step in (*guide.DUMP, *guide.OBJECTS):
        if isinstance(step, guide.Pipe):
            scrub = d.file("scrub.sql")
            d.stack.run(*step.first.run_args(d.folder, {}), stdout=scrub)
            d.stack.run(*step.second.run_args(d.folder, {}), stdin=scrub)
        else:
            d.run(step)
    for name in (f"{guide.ORG}-database.dump", f"{guide.ORG}-objects.tar"):
        check(d.file(name).stat().st_size > 0, f"{name} is empty")


def purge_the_first(d: Drill) -> None:
    """10. The first organization purged, with the handover's SHA-256: nothing of it is left."""
    for step in guide.PURGE:
        d.run(step, values={guide.HANDOVER_HASH: d.handover_sha256})
    record = json.loads(d.file(f"{guide.ORG}-sanitize-record.json").read_bytes())
    check(record["check"] == PASSED, f"the purge left something: {record['left']}")
    check(record["handover_sha256"] == d.handover_sha256, "the record lacks the handover's SHA-256")
    check(record["files_deleted"] >= 1, "the purge deleted no file")
    expect(d.clients["lead"].get("/v1/me"), HTTPStatus.UNAUTHORIZED)  # the people and their sessions went


def restore(d: Drill) -> None:
    """11. The dump and the tar restored onto a fresh stack: the admin signs in after reset-password,
    nobody else has a password, and the evidence downloads unchanged."""
    d.stack.run("down", "-v")
    d.stack.run(*START_DATABASE)
    d.stack.run(*RESTORE_DATABASE, stdin=d.file(f"{guide.ORG}-database.dump"))
    d.stack.run(*RESTORE_OBJECTS, stdin=d.file(f"{guide.ORG}-objects.tar"))
    d.stack.run(*START_ALL)
    wait_until("the restored app's health check", lambda: healthy(d.base), START_TIMEOUT_SECONDS)
    d.run(guide.RESET_PASSWORD, stdin=d.secret("restored"))
    admin = sign_in(d.base, guide.ADMIN_EMAIL, d.passwords["restored"])
    lead = next(u for u in expect(admin.get("/v1/admin/users")) if u["email"] == guide.LEAD_EMAIL)
    check(not lead["has_password"], "the restored copy holds the lead's password")
    expect(admin.patch(f"/v1/admin/users/{lead['id']}", json={"password": d.passwords["lead"]}))
    restored = sign_in(d.base, guide.LEAD_EMAIL, d.passwords["lead"])
    data = expect(restored.get(f"/v1/evidence/{d.evidence}/download")).content
    check(sha256_hex(data) == d.evidence_sha256, "the restored evidence fails its SHA-256")


# ---- what the checks compare ----------------------------------------------------------------


def _kit(c: httpx.Client) -> Any:
    """The organization's kit, without where and when it was exported."""
    kit = expect(c.get("/v1/admin/kit"))
    kit.pop("source")
    return kit


def _teams(c: httpx.Client) -> list[tuple[str, str, str]]:
    return sorted((w["name"], w["slug"], w["code"]) for w in expect(c.get("/v1/admin/workspaces")))


def _people(c: httpx.Client) -> list[tuple[str, str, str, tuple[str, ...]]]:
    """Everyone but the admins: email, name, clearance and roles (`role@<team slug>`)."""
    slugs = {w["id"]: w["slug"] for w in expect(c.get("/v1/admin/workspaces"))}
    people: list[tuple[str, str, str, tuple[str, ...]]] = []
    for u in expect(c.get("/v1/admin/users")):
        roles = sorted(f"{r['role']}@{slugs.get(r['workspace_id'], '')}" for r in u["roles"])
        if ADMIN_ROLE not in roles:
            people.append((u["email"], u["display_name"], u["tlp_clearance"], tuple(roles)))
    return sorted(people)


def _unzipped(path: Path) -> dict[str, bytes]:
    with zipfile.ZipFile(path) as z:
        return {name: z.read(name) for name in z.namelist()}


def _sums_hold(files: dict[str, bytes], what: str) -> None:
    """Every file `SHA256SUMS` names has that hash, and it names every other file."""
    sums: dict[str, str] = {}
    for line in files[SUMS].decode().splitlines():
        digest, _, name = line.partition("  ")
        sums[name] = digest
    wrong = [name for name, digest in sums.items() if sha256_hex(files.get(name, b"")) != digest]
    unnamed = sorted(set(files) - set(sums) - {SUMS})
    check(not wrong and not unnamed, f"{what}: SHA256SUMS fails for {wrong}, or leaves out {unnamed}")


def _archived(readme: bytes) -> str:
    """What a README's `Archived:` line says, or nothing without one."""
    for line in readme.decode().splitlines():
        if line.startswith(ARCHIVED_LINE):
            return line[len(ARCHIVED_LINE) :].strip()
    return ""


# ---- running it -----------------------------------------------------------------------------


def phases(d: Drill, args: argparse.Namespace) -> list[Phase]:
    """The drill's phases, in order, each with a name to report a failure under."""
    return [
        ("0. the guide shows the drill's commands", lambda: documented(d)),
        ("1. stand up", lambda: stand_up(d, build=not args.no_build)),
        ("2. the one command", lambda: one_command(d)),
        ("3. the browser route", lambda: browser_route(d)),
        ("4. work in the incident", lambda: do_work(d)),
        ("5. purge the second organization", lambda: purge_the_second(d)),
        ("6. archive", lambda: archive(d)),
        ("7. the close-out package", lambda: close_out(d)),
        ("8. the handover", lambda: handover(d)),
        ("9. the restorable dump", lambda: dump(d)),
        ("10. purge", lambda: purge_the_first(d)),
        ("11. restore the dump", lambda: restore(d)),
    ]


def parse(argv: list[str]) -> argparse.Namespace:
    """The command line."""
    return drill_parser(__doc__.split("\n\n", maxsplit=1)[0], DEFAULT_PROJECT, DEFAULT_PORT).parse_args(argv)


def main(argv: list[str]) -> int:
    """Run every phase; returns the exit status."""
    args = parse(argv)
    base, env = drill_env(args.port, STACK_SETTINGS)
    with tempfile.TemporaryDirectory(prefix="bluemeld-incident-") as folder:
        d = Drill(Stack(ROOT, args.project, env), base, Path(folder))
        return run_phases(phases(d, args), d.stack, teardown=d.stack, keep=args.keep)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
