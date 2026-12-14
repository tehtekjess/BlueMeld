"""The first-run setup makes the organization `bluemeld create-org` makes (SPEC 7, "First-run
setup"): for real incidents as a bare `create-org`, for an exercise as `create-org --exercise`. The
settings, the review pipeline (the Intel cell, then Management, either way), the starter content and
the admin's access are the same. What differs is said: the admin's name (the command line takes none
and names them "Administrator"), the audit log's first entries, and the session the setup signs in."""

from __future__ import annotations

from typing import Any, Final

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import cli
from bluemeld.config import get_settings
from bluemeld.core.models import Membership, Organization, User
from bluemeld.incident.org_rows import count_rows, org_tables
from bluemeld.reports.models import PipelineStage

from setup_kit import browser, live_code, setup_body

CREATE: Final = "create-org --name Acme --slug acme --admin-email root@acme.test --admin-password pw-acme-2026".split()
# What is the organization's own by nature, and so differs between any two.
OWN: Final = frozenset({"id", "name", "slug", "created_at"})
# The tables whose rows tell how each was made: its audit log, and the session the setup signs in.
HOW_MADE: Final = frozenset({"audit_log", "auth_sessions"})
ADMIN_FIELDS: Final = ("tlp_clearance", "active", "executor_groups", "show_advanced_tools", "idp_subject")


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _made(db: Session, slug: str) -> dict[str, Any]:
    """What an organization is like, apart from what is its own by nature."""
    db.expire_all()
    org = db.scalar(select(Organization).where(Organization.slug == slug))
    assert org is not None
    admin = db.scalar(select(User).where(User.org_id == org.id))
    assert admin is not None
    stages = db.scalars(select(PipelineStage).where(PipelineStage.org_id == org.id).order_by(PipelineStage.position))
    return {
        "settings": {c.name: getattr(org, c.name) for c in Organization.__table__.columns if c.name not in OWN},
        "pipeline": [(s.key, s.kind, s.owner_role, s.label, s.may_approve_actions) for s in stages],
        "rows": {t.name: count_rows(db, t, org.id) for t in org_tables() if t.name not in HOW_MADE},
        "admin": {f: getattr(admin, f) for f in ADMIN_FIELDS},
        "admin_roles": sorted(
            (m.role, m.workspace_id) for m in db.scalars(select(Membership)) if m.user_id == admin.id
        ),
    }


@pytest.mark.parametrize(("purpose", "flags"), [("incidents", []), ("exercise", ["--exercise"])])
def test_the_setup_makes_the_organization_create_org_makes(database, db, purpose, flags):
    r = browser(database).post("/v1/setup", json=setup_body(live_code(db), organization={"purpose": purpose}))
    assert r.status_code == 200, r.text

    cli.main([*CREATE, *flags])

    set_up, created = _made(db, "halcyon-health"), _made(db, "acme")
    assert set_up == created
    assert [stage[0] for stage in set_up["pipeline"]] == ["intel", "management"]
    assert set_up["admin"]["tlp_clearance"] == "RED" and set_up["admin_roles"] == [("admin", None)]


def test_only_the_admins_name_differs(database, db):
    browser(database).post("/v1/setup", json=setup_body(live_code(db)))
    cli.main(CREATE)

    names = dict(db.execute(select(User.email, User.display_name)).tuples().all())

    assert names == {"dana@halcyon.example": "Dana Whitfield", "root@acme.test": "Administrator"}
