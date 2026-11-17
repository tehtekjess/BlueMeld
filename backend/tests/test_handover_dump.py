"""The restorable database a handover may come with (docs/user-guide.md, section 4): `bluemeld scrub-sql`
gives the statements that remove every credential from a copy of the database, from the list the
export leaves out (`incident/credentials.py`), and turn local accounts on; `bluemeld reset-password` lets
someone sign in to the restored copy, and refuses when a password couldn't sign them in. The scrub runs
here on this test's own database, which is a copy; the incident drill runs `scripts/handover_dump.sh` on
PostgreSQL."""

from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update

from bluemeld import cli
from bluemeld.config import get_settings
from bluemeld.core.models import ApiClient, AuditLog, AuthSession, OidcState, Organization, User
from bluemeld.incident.credentials import scrub_statements
from bluemeld.integrations.models import Job, Webhook, WebhookDelivery

from conftest import UserClient

NEW_PASSWORD = "restored-copy-2026"
ADMIN = "admin@demo.test"


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _count(db, model, *where) -> int:
    return int(db.scalar(select(func.count()).select_from(model).where(*where)) or 0)


def _with_credentials(db, client_for) -> None:
    """A session (the admin signs in), a service account, a webhook with a failed delivery, an OIDC
    sign-in in progress and a queued job."""
    admin = client_for("admin")
    admin.ok("post", "/v1/admin/api-clients", json={"name": "SIEM", "scopes": ["feed:read"]})
    hook = admin.ok("post", "/v1/admin/webhooks", json={"name": "Slack", "url": "https://hooks.example/secret-path"})
    db.add(WebhookDelivery(webhook_id=hook["id"], outbox_id=1, last_error="HTTP 404 from hooks.example/secret-path"))
    db.add(OidcState(state="state-1", nonce="nonce-1", code_verifier="verifier-1"))
    db.add(Job(kind="webhook_test", payload={"webhook_id": hook["id"]}))
    db.commit()


def _scrub(db) -> None:
    for statement in scrub_statements():
        db.execute(statement)
    db.commit()


def _sso_only_with_the_admin_deactivated(db) -> None:
    """The firm ran the incident on single sign-on, and deactivated its people at close-out."""
    db.execute(update(Organization).values(local_accounts=False))
    db.execute(update(User).where(User.email == ADMIN).values(active=False))
    db.commit()


def test_the_scrub_leaves_no_credential(demo, db, client_for):
    _with_credentials(db, client_for)

    _scrub(db)

    assert _count(db, User, User.password_hash.is_not(None)) == 0
    assert _count(db, AuthSession) == _count(db, OidcState) == _count(db, Job) == 0
    assert set(db.execute(select(ApiClient.secret_hash, ApiClient.active)).all()) == {("", False)}
    assert set(db.execute(select(Webhook.url, Webhook.secret, Webhook.active)).all()) == {("", "", False)}
    assert _count(db, WebhookDelivery, WebhookDelivery.last_error.is_not(None)) == 0
    assert _count(db, User) > 0  # the people stay; they set new passwords


def test_the_scrub_turns_local_accounts_on(demo, db):
    _sso_only_with_the_admin_deactivated(db)

    _scrub(db)

    assert set(db.scalars(select(Organization.local_accounts)).all()) == {True}


def test_scrub_sql_prints_the_statements_for_psql(database, capsysbinary):
    status = cli.main(["scrub-sql"])

    sql = capsysbinary.readouterr().out.decode()
    assert status == 0
    lines = sql.splitlines()
    assert lines[1:3] == ["BEGIN;", "DELETE FROM auth_sessions;"] and lines[-1] == "COMMIT;"
    assert "UPDATE users SET password_hash=NULL;" in lines
    assert "UPDATE webhooks SET url='', secret='', active=false;" in lines
    assert "UPDATE organizations SET local_accounts=true;" in lines


# ---- reset-password ---------------------------------------------------------------------------


def _reset(monkeypatch, *flags: str, email: str = ADMIN, password: str = NEW_PASSWORD) -> int:
    monkeypatch.setattr("sys.stdin", io.StringIO(f"{password}\n"))
    return cli.main(["reset-password", "--org", "demo", "--email", email, *flags])


def _signs_in(app, email: str, password: str) -> bool:
    return TestClient(app).post("/v1/auth/login", json={"email": email, "password": password}).status_code == 200


def test_reset_password_lets_someone_into_a_scrubbed_copy(demo, db, database, monkeypatch, capsys):
    _scrub(db)

    status = _reset(monkeypatch, email=" Admin@Demo.test ")

    assert status == 0
    assert UserClient(database, ADMIN, NEW_PASSWORD).ok("get", "/v1/me")["user"]["email"] == ADMIN
    assert (
        capsys.readouterr().err == "In demo, set a new password for admin@demo.test; they are signed out everywhere.\n"
    )
    entry = db.scalar(select(AuditLog).where(AuditLog.action == "admin.user.updated"))
    assert entry is not None and (entry.actor_kind, entry.detail["fields"]) == ("system", ["password"])


def test_reset_password_reactivates_someone_in_a_scrubbed_sso_copy_when_asked(demo, db, database, monkeypatch, capsys):
    """Regression: on a copy of an SSO-only incident whose people were deactivated, the command said it
    had set the password, and signing in was still refused."""
    _sso_only_with_the_admin_deactivated(db)
    _scrub(db)

    status = _reset(monkeypatch, "--activate")

    assert status == 0
    assert _signs_in(database, ADMIN, NEW_PASSWORD)
    assert "reactivated them and set a new password for admin@demo.test" in capsys.readouterr().err
    entry = db.scalar(select(AuditLog).where(AuditLog.action == "admin.user.updated"))
    assert entry is not None and entry.detail["fields"] == ["active", "password"]


def test_reset_password_signs_the_person_out_everywhere(demo, database, monkeypatch, client_for):
    lee = client_for("lee")

    _reset(monkeypatch, email="lee@demo.test")

    assert lee.get("/v1/me").status_code == 401
    assert not _signs_in(database, "lee@demo.test", "bluemeld")


@pytest.mark.parametrize(
    ("given", "message"),
    [
        (("nobody@demo.test", NEW_PASSWORD), "there is no one with the email nobody@demo.test in demo."),
        ((ADMIN, "short"), "A password needs at least 12 characters (--password)."),
    ],
    ids=["unknown-email", "password-the-policy-refuses"],
)
def test_reset_password_refuses_what_it_cant_use(demo, database, monkeypatch, capsys, given, message):
    email, password = given
    with pytest.raises(SystemExit) as stopped:
        _reset(monkeypatch, email=email, password=password)

    assert stopped.value.code == 1
    assert capsys.readouterr().err == f"bluemeld reset-password: {message}\n"
    assert _signs_in(database, ADMIN, "bluemeld")


def test_reset_password_refuses_an_organization_without_local_accounts(demo, db, database, monkeypatch, capsys):
    db.execute(update(Organization).values(local_accounts=False))
    db.commit()

    with pytest.raises(SystemExit) as stopped:
        _reset(monkeypatch)

    assert stopped.value.code == 1
    assert capsys.readouterr().err.startswith(
        "bluemeld reset-password: local accounts are off in demo, so a password would sign nobody in;"
    )


def test_reset_password_refuses_someone_deactivated_without_activate(demo, db, database, monkeypatch, capsys):
    db.execute(update(User).where(User.email == ADMIN).values(active=False))
    db.commit()

    with pytest.raises(SystemExit) as stopped:
        _reset(monkeypatch)

    assert stopped.value.code == 1
    assert capsys.readouterr().err == (
        "bluemeld reset-password: admin@demo.test is deactivated in demo; add --activate to reactivate them.\n"
    )
    db.expire_all()
    assert db.scalar(select(User.active).where(User.email == ADMIN)) is False
