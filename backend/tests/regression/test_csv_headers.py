"""CSV headers written as people write them (SPEC 4.20): with spaces after the commas, as the admin
Users and Workspaces pages used to show them, or in words ("IP Address"). The users and teams imports
read a header name and a cell without the spaces around them, and an asset list reads a header in any
case, with spaces or dashes for underscores. Each test's docstring names what broke."""

from __future__ import annotations

import io
from typing import Any

import pytest

from bluemeld.environment.proposals import parse_asset_csv

from conftest import UserClient
from small_org import PERSON_PASSWORD, SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _upload(admin: UserClient, what: str, text: str) -> Any:
    return admin.ok(
        "post", f"/v1/admin/import/{what}", files={"file": (f"{what}.csv", io.BytesIO(text.encode()), "text/csv")}
    )


def test_a_users_csv_with_spaces_after_the_commas_sets_the_roles_and_the_rest(org):
    """A header copied from the Users page ("email, display_name, ...") named its columns " roles" and so
    on, which the import did not read: it created the people without roles, clearance or groups."""
    text = (
        "email, display_name, password, roles, tlp_clearance, executor_groups\n"
        f" new@other.test , New Person, {PERSON_PASSWORD}, investigator@other-ws, RED, netops\n"
    )

    out = _upload(org.admin, "users", text)

    person = next(u for u in org.admin.ok("get", "/v1/admin/users") if u["email"] == "new@other.test")
    assert (out["created"], out["errors"]) == (1, [])
    assert person["display_name"] == "New Person" and person["roles"] == [
        {"role": "investigator", "workspace_id": org.ws_id}
    ]
    assert (person["tlp_clearance"], person["executor_groups"]) == ("RED", ["netops"])
    assert UserClient(org.app, "new@other.test", PERSON_PASSWORD).ok("get", "/v1/me")["user"]["name"] == "New Person"


def test_a_teams_csv_with_spaces_after_the_commas_takes_its_slug_and_code(org):
    """A header copied from the Workspaces page ("name, slug, code") left the slug and code unread, so
    the team got a slug and code made from its name instead."""
    _upload(org.admin, "workspaces", "name, slug, code\nRed team, red, RED\n")

    team = next(w for w in org.admin.ok("get", "/v1/admin/workspaces") if w["name"] == "Red team")

    assert (team["slug"], team["code"]) == ("red", "RED")


@pytest.mark.parametrize(
    "header",
    [
        "Hostname,IP Address,Device Type,Host System",
        "hostname,ip-address,device-type,host-system",
        " HOSTNAME , IP  Address , Device_Type , Host System ",
    ],
    ids=["words", "dashes", "spaced and upper case"],
)
def test_an_asset_list_header_in_words_names_its_columns(header):
    """An asset list whose header said "IP Address" lost every address: only "ip_address" was read."""
    proposal = parse_asset_csv(f"{header}\nFS-01,10.9.0.5,File server,HV-01\n")

    host = proposal["hosts"][0]

    assert (host["hostname"], host["ip"], host["device_type"], host["runs_on"]) == (
        "FS-01",
        "10.9.0.5",
        "file_server",
        "HV-01",
    )
