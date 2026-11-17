"""`bluemeld purge-org` (SPEC 4.25): the slug repeated, a well-formed handover SHA-256 the incident had,
the record on standard output, and an exit status that tells a refusal (1, nothing deleted) from a purge
that left something (3)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from purge_kit import HANDOVER_SHA256, archived, handed_over
from sqlalchemy import func, select

from bluemeld import cli
from bluemeld.config import get_settings
from bluemeld.core.models import Organization
from bluemeld.incident import purge as purge_module
from bluemeld.incident.purge import LEGAL_HOLD, NOT_ARCHIVED
from bluemeld.storage import LocalStorage, set_storage


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _purge_org(*extra: str, slug: str = "demo") -> list[str]:
    return ["purge-org", "--org", slug, *extra]


def _exit(capsys: Any, args: list[str]) -> tuple[int, str]:
    with pytest.raises(SystemExit) as stopped:
        cli.main(args)
    return int(stopped.value.code or 0), str(capsys.readouterr().err)


def _clause(sentence: str) -> str:
    return f"{sentence[:1].lower()}{sentence[1:]}."


def test_purge_org_writes_the_record_and_says_what_it_did(database, demo, db, capsysbinary):
    handed_over(db, archived(db, demo["org"]))

    status = cli.main(_purge_org("--confirm", "demo", "--handover-sha256", f" {HANDOVER_SHA256.upper()} "))

    out, err = capsysbinary.readouterr()
    record = json.loads(out)
    assert status == 0
    assert record["check"] == "passed" and record["handover_sha256"] == HANDOVER_SHA256
    assert err.decode().startswith("Purged demo: ") and err.decode().endswith(" The check found nothing of it left.\n")


@pytest.mark.parametrize(
    ("extra", "problem"),
    [
        (("--confirm", "dem0"), "--confirm must repeat the slug, demo; nothing was deleted (--confirm)."),
        (("--confirm", "demo", "--handover-sha256", "a" * 63), "the handover's SHA-256 must be 64"),
        (("--confirm", "demo", "--handover-sha256", "a" * 65), "the handover's SHA-256 must be 64"),
        (("--confirm", "demo", "--handover-sha256", ""), "the handover's SHA-256 must be 64"),
        (("--confirm", "demo", "--handover-sha256", "g" * 64), "the handover's SHA-256 must be 64"),
    ],
    ids=["a-wrong-confirmation", "63-characters", "65-characters", "empty", "not-hex"],
)
def test_purge_org_refuses_a_mistake_and_deletes_nothing(database, demo, db, capsys, extra, problem):
    archived(db, demo["org"])

    status, err = _exit(capsys, _purge_org(*extra))

    assert status == 1 and err.startswith(f"bluemeld purge-org: {problem}")
    assert db.scalar(select(func.count()).where(Organization.id == demo["org"].id)) == 1


def test_purge_org_refuses_a_live_incident(database, demo, capsys):
    status, err = _exit(capsys, _purge_org("--confirm", "demo"))

    assert (status, err) == (1, f"bluemeld purge-org: {_clause(NOT_ARCHIVED)}\n")


def test_purge_org_refuses_a_legal_hold(database, demo, db, capsys):
    demo["org"].legal_hold = True
    archived(db, demo["org"])

    status, err = _exit(capsys, _purge_org("--confirm", "demo"))

    assert (status, err) == (1, f"bluemeld purge-org: {_clause(LEGAL_HOLD)}\n")


def test_purge_org_refuses_an_unknown_organization(database, capsys):
    status, err = _exit(capsys, _purge_org("--confirm", "nobody", slug="nobody"))

    assert (status, err) == (1, "bluemeld purge-org: there is no organization with the slug nobody.\n")


def test_purge_org_exits_3_when_the_check_finds_something_left(database, demo, db, tmp_env, capsysbinary):
    set_storage(LocalStorage(tmp_env["objects"], lock_days=30))
    archived(db, demo["org"])

    with pytest.raises(SystemExit) as stopped:
        cli.main(_purge_org("--confirm", "demo"))

    out, err = capsysbinary.readouterr()
    assert stopped.value.code == 3
    assert json.loads(out)["check"] == "failed"  # the record is written whatever the check finds
    assert "files the store keeps" in err.decode() and "running the purge again finishes the job" in err.decode()


def test_purge_org_writes_the_record_of_an_interrupted_purge_and_exits_3(database, demo, db, monkeypatch, capsysbinary):
    archived(db, demo["org"])

    def fails(*_: Any) -> int:
        raise OSError("the database went away")

    monkeypatch.setattr(purge_module, "delete_rows", fails)

    with pytest.raises(SystemExit) as stopped:
        cli.main(_purge_org("--confirm", "demo"))

    out, err = capsysbinary.readouterr()
    assert stopped.value.code == 3 and json.loads(out)["check"] == "interrupted"
    assert "the purge was interrupted (the database went away)" in err.decode()
