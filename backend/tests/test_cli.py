"""The `bluemeld` command line, run in-process against this test's database: create-org (and
--exercise), seed-demo, import-attack, archive and unarchive, serve, and refused arguments."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Final

import pytest
import uvicorn
from fastapi.testclient import TestClient

from bluemeld import cli
from bluemeld.app import create_app
from bluemeld.config import get_settings
from bluemeld.core.request_errors import InputError
from bluemeld.seed.attack_bundled import TECHNIQUES
from bluemeld.seed.defaults import EXERCISE_LABELS
from bluemeld.server import KEEP_ALIVE_SECONDS

from conftest import UserClient

CREATE_ACME = [
    "create-org",
    "--name",
    "Acme SOC",
    "--slug",
    "acme",
    "--admin-email",
    "root@acme.test",
    "--admin-password",
    "pw-acme-2026",
]
# How long Caddy keeps a connection to the app for another request, by default; nginx, half as long.
CADDY_KEEPS_SECONDS: Final = 120
BUNDLE = {
    "type": "bundle",
    "objects": [
        {"type": "x-mitre-collection", "x_mitre_version": "16.0"},
        {
            "type": "attack-pattern",
            "name": "Phishing",
            "kill_chain_phases": [{"kill_chain_name": "mitre-attack", "phase_name": "initial-access"}],
            "external_references": [{"source_name": "mitre-attack", "external_id": "T1566"}],
        },
    ],
}


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _org(app: Any, email: str, password: str) -> Any:
    return UserClient(app, email, password).ok("get", "/v1/admin/organization")


# ---- create-org -----------------------------------------------------------------------------


def test_create_org_makes_an_organization_with_its_admin(database, capsys):
    status = cli.main(CREATE_ACME)

    org = _org(database, "root@acme.test", "pw-acme-2026")
    assert status == 0
    assert capsys.readouterr().out == f"Created organization acme ({org['id']}) with admin root@acme.test\n"
    assert (org["name"], org["slug"], org["coach_mode"], org["model_policy"]) == (
        "Acme SOC",
        "acme",
        "operational",
        "off",
    )
    assert org["labels_override"] == {}


def test_exercise_org_gets_exercise_labels_and_the_training_coach(database):
    cli.main([*CREATE_ACME, "--exercise"])

    org = _org(database, "root@acme.test", "pw-acme-2026")
    assert (org["coach_mode"], org["model_policy"]) == ("training", "off")
    assert org["labels_override"] == EXERCISE_LABELS


def test_new_organization_gets_the_default_libraries(database):
    cli.main(CREATE_ACME)

    intel_libraries = UserClient(database, "root@acme.test", "pw-acme-2026").ok("get", "/v1/intel/question-bank")
    assert intel_libraries


@pytest.mark.regression
def test_create_org_with_a_slug_in_use_exits_with_a_message(database, capsys):
    """Regression for KD-8: create-org with a slug already in use crashed with an IntegrityError
    traceback instead of exiting with a message."""
    cli.main(CREATE_ACME)
    capsys.readouterr()

    with pytest.raises(SystemExit) as stopped:
        cli.main([*CREATE_ACME[:5], "--admin-email", "other@acme.test", "--admin-password", "pw-other-2026"])

    assert stopped.value.code == 1
    assert capsys.readouterr().err == (
        "bluemeld create-org: an organization with the slug acme already exists; pick another slug.\n"
    )
    other_admin = {"email": "other@acme.test", "password": "pw-other-2026"}
    assert TestClient(database).post("/v1/auth/login", json=other_admin).status_code == 401


@pytest.mark.parametrize(
    ("password", "problem"),
    [
        ("pw-acme", "A password needs at least 12 characters"),
        ("Qwerty123456", "That password is on a list of common passwords; choose another"),
    ],
    ids=["short", "common"],
)
def test_create_org_refuses_an_admin_password_the_policy_refuses(database, capsys, password, problem):
    with pytest.raises(SystemExit) as stopped:
        cli.main([*CREATE_ACME[:-1], password])

    assert stopped.value.code == 1
    assert capsys.readouterr().err == f"bluemeld create-org: {problem} (--admin-password).\n"
    admin = {"email": "root@acme.test", "password": password}
    assert TestClient(database).post("/v1/auth/login", json=admin).status_code == 401  # no organization was made


# ---- seed-demo ------------------------------------------------------------------------------


def test_seed_demo_creates_the_demo_organization(database, capsys):
    status = cli.main(["seed-demo"])

    assert status == 0
    assert capsys.readouterr().out == "Demo organization created (sign in as lee@demo.test / bluemeld)\n"
    assert UserClient(database, "lee@demo.test").me["user"]["email"] == "lee@demo.test"


def test_seed_demo_again_leaves_the_demo_alone(database, capsys):
    cli.main(["seed-demo"])
    capsys.readouterr()

    status = cli.main(["seed-demo"])

    assert (status, capsys.readouterr().out) == (0, "Demo organization already exists\n")


def test_demo_mode_seeds_the_demo_at_startup(app, tmp_env, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", True)

    restarted = create_app(database_url=tmp_env["db_url"], run_worker=False)

    assert UserClient(restarted, "lee@demo.test").me["user"]["email"] == "lee@demo.test"


# ---- import-attack --------------------------------------------------------------------------


def test_import_attack_replaces_the_catalog_from_a_file(database, tmp_path, capsys):
    path = tmp_path / "enterprise-attack.json"
    path.write_text(json.dumps(BUNDLE), encoding="utf-8")
    cli.main(CREATE_ACME)
    capsys.readouterr()

    status = cli.main(["import-attack", str(path)])

    assert (status, capsys.readouterr().out) == (0, "Imported 1 techniques (ATT&CK 16.0)\n")
    techniques = UserClient(database, "root@acme.test", "pw-acme-2026").ok("get", "/v1/techniques")
    assert [t["attack_id"] for t in techniques] == ["T1566"]


def test_import_attack_is_audited_in_every_organization_as_the_servers_own_action(database, tmp_path):
    path = tmp_path / "enterprise-attack.json"
    path.write_text(json.dumps(BUNDLE), encoding="utf-8")
    cli.main(CREATE_ACME)

    cli.main(["import-attack", str(path)])

    admin = UserClient(database, "root@acme.test", "pw-acme-2026")
    [entry] = admin.ok("get", "/v1/admin/audit", params={"action": "admin.attack."})
    assert (entry["actor_kind"], entry["detail"]) == ("system", {"techniques": 1, "version": "16.0"})


def test_import_attack_of_a_bundle_without_techniques_changes_nothing(database, tmp_path):
    path = tmp_path / "empty.json"
    path.write_text('{"type": "bundle", "objects": []}', encoding="utf-8")
    cli.main(CREATE_ACME)

    with pytest.raises(InputError, match="The file has no ATT&CK techniques"):
        cli.main(["import-attack", str(path)])

    techniques = UserClient(database, "root@acme.test", "pw-acme-2026").ok("get", "/v1/techniques")
    assert len(techniques) == len(TECHNIQUES)


# ---- archive and unarchive ------------------------------------------------------------------


def _refusal(capsys: pytest.CaptureFixture[str], args: list[str]) -> tuple[object, str]:
    """Run a command that should be refused: its exit status and what it wrote to stderr."""
    capsys.readouterr()
    with pytest.raises(SystemExit) as stopped:
        cli.main(args)
    return stopped.value.code, capsys.readouterr().err


def test_archive_makes_the_incident_read_only_as_the_servers_own_action(database, capsys):
    cli.main(CREATE_ACME)
    capsys.readouterr()

    status = cli.main(["archive", "--org", "acme"])

    assert (status, capsys.readouterr().err) == (0, "Archived acme: the incident is read-only until it is unarchived\n")
    org = _org(database, "root@acme.test", "pw-acme-2026")
    assert org["archived_at"] and org["archived_by_name"] is None
    admin = UserClient(database, "root@acme.test", "pw-acme-2026")
    [entry] = admin.ok("get", "/v1/admin/audit", params={"action": "organization.archived"})
    assert entry["actor_kind"] == "system"


def test_unarchive_makes_the_incident_live_again(database, capsys):
    cli.main(CREATE_ACME)
    cli.main(["archive", "--org", "acme"])
    capsys.readouterr()

    status = cli.main(["unarchive", "--org", "acme"])

    assert (status, capsys.readouterr().err) == (0, "Unarchived acme: the incident is live again\n")
    assert _org(database, "root@acme.test", "pw-acme-2026")["archived_at"] is None


def test_archive_refuses_an_unknown_organization(database, capsys):
    refused = _refusal(capsys, ["archive", "--org", "nope"])

    assert refused == (1, "bluemeld archive: there is no organization with the slug nope.\n")


def test_archive_refuses_an_archived_incident(database, capsys):
    cli.main(CREATE_ACME)
    cli.main(["archive", "--org", "acme"])

    refused = _refusal(capsys, ["archive", "--org", "acme"])

    assert refused == (1, "bluemeld archive: the incident is already archived.\n")


def test_unarchive_refuses_a_live_incident(database, capsys):
    cli.main(CREATE_ACME)

    refused = _refusal(capsys, ["unarchive", "--org", "acme"])

    assert refused == (1, "bluemeld unarchive: the incident is not archived.\n")


# ---- serve and refused arguments ------------------------------------------------------------


@pytest.mark.parametrize(
    ("args", "options"),
    [
        ([], {"host": "127.0.0.1", "port": 8000, "reload": False}),
        (["--host", "0.0.0.0", "--port", "9000", "--reload"], {"host": "0.0.0.0", "port": 9000, "reload": True}),
    ],
    ids=["defaults", "options"],
)
def test_serve_runs_the_api_under_uvicorn(monkeypatch, args, options):
    served: list[tuple[Any, ...]] = []
    monkeypatch.setattr(uvicorn, "run", lambda target, **kw: served.append((target, kw)))

    status = cli.main(["serve", *args])

    assert status == 0
    assert served == [("bluemeld.main:app", {**options, "timeout_keep_alive": KEEP_ALIVE_SECONDS})]


@pytest.mark.regression
def test_the_image_keeps_idle_connections_longer_than_a_reverse_proxy_uses_them():
    """Regression: uvicorn closed them after 5 s, and a request a proxy sent on one just then was lost."""
    dockerfile = (Path(__file__).resolve().parents[2] / "Dockerfile").read_text(encoding="utf-8")
    command = json.loads(dockerfile.rsplit("\nCMD ", 1)[1])

    kept = int(command[command.index("--timeout-keep-alive") + 1])

    assert kept == KEEP_ALIVE_SECONDS
    assert kept > CADDY_KEEPS_SECONDS


@pytest.mark.parametrize(
    ("args", "error"),
    [
        ([], "the following arguments are required: cmd"),
        (["frobnicate"], "invalid choice: 'frobnicate'"),
        (["create-org", "--name", "Acme"], "the following arguments are required: --slug"),
        (["import-attack"], "the following arguments are required: path"),
        (["serve", "--port", "eighty"], "argument --port: invalid int value: 'eighty'"),
    ],
    ids=["no-command", "unknown-command", "missing-option", "missing-path", "bad-port"],
)
@pytest.mark.unit
def test_bad_arguments_exit_with_usage(capsys, args, error):
    with pytest.raises(SystemExit) as stopped:
        cli.main(args)

    assert stopped.value.code == 2
    err = capsys.readouterr().err
    assert err.startswith("usage: bluemeld") and error in err
