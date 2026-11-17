"""Record API responses for the frontend's component tests (see tests/api_samples.py).

Run from backend/:  .venv/Scripts/python scripts/record_api_samples.py
"""

from __future__ import annotations

import importlib
import os
import sys
import tempfile
from pathlib import Path
from types import ModuleType
from typing import Final

from bluemeld import storage
from bluemeld.app import create_app
from bluemeld.db import engine, new_session
from bluemeld.seed.demo import seed_demo
from bluemeld.storage import LocalStorage

TESTS_DIR: Final = Path(__file__).resolve().parent.parent / "tests"
DEMO_USERS: Final = ("lee", "ian", "mara", "gus", "admin")


def _test_module(name: str) -> ModuleType:
    """A module from tests/, which is a folder of scripts rather than a package."""
    if str(TESTS_DIR) not in sys.path:
        sys.path.insert(0, str(TESTS_DIR))
    return importlib.import_module(name)


def main() -> int:
    """Seed the demo organization into a throwaway database and write every sample's response."""
    os.environ["BLUEMELD_RUN_WORKER"] = "false"
    os.environ["BLUEMELD_SEED_DEMO"] = "false"
    api_samples, conftest = _test_module("api_samples"), _test_module("conftest")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        (Path(tmp) / "objects").mkdir()
        storage.set_storage(LocalStorage(Path(tmp) / "objects"))
        app = create_app(database_url=f"sqlite:///{(Path(tmp) / 'samples.db').as_posix()}", run_worker=False)
        db = new_session()
        seed_demo(db)
        db.close()
        clients = {who: conftest.UserClient(app, f"{who}@demo.test") for who in DEMO_USERS}
        samples = api_samples.record(clients)
        for c in clients.values():
            c.http.close()
        storage.set_storage(None)
        engine().dispose()
        api_samples.write(samples)
    print(f"Wrote {len(samples)} samples to {api_samples.FIXTURES}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
