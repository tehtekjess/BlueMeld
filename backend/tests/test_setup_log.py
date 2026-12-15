"""The setup's line reaches the log (SPEC 7, "First-run setup"): the image's own command (the
Dockerfile's CMD, uvicorn with its default logging) starts on a server with no organization, and what
the process writes to standard error, which `docker compose logs app` shows, holds the line that says
until when the setup is open and at what address.

uvicorn sets up only its own loggers, so a line from any other logger that relies on the root
logger's handlers is lost. This runs the real process and reads its output rather than trusting a
logger call."""

from __future__ import annotations

import json
import os
import queue
import re
import subprocess  # nosec B404  # runs this interpreter, with the Dockerfile's own command
import sys
import threading
from datetime import datetime
from pathlib import Path
from typing import IO, Final

from sqlalchemy import create_engine, select
from sqlalchemy.pool import NullPool

from bluemeld.firstrun.models import SETUP_WINDOW, SetupWindow

REPOSITORY: Final = Path(__file__).resolve().parents[2]
BACKEND: Final = REPOSITORY / "backend"
DOCKERFILE: Final = REPOSITORY / "Dockerfile"
BASE_URL: Final = "https://bluemeld.example.test"
LOGGED_WINDOW: Final = re.compile(r"Setup is open until (\d\d:\d\d) UTC at https://bluemeld\.example\.test/: ")
# What uvicorn writes once the app has started, after the setup's line.
STARTED: Final = "Application startup complete."
# Migrating and seeding a new SQLite database takes a few seconds; far more is a hang.
START_SECONDS: Final = 90.0
STOP_SECONDS: Final = 10.0


def _image_command() -> list[str]:
    """The Dockerfile's CMD, on 127.0.0.1 and a port the system picks, with this interpreter."""
    line = next(line for line in DOCKERFILE.read_text(encoding="utf-8").splitlines() if line.startswith("CMD "))
    command = [str(part) for part in json.loads(line.removeprefix("CMD "))]
    command[command.index("--host") + 1] = "127.0.0.1"
    command[command.index("--port") + 1] = "0"
    assert command[:3] == ["python", "-m", "uvicorn"], command
    return [sys.executable, *command[1:]]


def _pump(stream: IO[str], lines: queue.Queue[str]) -> None:
    """Hand each line the process writes on to the test, as it comes."""
    for line in stream:
        lines.put(line)


def _lines_until_started(stream: IO[str]) -> list[str]:
    """What the process writes to standard error, until uvicorn says the app started or the time is up."""
    lines: queue.Queue[str] = queue.Queue()
    threading.Thread(target=_pump, args=(stream, lines), daemon=True).start()
    seen: list[str] = []
    while not any(STARTED in line for line in seen):
        try:
            seen.append(lines.get(timeout=START_SECONDS).rstrip("\n"))
        except queue.Empty:
            break
    return seen


def test_the_images_uvicorn_writes_until_when_the_setup_is_open_and_its_address_to_its_log(tmp_path):
    env = {
        **os.environ,
        "BLUEMELD_DATABASE_URL": f"sqlite:///{(tmp_path / 'bluemeld.db').as_posix()}",
        "BLUEMELD_STORAGE_DIR": str(tmp_path / "objects"),
        "BLUEMELD_BASE_URL": BASE_URL,
        "BLUEMELD_RUN_WORKER": "false",
        "BLUEMELD_DEMO_MODE": "false",
    }
    with subprocess.Popen(  # nosec B603  # this interpreter, with the Dockerfile's command
        _image_command(), cwd=BACKEND, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True
    ) as server:
        try:
            assert server.stderr is not None
            seen = _lines_until_started(server.stderr)
        finally:
            server.terminate()
            server.wait(timeout=STOP_SECONDS)

    untils = [m.group(1) for line in seen if (m := LOGGED_WINDOW.search(line))]
    assert len(untils) == 1, "\n".join(seen)
    assert [(opened + SETUP_WINDOW).strftime("%H:%M") for opened in _stored_windows(env["BLUEMELD_DATABASE_URL"])] == [
        untils[0]
    ]


def _stored_windows(url: str) -> list[datetime]:
    """When the setup opened, as the server's database keeps it, read without starting BlueMeld (a start opens it
    again)."""
    engine = create_engine(url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            return list(conn.scalars(select(SetupWindow.opened_at)).all())
    finally:
        engine.dispose()
