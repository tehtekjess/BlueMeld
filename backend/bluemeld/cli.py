"""Command line: serve, worker, seed-demo, import-attack, and the operator's commands for an incident
deployment, create-org among them (`incident/commands.py`)."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Callable, Mapping
from typing import Final

import uvicorn
from sqlalchemy import select
from sqlalchemy.orm import Session

from .app import bootstrap
from .core.audit import audit
from .core.models import Organization
from .core.stored_text import register as check_stored_text
from .db import configure, new_session
from .incident.commands import COMMANDS as OPERATOR_COMMANDS
from .seed.attack import ATTACK_IMPORTED, import_stix_bundle
from .seed.demo import seed_demo
from .server import KEEP_ALIVE_SECONDS
from .worker import main as run_worker

DEFAULT_PORT: Final = 8000


def _parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="bluemeld")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="run the API and the embedded worker")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=DEFAULT_PORT)
    s.add_argument("--reload", action="store_true")
    sub.add_parser("worker", help="run the background worker on its own")
    sub.add_parser("seed-demo", help="create the demo organization (password: bluemeld)")
    i = sub.add_parser("import-attack", help="import the MITRE ATT&CK Enterprise STIX bundle")
    i.add_argument("path")
    for name, command in OPERATOR_COMMANDS.items():
        command.arguments(sub.add_parser(name, help=command.help))
    return ap


def _serve(a: argparse.Namespace) -> None:
    uvicorn.run("bluemeld.main:app", host=a.host, port=a.port, reload=a.reload, timeout_keep_alive=KEEP_ALIVE_SECONDS)


def _worker(_a: argparse.Namespace) -> None:
    run_worker()


def _seed_demo(db: Session, _a: argparse.Namespace) -> None:
    org = seed_demo(db)
    print(
        "Demo organization created (sign in as lee@demo.test / bluemeld)" if org else "Demo organization already exists"
    )


def _import_attack(db: Session, a: argparse.Namespace) -> None:
    """Replace the catalog, which every organization shares, and audit it in each of them as the
    server's own action (the web import is audited as its admin's)."""
    with open(a.path, encoding="utf-8") as f:
        n, v = import_stix_bundle(db, json.load(f))
    for org_id in db.scalars(select(Organization.id)).all():
        audit(
            db,
            None,
            ATTACK_IMPORTED,
            target_type="organization",
            target_id=org_id,
            org_id=org_id,
            techniques=n,
            version=v,
        )
    db.commit()
    print(f"Imported {n} techniques (ATT&CK {v})")


# Commands that run on their own, and commands that need the database set up first.
STANDALONE: Final[Mapping[str, Callable[[argparse.Namespace], None]]] = {"serve": _serve, "worker": _worker}
WITH_DATABASE: Final[Mapping[str, Callable[[Session, argparse.Namespace], None]]] = {
    "seed-demo": _seed_demo,
    "import-attack": _import_attack,
    **{name: command.run for name, command in OPERATOR_COMMANDS.items()},
}


def main(argv: list[str] | None = None) -> int:
    """Run a command; returns the process exit status."""
    a = _parser().parse_args(argv)
    standalone = STANDALONE.get(a.cmd)
    if standalone:
        standalone(a)
        return 0
    configure()
    check_stored_text()  # as the API does: text a column can't hold is refused, on SQLite too
    bootstrap()
    db = new_session()
    try:
        WITH_DATABASE[a.cmd](db, a)
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
