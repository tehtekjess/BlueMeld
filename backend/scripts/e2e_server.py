"""Serve BlueMeld for the browser end-to-end suite (frontend/e2e).

A fresh SQLite database and object store in .dev/e2e-<port> (wiped at each start), the demo organization seeded,
the embedded worker on, and the built front end from frontend/dist. Playwright starts this
through its webServer setting; run it by hand to debug:

    cd backend && .venv/Scripts/python scripts/e2e_server.py      # http://127.0.0.1:8765

With E2E_EMPTY=1 the server is a fresh install instead: no demo, no organization, so the sign-in page offers the
first-run setup, open for 15 minutes, and says so in what the server writes to standard error, as in its log. The
setup's spec starts one of these for itself (frontend/e2e/emptyServer.ts), since a server can be set up only once.

Build the front end first (`cd frontend && npm run build`).
"""

from __future__ import annotations

import os
import shutil
import stat
import sys
from pathlib import Path
from typing import Final

import uvicorn

from bluemeld.server import KEEP_ALIVE_SECONDS

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DEFAULT_PORT: Final = "8765"
# Set to "1" for a server with no organization (the first-run setup) instead of the demo.
EMPTY_FLAG: Final = "E2E_EMPTY"
ON: Final = "1"


def _remove_tree(folder: Path) -> None:
    """Delete `folder`, clearing the read-only flag evidence files carry (Windows refuses otherwise)."""
    for path in folder.rglob("*"):
        if path.is_file():
            os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    shutil.rmtree(folder)


def main() -> int:
    """Start a fresh e2e stack on E2E_PORT (default 8765), with the demo or, with E2E_EMPTY=1, no organization,
    and serve until stopped."""
    port = int(os.environ.get("E2E_PORT", DEFAULT_PORT))
    demo = os.environ.get(EMPTY_FLAG) != ON
    dist = ROOT / "frontend" / "dist"
    if not (dist / "index.html").exists():
        print("frontend/dist is missing: run `npm run build` in frontend/ first", file=sys.stderr)
        return 1
    # A fixed folder under the git-ignored .dev/, wiped at every start (Playwright kills the
    # server, so it can't clean up after itself). Evidence files are read-only: clear the flag.
    tmp = ROOT / ".dev" / f"e2e-{port}"
    if tmp.exists():
        _remove_tree(tmp)
    (tmp / "objects").mkdir(parents=True)
    os.environ.update(
        {
            "BLUEMELD_DATABASE_URL": f"sqlite:///{(tmp / 'e2e.db').as_posix()}",
            "BLUEMELD_STORAGE_DIR": str(tmp / "objects"),
            "BLUEMELD_DEMO_MODE": "true" if demo else "false",
            "BLUEMELD_RUN_WORKER": "true",
            "BLUEMELD_WORKER_POLL_SECONDS": "0.2",
            "BLUEMELD_FRONTEND_DIST": str(dist),
            "BLUEMELD_BASE_URL": f"http://127.0.0.1:{port}",
        }
    )
    sys.path.insert(0, str(HERE.parent))
    what = "the demo" if demo else "no organization: the first-run setup"
    print(f"BlueMeld e2e server: http://127.0.0.1:{port}, {what} (data in {tmp})", flush=True)
    uvicorn.run(
        "bluemeld.main:app",
        host="127.0.0.1",
        port=port,
        log_level="warning",
        timeout_keep_alive=KEEP_ALIVE_SECONDS,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
