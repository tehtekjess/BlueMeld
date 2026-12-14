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
from bluemeld.firstrun.codes import issue_code
from bluemeld.seed.demo import seed_demo
from bluemeld.storage import LocalStorage

TESTS_DIR: Final = Path(__file__).resolve().parent.parent / "tests"
DEMO_USERS: Final = ("lee", "ian", "mara", "gus", "admin")


def _test_module(name: str) -> ModuleType:
    """A module from tests/, which is a folder of scripts rather than a package."""
    if str(TESTS_DIR) not in sys.path:
        sys.path.insert(0, str(TESTS_DIR))
    return importlib.import_module(name)


def _setup_samples(api_samples: ModuleType, tmp: Path) -> dict[str, object]:
    """The first-run setup's samples, on a throwaway database of their own with no organization."""
    app = create_app(database_url=f"sqlite:///{(tmp / 'setup.db').as_posix()}", run_worker=False)
    db = new_session()
    code = issue_code(db)
    db.commit()
    db.close()
    samples: dict[str, object] = api_samples.record_setup(app, code)
    engine().dispose()
    return samples


def main() -> int:
    """Record the first-run setup on a throwaway database with no organization, then seed the demo
    organization into another and write every sample's response."""
    os.environ["BLUEMELD_RUN_WORKER"] = "false"
    os.environ["BLUEMELD_DEMO_MODE"] = "false"
    api_samples, conftest = _test_module("api_samples"), _test_module("conftest")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        (Path(tmp) / "objects").mkdir()
        storage.set_storage(LocalStorage(Path(tmp) / "objects"))
        setup = _setup_samples(api_samples, Path(tmp))
        app = create_app(database_url=f"sqlite:///{(Path(tmp) / 'samples.db').as_posix()}", run_worker=False)
        db = new_session()
        seed_demo(db)
        db.close()
        clients = {who: conftest.UserClient(app, f"{who}@demo.test") for who in DEMO_USERS}
        samples = {**setup, **api_samples.record(clients)}
        for c in clients.values():
            c.http.close()
        storage.set_storage(None)
        engine().dispose()
        api_samples.write(samples)
    print(f"Wrote {len(samples)} samples to {api_samples.FIXTURES}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
