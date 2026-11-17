"""The firm kit on the command line (SPEC 3.13): `bluemeld export-kit` writes it to standard output, and
`bluemeld create-org --kit` sets a new organization up from it, or creates nothing when it is refused."""

from __future__ import annotations

import json
import os
import subprocess  # nosec B404  # runs this interpreter, with fixed arguments
import sys
from typing import Final

import pytest
from fastapi.testclient import TestClient
from kit_testkit import UNKNOWN_TECHNIQUE, export_kit, kit_file, minimal_kit, new_org, without_source
from sqlalchemy import select

from bluemeld import cli
from bluemeld.config import get_settings
from bluemeld.core.models import AuditLog

from conftest import UserClient


@pytest.fixture(name="new_org")
def new_org_fixture(app, db):
    return new_org(app, db)


CREATE_NEXT: Final = (
    "create-org --name Next --slug acme --admin-email root@acme.test --admin-password pw-acme-2026".split()
)


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def test_export_kit_writes_the_kit_to_standard_output(database, new_org, capsysbinary):
    status = cli.main(["export-kit", "--org", "next"])

    out, err = capsysbinary.readouterr()
    assert status == 0
    assert without_source(json.loads(out)) == without_source(export_kit(new_org[1]))
    assert err == b"Exported the kit of next\n"


def test_export_kit_of_an_unknown_organization_is_refused(database, capsys):
    with pytest.raises(SystemExit) as stopped:
        cli.main(["export-kit", "--org", "nobody"])

    assert stopped.value.code == 1
    assert capsys.readouterr().err == "bluemeld export-kit: there is no organization with the slug nobody.\n"


def test_create_org_with_a_kit_sets_the_organization_up_from_it(database, tmp_path, capsys):
    actor = {"name": "INVOICE SPIDER", "kind": "named"}
    kit = minimal_kit(settings={"coach_mode": "guided"}, threat_actors=[actor], question_bank=[])

    status = cli.main([*CREATE_NEXT, "--kit", kit_file(tmp_path, kit)])

    admin = UserClient(database, "root@acme.test", "pw-acme-2026")
    exported = export_kit(admin)
    assert status == 0
    assert exported["settings"]["coach_mode"] == "guided" and exported["question_bank"] == []
    assert [a["name"] for a in exported["threat_actors"]] == ["INVOICE SPIDER"]
    out = capsys.readouterr().out.splitlines()
    assert out[0].startswith("Created organization acme")
    assert out[1] == "Imported the kit: 1 settings; question bank 0, threat actors 1"


def test_create_org_lists_what_the_kit_left_out(database, tmp_path, capsys):
    kit = minimal_kit(ttp_templates=[{"attack_id": UNKNOWN_TECHNIQUE, "fields": []}])

    cli.main([*CREATE_NEXT, "--kit", kit_file(tmp_path, kit)])

    assert f"Left out of ttp templates: {UNKNOWN_TECHNIQUE}. This server's ATT&CK" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("kit", "problem"),
    [
        (minimal_kit(kit_version=2), "The kit was made by a newer BlueMeld (kit version 2)"),
        (
            minimal_kit(ttp_templates=[{"attack_id": "T1078", "fields": [{"key": "x", "kind": "telepathy"}]}]),
            "The kit's template for T1078: Field x: the kind must be one of",
        ),
    ],
    ids=["refused-when-read", "refused-while-imported"],
)
def test_create_org_with_a_kit_it_refuses_creates_nothing(database, tmp_path, capsys, kit, problem):
    with pytest.raises(SystemExit) as stopped:
        cli.main([*CREATE_NEXT, "--kit", kit_file(tmp_path, kit)])

    assert stopped.value.code == 1
    err = capsys.readouterr().err
    assert err.startswith(f"bluemeld create-org: {problem}") and err.endswith(" (--kit).\n")
    login = {"email": "root@acme.test", "password": "pw-acme-2026"}
    assert TestClient(database).post("/v1/auth/login", json=login).status_code == 401


def test_create_org_with_a_kit_file_that_is_missing_is_refused(database, tmp_path, capsys):
    with pytest.raises(SystemExit):
        cli.main([*CREATE_NEXT, "--kit", str(tmp_path / "missing.json")])

    err = capsys.readouterr().err
    assert err.startswith(f"bluemeld create-org: {tmp_path / 'missing.json'} can't be read:")
    assert err.endswith(" (--kit).\n")


def test_export_kit_is_audited_as_bluemelds_own(database, new_org, db, capsysbinary):
    cli.main(["export-kit", "--org", "next"])

    row = db.scalar(select(AuditLog).where(AuditLog.action == "organization.kit_exported"))
    assert row is not None and (row.org_id, row.actor_kind) == (new_org[0].id, "system")


def test_create_org_refuses_text_a_column_cant_hold_on_its_own_server(tmp_path):
    """The command line checks stored text as the API does: without that, SQLite stored a NUL that
    PostgreSQL refuses. It runs in a process of its own, where no test app has set the check up."""
    kit = kit_file(tmp_path, minimal_kit(question_bank=[{"trigger_kind": "host", "question": "Why\u0000?"}]))
    env = {
        **os.environ,
        "BLUEMELD_DATABASE_URL": f"sqlite:///{(tmp_path / 'cli.db').as_posix()}",
        "BLUEMELD_SEED_DEMO": "false",
    }

    done = subprocess.run(  # nosec B603  # this interpreter, with a fixed command
        [sys.executable, "-m", "bluemeld", *CREATE_NEXT, "--kit", kit],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )

    assert done.returncode == 1
    assert done.stderr == 'bluemeld create-org: The field "question" cannot contain the NUL character (--kit).\n'
