"""Building blocks for deploy_drill.py and incident_drill.py: the Compose stack they drive, the
phase runner, signed-in clients, a reader for the live-update stream, and a prober that times an
outage. A failed check raises `DrillFailed`, whose message says what failed."""

from __future__ import annotations

import argparse
import hashlib
import os
import queue
import shutil
import subprocess  # nosec B404  # the drill drives docker compose, with arguments of its own
import threading
import time
import traceback
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from contextlib import ExitStack, suppress
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from typing import IO, Any, Final

import httpx

PASSWORD: Final = "bluemeld"  # every demo account's
REQUEST_TIMEOUT_SECONDS: Final = 30
POLL_SECONDS: Final = 0.5
ERROR_PREVIEW_CHARS: Final = 300
STDERR_TAIL_CHARS: Final = 1500
JSON_MARKER: Final = "json"
DETAIL: Final = "detail"  # the key of every BlueMeld error body
DOCKER: Final = shutil.which("docker") or "docker"
DEFAULT_COMPOSE_FILE: Final = "docker-compose.yml"
LOG_TAIL_LINES: Final = "80"
# The server sends a keepalive every 15 s, so a read that waits longer has lost it.
STREAM_READ_TIMEOUT_SECONDS: Final = 40
STREAM_CONNECT_TIMEOUT_SECONDS: Final = 10
STREAM_PATH: Final = "/v1/stream"
# A probe waits this long for an answer: well past the app's database connect timeout (10 s), so a
# probe that takes it has hung.
PROBE_TIMEOUT_SECONDS: Final = 30
PROBE_PAUSE_SECONDS: Final = 0.05


class DrillFailed(Exception):
    """A check of the drill failed; the message says what failed."""


def check(condition: bool, failure: str) -> None:
    """Fail the drill with `failure` unless `condition` holds (an assert would vanish under -O)."""
    if not condition:
        raise DrillFailed(failure)


def sha256_hex(data: bytes) -> str:
    """The SHA-256 of `data`, as BlueMeld records it."""
    return hashlib.sha256(data).hexdigest()


def timed(work: Callable[[], object]) -> float:
    """Run `work`; returns the seconds it took."""
    start = time.monotonic()
    work()
    return time.monotonic() - start


def wait_until(what: str, ready: Callable[[], bool], timeout: float) -> float:
    """Poll `ready` until it holds (a request error counts as not yet); returns the seconds it took.
    Fails the drill after `timeout` seconds, naming `what` it waited for."""
    start = time.monotonic()
    while time.monotonic() - start < timeout:
        with suppress(httpx.HTTPError):
            if ready():
                return time.monotonic() - start
        time.sleep(POLL_SECONDS)
    raise DrillFailed(f"waited {timeout:.0f} s for {what}")


# ---- the stack ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Stack:
    """`docker compose -p <project>` on the repository's compose files, with the drill's environment."""

    root: Path
    project: str
    env: Mapping[str, str]
    files: tuple[str, ...] = (DEFAULT_COMPOSE_FILE,)

    def command(self, args: Sequence[str]) -> list[str]:
        """The command as an operator types it: `docker compose -p <project> [-f …] args`; the
        files are named only when there is more than Compose's default one."""
        files = [] if self.files == (DEFAULT_COMPOSE_FILE,) else [p for f in self.files for p in ("-f", f)]
        return ["docker", "compose", "-p", self.project, *files, *args]

    def run(  # pylint: disable=too-many-arguments  # each redirect is optional
        self,
        *args: str,
        timeout: float = 600,
        stdin: Path | None = None,
        stdout: Path | None = None,
        quiet: bool = True,
    ) -> str:
        """Run `docker compose … args` and return its output; fails the drill when it exits with an
        error. `stdin` and `stdout` redirect from and to files; `quiet=False` shows the output."""
        command = self.command(args)
        shown = " ".join(command) + (f" < {stdin.name}" if stdin else "") + (f" > {stdout.name}" if stdout else "")
        print(f"  $ {shown}", flush=True)
        with ExitStack() as files:
            source: IO[bytes] | int = files.enter_context(stdin.open("rb")) if stdin else subprocess.DEVNULL
            sink: IO[bytes] | int | None = files.enter_context(stdout.open("wb")) if stdout else _capture(quiet)
            try:
                done = subprocess.run(  # nosec B603  # docker, with arguments of the drill's own; no shell
                    [DOCKER, *command[1:]],
                    cwd=self.root,
                    env=dict(self.env),
                    stdin=source,
                    stdout=sink,
                    stderr=_capture(quiet),
                    timeout=timeout,
                    check=False,
                )
            except subprocess.TimeoutExpired as e:
                raise DrillFailed(f"`{shown}` did not finish within {timeout:.0f} s") from e
        errors = (done.stderr or b"").decode(errors="replace")[-STDERR_TAIL_CHARS:]
        check(done.returncode == 0, f"`{shown}` exited with {done.returncode}: {errors.strip()}")
        return (done.stdout or b"").decode(errors="replace")

    def succeeds(self, *args: str) -> bool:
        """Whether `docker compose … args` exits with 0 (its output is dropped)."""
        done = subprocess.run(  # nosec B603  # docker, with arguments of the drill's own; no shell
            [DOCKER, *self.command(args)[1:]],
            cwd=self.root,
            env=dict(self.env),
            capture_output=True,
            timeout=60,
            check=False,
        )
        return done.returncode == 0

    def volumes(self) -> list[str]:
        """The project's volumes that still exist."""
        label = f"label=com.docker.compose.project={self.project}"
        done = subprocess.run(  # nosec B603  # docker, with arguments of the drill's own; no shell
            [DOCKER, "volume", "ls", "-q", "--filter", label], capture_output=True, timeout=60, check=False
        )
        check(done.returncode == 0, f"docker volume ls failed: {done.stderr.decode(errors='replace')}")
        return done.stdout.decode().split()

    def started_at(self, service: str) -> str:
        """When the service's container last started, as Docker records it."""
        container = self.run("ps", "-q", service).strip()
        check(bool(container), f"no container is running for {service}")
        done = subprocess.run(  # nosec B603  # docker, with arguments of the drill's own; no shell
            [DOCKER, "inspect", "-f", "{{.State.StartedAt}}", container], capture_output=True, timeout=60, check=False
        )
        check(done.returncode == 0, f"docker inspect {container} failed: {done.stderr.decode(errors='replace')}")
        return done.stdout.decode().strip()


def _capture(quiet: bool) -> int | None:
    return subprocess.PIPE if quiet else None


# ---- running a drill ------------------------------------------------------------------------

Phase = tuple[str, Callable[[], None]]


@dataclass
class DrillState:
    """What every drill's phases share: the stack under test, the app's address, and a folder for the
    files the drill writes on the host."""

    stack: Stack
    base: str
    folder: Path


def drill_parser(description: str, project: str, port: int) -> argparse.ArgumentParser:
    """The command line every drill takes: its Compose project and port, whether to build the image,
    and whether to leave the stack running."""
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--project", default=project, help="the Compose project (default %(default)s)")
    parser.add_argument("--port", type=int, default=port, help="the app's host port (default %(default)s)")
    parser.add_argument("--no-build", action="store_true", help="reuse the image the last run built")
    parser.add_argument("--keep", action="store_true", help="leave the stack running at the end, to look at it")
    return parser


def drill_env(port: int, settings: Mapping[str, str]) -> tuple[str, dict[str, str]]:
    """The app's address on `port`, and the environment its stack runs with: this shell's, with
    `settings`, the port and the address on top."""
    base = f"http://127.0.0.1:{port}"
    return base, {**os.environ, **settings, "BLUEMELD_PORT": str(port), "BLUEMELD_BASE_URL": base}


def app_log(stack: Stack) -> None:
    """Print the end of the app's log, to show why a check failed."""
    try:
        print(stack.run("logs", "--no-color", "--tail", LOG_TAIL_LINES, "app"))
    except DrillFailed as e:
        print(f"  (no app log: {e})")


def run_phases(phases: Sequence[Phase], stack: Stack, *, teardown: Stack, keep: bool) -> int:
    """Run the phases in order, and return the exit status: 0 when every check passed, or 1 at the
    first that failed (a check, or an exception), after printing the failure, its phase and the end of
    the app's log. At the end `teardown` removes the stack and its volumes, unless `keep`."""
    began = time.monotonic()
    try:
        for name, phase in phases:
            print(f"== {name}", flush=True)
            try:
                phase()
            except DrillFailed as e:
                print(f"DRILL FAILED in phase {name}: {e}", flush=True)
                app_log(stack)
                return 1
            except Exception:  # pylint: disable=broad-exception-caught  # any other failure, reported the same way
                print(f"DRILL FAILED in phase {name}, with an exception:\n{traceback.format_exc()}", flush=True)
                app_log(stack)
                return 1
    finally:
        if not keep:
            teardown.run("down", "-v", "--remove-orphans")
    print(f"DRILL OK in {time.monotonic() - began:.0f} s")
    return 0


# ---- the API --------------------------------------------------------------------------------


def sign_in(base: str, email: str, password: str = PASSWORD) -> httpx.Client:
    """A client signed in as `email` (a demo account, unless `password` is given), sending its CSRF
    token on every request. With the email in several organizations, the one the password fits."""
    c = httpx.Client(base_url=base, timeout=REQUEST_TIMEOUT_SECONDS)
    me = expect(c.post("/v1/auth/login", json={"email": email, "password": password}))
    c.headers["x-csrf-token"] = me["csrf_token"]
    return c


def same_session(c: httpx.Client, timeout: httpx.Timeout | float = REQUEST_TIMEOUT_SECONDS) -> httpx.Client:
    """Another client on `c`'s session (its cookie and CSRF token), for another thread, or to keep
    the session while `c` signs in again."""
    return httpx.Client(base_url=c.base_url, cookies=dict(c.cookies), headers=dict(c.headers), timeout=timeout)


def expect(r: httpx.Response, status: int | None = None) -> Any:
    """The parsed JSON body (untyped), or the response itself when the body is not JSON. Fails the
    drill unless the status is `status` (any 2xx when None)."""
    ok = r.status_code == status if status is not None else r.is_success
    wanted = status if status is not None else "2xx"
    check(
        ok, f"{r.request.method} {r.request.url.path} -> {r.status_code}, not {wanted}: {r.text[:ERROR_PREVIEW_CHARS]}"
    )
    return r.json() if JSON_MARKER in r.headers.get("content-type", "") else r


def healthy(base: str) -> bool:
    """Whether the app's health check answers."""
    return httpx.get(f"{base}/v1/health", timeout=REQUEST_TIMEOUT_SECONDS).status_code == HTTPStatus.OK


def has_detail(r: httpx.Response) -> bool:
    """Whether the body is BlueMeld's JSON error shape, `{"detail": …}`."""
    if JSON_MARKER not in r.headers.get("content-type", ""):
        return False
    try:
        body = r.json()
    except ValueError:
        return False
    return isinstance(body, dict) and DETAIL in body


# ---- the live-update stream -----------------------------------------------------------------


class LiveStream:
    """One person's live-update stream (`GET /v1/stream`), read on a thread: its status, and each
    `event:` and `data:` line, go into a queue, and None when the stream ends."""

    def __init__(self, c: httpx.Client, topics: Sequence[str]) -> None:
        timeout = httpx.Timeout(STREAM_CONNECT_TIMEOUT_SECONDS, read=STREAM_READ_TIMEOUT_SECONDS)
        self._client = same_session(c, timeout)
        self._lines: queue.Queue[str | None] = queue.Queue()
        self.seen: list[str] = []
        self.ended = threading.Event()
        threading.Thread(target=self._read, args=(",".join(topics),), name="drill-stream", daemon=True).start()

    def _read(self, topics: str) -> None:
        try:
            with self._client.stream("GET", STREAM_PATH, params={"topics": topics}) as r:
                self._lines.put(f"status: {r.status_code}")
                for line in r.iter_lines():
                    if line.startswith(("event:", "data:")):
                        self._lines.put(line)
        except httpx.HTTPError as e:
            self._lines.put(f"error: {type(e).__name__}")
        finally:
            self.ended.set()
            self._lines.put(None)

    def wait_for(self, prefix: str, timeout: float) -> str:
        """The next line that starts with `prefix`; fails the drill when the stream ends first or
        nothing comes within `timeout` seconds."""
        deadline = time.monotonic() + timeout
        while (left := deadline - time.monotonic()) > 0:
            try:
                line = self._lines.get(timeout=left)
            except queue.Empty:
                break
            check(line is not None, f"the live-update stream ended while waiting for {prefix!r}; it sent {self.seen}")
            assert line is not None  # nosec B101  # check() has just failed the drill otherwise
            self.seen.append(line)
            if line.startswith(prefix):
                return line
        raise DrillFailed(f"no {prefix!r} on the live-update stream within {timeout:.0f} s; it sent {self.seen}")

    def close(self) -> None:
        """Stop reading (the thread ends with the connection)."""
        self._client.close()


# ---- the outage prober ----------------------------------------------------------------------


@dataclass(frozen=True)
class Answer:
    """One probe: when it started (seconds after the prober started), how long it took, its status
    (None when no HTTP answer came) and whether the body was a JSON error."""

    at: float
    seconds: float
    status: int | None
    json_detail: bool
    error: str = ""

    def __str__(self) -> str:
        what = f"status {self.status}" if self.status is not None else self.error
        shape = ", JSON detail" if self.json_detail else ""
        return f"{what}{shape} at +{self.at:.1f} s after {self.seconds:.2f} s"


class Prober:
    """Sends the same GET, on `c`'s session, over and over on a thread, keeping every answer."""

    def __init__(self, c: httpx.Client, path: str) -> None:
        self._client = same_session(c, PROBE_TIMEOUT_SECONDS)
        self._path = path
        self._stop = threading.Event()
        self.started = time.monotonic()
        self.answers: list[Answer] = []
        self._thread = threading.Thread(target=self._run, name="drill-prober", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.is_set():
            self.answers.append(self._probe())
            self._stop.wait(PROBE_PAUSE_SECONDS)

    def _probe(self) -> Answer:
        at = time.monotonic()
        try:
            r = self._client.get(self._path)
        except httpx.HTTPError as e:
            return Answer(at - self.started, time.monotonic() - at, None, False, type(e).__name__)
        return Answer(at - self.started, time.monotonic() - at, r.status_code, has_detail(r))

    def now(self) -> float:
        """Seconds since the prober started."""
        return time.monotonic() - self.started

    def succeeded_since(self, at: float, count: int) -> bool:
        """Whether at least `count` probes started after `at` and every one of them succeeded."""
        later = [a for a in list(self.answers) if a.at >= at]
        return len(later) >= count and all(a.status == HTTPStatus.OK for a in later)

    def stop(self) -> list[Answer]:
        """Stop probing; returns every answer, in order."""
        self._stop.set()
        self._thread.join(PROBE_TIMEOUT_SECONDS + POLL_SECONDS)
        self._client.close()
        return list(self.answers)


def listed(answers: Sequence[Answer], most: int = 3) -> str:
    """The first `most` answers, one after the other."""
    return "; ".join(str(a) for a in answers[:most])


def statuses(answers: Sequence[Answer]) -> str:
    """How many answers had each status, as `503×12, ConnectError×1`."""
    counts = Counter(str(a.status) if a.status is not None else a.error for a in answers)
    return ", ".join(f"{k}×{n}" for k, n in sorted(counts.items())) or "none"
