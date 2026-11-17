"""Signing someone out everywhere (SPEC 1.1): deactivating a person or a service account, or an admin
setting a person's password, deletes their sessions, so activating them again revives none."""

from __future__ import annotations

import io
from typing import Any, Final

import pytest
from sqlalchemy import func, select

from bluemeld.core.models import AuthSession

from conftest import UserClient
from small_org import PASSWORD, SmallOrg

NEW_PASSWORD: Final = "a-new-password-for-the-lead"
LEAD: Final = "inv@other.test"
ADMIN: Final = "root@other.test"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _id(c: UserClient) -> str:
    return str(c.me["user"]["id"])


def _sessions(db, user_id: str) -> int:
    return int(db.scalar(select(func.count()).select_from(AuthSession).where(AuthSession.user_id == user_id)))


def _import(admin: UserClient, text: str) -> Any:
    return admin.ok(
        "post", "/v1/admin/import/users", files={"file": ("users.csv", io.BytesIO(text.encode()), "text/csv")}
    )


def test_deactivating_someone_deletes_their_sessions_so_activating_them_revives_none(db, org):
    lead, other_tab = org.lead, UserClient(org.app, LEAD, PASSWORD)

    org.admin.ok("patch", f"/v1/admin/users/{_id(lead)}", json={"active": False})
    org.admin.ok("patch", f"/v1/admin/users/{_id(lead)}", json={"active": True})

    assert _sessions(db, _id(lead)) == 0
    assert lead.get("/v1/me").status_code == 401
    assert other_tab.get("/v1/me").status_code == 401
    assert UserClient(org.app, LEAD, PASSWORD).get("/v1/me").status_code == 200


def test_an_admin_setting_a_password_signs_the_person_out_everywhere(org):
    lead, other_tab = org.lead, UserClient(org.app, LEAD, PASSWORD)

    org.admin.ok("patch", f"/v1/admin/users/{_id(lead)}", json={"password": NEW_PASSWORD})

    assert lead.get("/v1/me").status_code == 401
    assert other_tab.get("/v1/me").status_code == 401
    assert UserClient(org.app, LEAD, NEW_PASSWORD).get("/v1/me").status_code == 200


def test_an_admin_setting_their_own_password_stays_signed_in_here_and_nowhere_else(org):
    admin, elsewhere = org.admin, UserClient(org.app, ADMIN, PASSWORD)

    admin.ok("patch", f"/v1/admin/users/{_id(admin)}", json={"password": NEW_PASSWORD})

    assert admin.get("/v1/me").status_code == 200
    assert elsewhere.get("/v1/me").status_code == 401


@pytest.mark.parametrize(
    "change",
    [{"tlp_clearance": "GREEN"}, {"display_name": "Renamed"}, {"active": True}, {"executor_groups": ["netops"]}],
    ids=["clearance", "name", "already active", "executor groups"],
)
def test_other_changes_leave_the_person_signed_in(org, change):
    lead = org.lead

    org.admin.ok("patch", f"/v1/admin/users/{_id(lead)}", json=change)

    assert lead.get("/v1/me").status_code == 200


def test_a_refused_change_signs_no_one_out(org):
    lead = org.lead

    r = org.admin.patch(f"/v1/admin/users/{_id(lead)}", json={"active": False, "roles": [{"role": "wizard"}]})

    assert r.status_code == 422
    assert lead.get("/v1/me").status_code == 200


@pytest.mark.parametrize(
    ("row", "signed_in"),
    [(f"{LEAD},{NEW_PASSWORD}", False), (f"{LEAD},", True)],
    ids=["a new password signs them out", "a blank password leaves them signed in"],
)
def test_a_users_csv_signs_out_someone_it_gives_a_password(org, row, signed_in):
    lead = org.lead

    done = _import(org.admin, f"email,password\n{row}\n")

    assert done["updated"] == 1
    assert (lead.get("/v1/me").status_code == 200) is signed_in


def test_a_users_csv_that_sets_the_admins_own_password_keeps_their_session(org):
    _import(org.admin, f"email,password\n{ADMIN},{NEW_PASSWORD}\n")

    assert org.admin.get("/v1/me").status_code == 200


def test_a_deactivated_clients_tokens_stay_revoked_when_it_is_activated_again(org):
    client = org.api_client(["feed:read"])
    headers = org.bearer(client)
    path = f"/v1/admin/api-clients/{client['client_id']}"

    org.admin.ok("patch", path, json={"active": False})
    org.admin.ok("patch", path, json={"active": True})

    assert org.anon.get("/v1/events", headers=headers).status_code == 401
    assert org.anon.get("/v1/events", headers=org.bearer(client)).status_code == 200


def test_renaming_a_client_keeps_its_tokens(org):
    client = org.api_client(["feed:read"])
    headers = org.bearer(client)

    org.admin.ok("patch", f"/v1/admin/api-clients/{client['client_id']}", json={"name": "Renamed"})

    assert org.anon.get("/v1/events", headers=headers).status_code == 200
