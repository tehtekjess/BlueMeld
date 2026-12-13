"""The operator's guide (docs/user-guide.md) as the incident drill runs it: every command the drill
runs, as the guide shows it, and the files it writes for them. `incident_drill.py` runs them in order
and checks that the guide still shows each one, so the guide and the drill can't drift apart.

A command is one `docker compose …` line (`Step`). The host files it names are in the drill's own
folder when it runs: one it copies to is named `./<file>`, one it reads or writes through a redirect
(`stdin`, `stdout`) by its name alone. A placeholder in angle brackets (the handover's SHA-256) is
filled in at run time. The browser route's bare `create-org` needs a terminal, so the drill runs it
with `-T` and the password on standard input instead.
"""

from __future__ import annotations

import json
import re
import shlex
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

ORG: Final = "acme"
ORG_NAME: Final = "Acme incident 2026-10"
ADMIN_EMAIL: Final = "ir-lead@yourfirm.example"
LEAD_EMAIL: Final = "lee@yourfirm.example"
TEAM_SLUG: Final = "ir"
# The second organization the browser route makes, and that is purged with the first still there.
SECOND: Final = "beta"
SECOND_ADMIN: Final = "ir-lead@beta.example"
HANDOVER_HASH: Final = "<the SHA-256 the customer confirmed>"
# What the guide pipes into a command that reads a password from standard input.
PASSWORD_PIPE: Final = "printf '%s\\n' \"$ADMIN_PASSWORD\" | "
NEW_PASSWORD_PIPE: Final = "printf '%s\\n' \"$PASSWORD\" | "
HOST_FILE: Final = "./"
INPUTS: Final = ("kit.json", "teams.csv", "users.csv")
# Where the guide puts a file inside a container while a command runs; each block removes its own.
TMP: Final = "/tmp"  # nosec B108  # the container's, as the guide's commands use it


@dataclass(frozen=True)
class Step:
    """One `docker compose` command: its arguments, the host file it reads (`stdin`) or writes
    (`stdout`), and what the guide pipes into it (`pipe`, run as `stdin`)."""

    args: tuple[str, ...]
    stdin: str | None = None
    stdout: str | None = None
    pipe: str = ""

    def shown(self) -> str:
        """The command as the guide shows it."""
        line = f"{self.pipe}docker compose {shlex.join(self.args)}"
        if self.stdin:
            line += f" < {self.stdin}"
        if self.stdout:
            line += f" > {self.stdout}"
        return line

    def run_args(self, folder: Path, values: Mapping[str, str]) -> tuple[str, ...]:
        """The arguments as the drill runs them: host files in `folder`, placeholders filled in."""
        return tuple(_filled(a, folder, values) for a in self.args)


@dataclass(frozen=True)
class Pipe:
    """Two commands, the first's output piped into the second (the drill passes it through a file)."""

    first: Step
    second: Step

    def shown(self) -> str:
        """The pipeline as the guide shows it."""
        return f"{self.first.shown()} | {self.second.shown()}"


def _filled(arg: str, folder: Path, values: Mapping[str, str]) -> str:
    if arg.startswith(HOST_FILE):
        return str(folder / arg[len(HOST_FILE) :])
    for placeholder, value in values.items():
        arg = arg.replace(placeholder, value)
    return arg


def _exec(*args: str) -> tuple[str, ...]:
    return ("exec", "-T", "app", *args)


def _built_inside(command: str, file: str) -> tuple[Step, Step, Step]:
    """A file a command makes, built inside the container and copied out, as part 3 does."""
    return (
        Step(_exec("sh", "-c", f"{command} > {TMP}/{file}")),
        Step(("cp", f"app:{TMP}/{file}", f"{HOST_FILE}{file}")),
        Step(_exec("rm", f"{TMP}/{file}")),
    )


# ---- part 1: stand up ----------------------------------------------------------------------------

# The guide pulls the release's image, then starts it. The drill builds that image from the working tree
# instead (a release is published only once it is tagged), so it runs START but not PULL.
PULL: Final = Step(("pull",))
START: Final = Step(("up", "-d", "--wait"))
DOWN: Final = Step(("down", "-v"))

# ---- part 2: the one command, and the browser route ----------------------------------------------

COPY_IN: Final = tuple(Step(_exec("sh", "-c", f"umask 077; cat > {TMP}/{f}"), stdin=f) for f in INPUTS)
_CREATE: Final = ("bluemeld", "create-org", "--name", ORG_NAME, "--slug", ORG, "--admin-email", ADMIN_EMAIL)
CREATE_ORG: Final = Step(
    _exec(*_CREATE, "--admin-password", "-", *(arg for f in INPUTS for arg in (f"--{Path(f).stem}", f"{TMP}/{f}"))),
    pipe=PASSWORD_PIPE,
)
CLEAN_INPUTS: Final = Step(_exec("rm", *(f"{TMP}/{f}" for f in INPUTS)))
# The browser route's bare create-org, as the guide shows it: with a terminal, it asks for the password.
CREATE_BARE: Final = Step(("exec", "app", *_CREATE, "--admin-password", "-"))

EXPORT_KIT: Final = Step(_exec("bluemeld", "export-kit", "--org", ORG), stdout="kit.json")

# ---- parts 3 to 5 ----------------------------------------------------------------------------------

ARCHIVE: Final = Step(_exec("bluemeld", "archive", "--org", ORG))
CLOSE_OUT: Final = _built_inside(f"bluemeld close-out --org {ORG}", f"{ORG}-closeout.zip")
HANDOVER: Final = _built_inside(f"bluemeld handover --org {ORG}", f"{ORG}-handover.zip")
DUMP: Final = (
    Step(("cp", "scripts/handover_dump.sh", f"db:{TMP}/handover_dump.sh")),
    Pipe(
        Step(_exec("bluemeld", "scrub-sql")),
        Step(("exec", "-T", "db", "sh", "-c", f"sh {TMP}/handover_dump.sh > {TMP}/{ORG}-database.dump")),
    ),
    Step(("cp", f"db:{TMP}/{ORG}-database.dump", f"{HOST_FILE}{ORG}-database.dump")),
    Step(("exec", "-T", "-u", "root", "db", "rm", f"{TMP}/handover_dump.sh", f"{TMP}/{ORG}-database.dump")),
)
OBJECTS: Final = (
    Step(_exec("sh", "-c", f"tar -C /data -cf {TMP}/{ORG}-objects.tar objects")),
    Step(("cp", f"app:{TMP}/{ORG}-objects.tar", f"{HOST_FILE}{ORG}-objects.tar")),
    Step(_exec("rm", f"{TMP}/{ORG}-objects.tar")),
)
RESET_PASSWORD: Final = Step(
    _exec("bluemeld", "reset-password", "--org", ORG, "--email", ADMIN_EMAIL, "--activate"), pipe=NEW_PASSWORD_PIPE
)
PURGE: Final = _built_inside(
    f"bluemeld purge-org --org {ORG} --confirm {ORG} --handover-sha256 {HANDOVER_HASH}", f"{ORG}-sanitize-record.json"
)


def documented() -> list[str]:
    """Every command the drill runs (or, for `pull` and the bare `create-org`, stands for), as the
    guide must show it. The restore's are the README's, which the deployment drill checks."""
    steps: list[Step | Pipe] = [PULL, START, *COPY_IN, CREATE_ORG, CLEAN_INPUTS, CREATE_BARE, EXPORT_KIT, ARCHIVE]
    steps += [*CLOSE_OUT, *HANDOVER, *DUMP, *OBJECTS, RESET_PASSWORD, *PURGE, DOWN]
    return [s.shown() for s in steps]


def one_line(text: str) -> str:
    """Text with each `\\` line continuation joined and every run of spaces made one, as a shell
    reads a command split over lines."""
    return re.sub(r"[ \t]+", " ", re.sub(r"\\\n[ \t]*", " ", text))


def missing_from(guide: str, commands: Sequence[str]) -> list[str]:
    """The commands the guide doesn't show, as a shell would read them."""
    text = one_line(guide)
    return [c for c in commands if one_line(c) not in text]


# ---- the files the operator prepares ---------------------------------------------------------------


def kit_json() -> str:
    """The firm kit the drill stands the organization up from."""
    kit = {
        "kit_version": 1,
        "settings": {"coach_mode": "guided", "settings": {"management_view": "live"}},
        "question_bank": [{"trigger_kind": "host", "question": "What else ran on this host that hour?"}],
        "threat_actors": [{"name": "INVOICE SPIDER", "kind": "named", "brief": {"text": "Phishes.", "tlp": "AMBER"}}],
        "requirements": [{"text": "Is data leaving the network?", "why": "Whether to notify the regulator"}],
    }
    return json.dumps(kit, indent=2)


def teams_csv() -> str:
    """One team, as the guide's example has it."""
    return f"name,slug,code\nIncident team,{TEAM_SLUG},IR\n"


def users_csv(lead_password: str) -> str:
    """The incident's people: a lead with a password, and two who would sign in with SSO."""
    return (
        "email,display_name,password,roles,tlp_clearance,executor_groups\n"
        f"{LEAD_EMAIL},Lee Park,{lead_password},lead@{TEAM_SLUG},AMBER,\n"
        "ian@yourfirm.example,Ian Shaw,,intel_lead,RED,\n"
        "mara@yourfirm.example,Mara Cole,,management,AMBER,\n"
    )
