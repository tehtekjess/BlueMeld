"""A person's own preferences (SPEC 1.1): `PATCH /v1/me` saves whether they show the board's advanced
tools, `/v1/me` returns it, and it follows them to every browser. A new member starts without the
advanced tools; a service account has no preferences."""

from __future__ import annotations

import pytest

from conftest import UserClient
from small_org import PERSON_PASSWORD, SmallOrg
from upgrade import demo_from


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _shows(c: UserClient) -> object:
    return c.ok("get", "/v1/me")["user"]["show_advanced_tools"]


def test_a_new_member_starts_without_the_advanced_tools(org):
    hunter = org.person("new@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])

    me = hunter.ok("get", "/v1/me")

    assert me["user"]["show_advanced_tools"] is False


@pytest.mark.parametrize("shown", [True, False])
def test_the_choice_is_saved_and_follows_the_person_to_another_browser(app, org, shown):
    hunter = org.person("new@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    hunter.ok("patch", "/v1/me", json={"show_advanced_tools": not shown})

    out = hunter.ok("patch", "/v1/me", json={"show_advanced_tools": shown})

    assert out["user"]["show_advanced_tools"] is shown
    assert _shows(UserClient(app, "new@other.test", PERSON_PASSWORD)) is shown


def test_saving_changes_only_the_callers_own_choice(org):
    hunter = org.person("new@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])

    hunter.ok("patch", "/v1/me", json={"show_advanced_tools": True})

    assert (_shows(hunter), _shows(org.lead)) == (True, False)


def test_a_body_without_the_choice_leaves_it_as_it_is(org):
    org.lead.ok("patch", "/v1/me", json={"show_advanced_tools": True})

    out = org.lead.ok("patch", "/v1/me", json={})

    assert out["user"]["show_advanced_tools"] is True


@pytest.mark.parametrize("value", ["yes", "true", 1, 0, [], {}], ids=["word", "text", "one", "zero", "list", "object"])
def test_a_choice_that_is_not_true_or_false_is_refused(org, value):
    r = org.lead.patch("/v1/me", json={"show_advanced_tools": value})

    assert r.status_code == 422
    assert _shows(org.lead) is False


def test_a_service_account_has_no_preferences_to_save(org):
    headers = org.bearer(org.api_client(["reports:read"], workspace_ids=[org.ws_id]))

    r = org.anon.patch("/v1/me", headers=headers, json={"show_advanced_tools": True})

    assert (r.status_code, r.json()["detail"]) == (403, "This endpoint is for people, not service accounts")
    assert org.anon.get("/v1/me", headers=headers).json()["user"]["show_advanced_tools"] is False


@pytest.mark.skipif(demo_from() is not None, reason="an older release seeds the demo before the preference existed")
def test_every_demo_account_but_alice_shows_the_advanced_tools(demo, client_for):
    shown = {who: _shows(client_for(who)) for who in ("alice", "lee", "ivy", "mara", "gus", "admin")}

    assert shown == {"alice": False, "lee": True, "ivy": True, "mara": True, "gus": True, "admin": True}
