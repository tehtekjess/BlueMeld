"""Admin routes: organization settings, users and the CSV import, workspaces, the pipeline, and
the action catalog (SPEC Part 13)."""

from __future__ import annotations

import io
from typing import Any, Final

import pytest

from bluemeld.config import get_settings

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg

CSV_HEAD = "email,display_name,password,roles,tlp_clearance,executor_groups\n"
# What SPEC 3 says a new organization starts with.
SETTINGS_DEFAULTS: Final[dict[str, object]] = {
    "model_policy": "off",
    "pii_redaction": False,
    "coach_mode_locked": True,
    "coach_paused": False,
    "retention_days": None,
    "legal_hold": False,
    "allow_restricted_html_export": False,
    "local_accounts": True,
    "next_steps_strip": True,
    "attack_version": "bundled",
}
# The catalog every organization is seeded with (SPEC 3.9): key, executor group, enabled.
SEEDED_ACTIONS: Final = {
    ("block_ip_firewall", "gold", True),
    ("block_dns", "gold", True),
    ("lockout_user", "gold", True),
    ("isolate_host_edr", "gold", True),
    ("isolate_subnet_router", "netops", True),
}
INTEL_STAGE: Final = {"key": "intel", "kind": "internal", "owner_role": "intel"}
MGMT_STAGE: Final = {"key": "management", "kind": "internal", "owner_role": "management"}


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _roles(admin, user_id: str) -> set[tuple[str, str | None]]:
    u = next(u for u in admin.ok("get", "/v1/admin/users") if u["id"] == user_id)
    return {(r["role"], r["workspace_id"]) for r in u["roles"]}


def _import(admin: UserClient, text: str) -> Any:
    return admin.ok(
        "post", "/v1/admin/import/users", files={"file": ("users.csv", io.BytesIO(text.encode()), "text/csv")}
    )


def test_local_accounts_cannot_be_turned_off_without_sso(app, demo, client_for, monkeypatch):
    """Regression (defect 8): with no OIDC configured, turning local accounts off locked everyone out."""
    monkeypatch.setattr(get_settings(), "oidc_issuer", None)
    monkeypatch.setattr(get_settings(), "oidc_client_id", None)
    admin = client_for("admin")
    org = admin.ok("get", "/v1/admin/organization")
    assert org["oidc_configured"] is False and org["local_accounts"] is True
    r = admin.put("/v1/admin/organization", json={"local_accounts": False, "pii_redaction": True})
    assert r.status_code == 422 and "SSO (OIDC) is not configured" in r.json()["detail"]
    org = admin.ok("get", "/v1/admin/organization")
    assert org["local_accounts"] is True and org["pii_redaction"] is False  # nothing was saved
    # saving everything with local accounts on still works
    assert (
        admin.ok("put", "/v1/admin/organization", json={"local_accounts": True, "pii_redaction": True})["pii_redaction"]
        is True
    )
    assert (
        UserClient(app).http.post("/v1/auth/login", json={"email": "lee@demo.test", "password": "bluemeld"}).status_code
        == 200
    )

    # with SSO configured the admin may require it; password sign-in is then refused like a wrong password
    monkeypatch.setattr(get_settings(), "oidc_issuer", "https://idp.example")
    monkeypatch.setattr(get_settings(), "oidc_client_id", "bluemeld")
    assert admin.ok("get", "/v1/admin/organization")["oidc_configured"] is True
    assert admin.ok("put", "/v1/admin/organization", json={"local_accounts": False})["local_accounts"] is False
    assert (
        UserClient(app).http.post("/v1/auth/login", json={"email": "lee@demo.test", "password": "bluemeld"}).status_code
        == 401
    )
    assert UserClient(app).http.get("/v1/auth/config").json()["oidc"] is True


def test_changing_a_users_email_to_one_in_use_is_refused(demo, client_for):
    """Regression (defect 9): the edit returned a 500."""
    admin = client_for("admin")
    lee = demo["users"]["lee"].id
    r = admin.patch(f"/v1/admin/users/{lee}", json={"email": " BOB@demo.test "})
    assert r.status_code == 409 and r.json()["detail"] == "That email is already in use"
    assert next(u for u in admin.ok("get", "/v1/admin/users") if u["id"] == lee)["email"] == "lee@demo.test"
    # the user's own address, in another case, is not a clash
    assert admin.ok("patch", f"/v1/admin/users/{lee}", json={"email": "Lee@demo.test"})["email"] == "Lee@demo.test"


def test_user_import_blank_roles_keep_roles_and_the_admin_keeps_admin(demo, client_for):
    """Regression (defect 10): a blank roles cell removed every role, and an admin could drop their
    own admin role through the import."""
    admin = client_for("admin")
    lee, me, blue1 = demo["users"]["lee"].id, demo["users"]["admin"].id, demo["ws"]["blue-1"].id
    lee_before, me_before = _roles(admin, lee), _roles(admin, me)
    assert lee_before and ("admin", None) in me_before
    r = _import(
        admin,
        CSV_HEAD
        + "lee@demo.test,,,,RED,\nadmin@demo.test,,,intel,,\nnew@demo.test,New Person,,investigator@blue-1,,\n",
    )
    assert (r["created"], r["updated"]) == (1, 2)
    assert r["errors"] == ["line 3: you cannot remove your own admin role; your roles were left unchanged"]
    assert _roles(admin, lee) == lee_before
    assert (
        next(u for u in admin.ok("get", "/v1/admin/users") if u["id"] == lee)["tlp_clearance"] == "RED"
    )  # the rest of the row applies
    assert _roles(admin, me) == me_before
    new = next(u for u in admin.ok("get", "/v1/admin/users") if u["email"] == "new@demo.test")
    assert new["roles"] == [{"role": "investigator", "workspace_id": blue1}]
    # a non-blank cell still replaces the roles, and the admin may change their own as long as admin stays
    r = _import(admin, "email,roles\nlee@demo.test,intel\nadmin@demo.test,admin;gold\n")
    assert r["errors"] == []
    assert _roles(admin, lee) == {("intel", None)}
    assert _roles(admin, me) == {("admin", None), ("gold", None)}


def test_a_users_csv_updates_by_email_replaces_roles_and_sets_executor_groups(org):
    _import(org.admin, "email,display_name,roles,executor_groups\nNet@Org.test,Net Ops,gold,netops; firewall\n")

    out = _import(org.admin, "email,roles\nnet@org.test,management\n")

    user = next(u for u in org.admin.ok("get", "/v1/admin/users") if u["email"].lower() == "net@org.test")
    assert (out["created"], out["updated"]) == (0, 1)
    assert ([r["role"] for r in user["roles"]], user["executor_groups"]) == (["management"], ["netops", "firewall"])


def test_a_users_csv_reports_an_unknown_workspace_by_line(org):
    out = _import(org.admin, "email,roles\na@org.test,intel\nb@org.test,lead@nowhere\n")

    assert out["errors"] == ["line 3: unknown workspace nowhere"]


def test_workspace_members_count_people_not_roles(demo, client_for):
    """Regression (defect 59): a user with two roles in one workspace counted twice."""
    admin = client_for("admin")
    ws = demo["ws"]["blue-1"].id
    before = next(w for w in admin.ok("get", "/v1/admin/workspaces") if w["id"] == ws)["members"]
    admin.ok(
        "post",
        "/v1/admin/users",
        json={
            "display_name": "Two Hats",
            "email": "two@demo.test",
            "roles": [{"role": "investigator", "workspace_id": ws}, {"role": "lead", "workspace_id": ws}],
        },
    )
    assert next(w for w in admin.ok("get", "/v1/admin/workspaces") if w["id"] == ws)["members"] == before + 1


def test_action_catalog_refuses_two_actions_with_one_key(demo, client_for):
    """Regression (defect 11): blank keys whose labels slug alike merged silently into one action."""
    admin = client_for("admin")
    items = admin.ok("get", "/v1/admin/action-types")
    row = {"key": "", "platform": "", "executor_group": "gold", "target_kind": "", "enabled": True}
    r = admin.put(
        "/v1/admin/action-types",
        json={"items": [*items, {**row, "label": "Block a URL"}, {**row, "label": "Block a URL!"}]},
    )
    assert (
        r.status_code == 422
        and r.json()["detail"] == "Two actions would share the key block_a_url; give one of them its own key"
    )
    assert admin.ok("get", "/v1/admin/action-types") == items
    # a new row whose label slugs to a saved action's key would overwrite that action
    taken = items[0]["key"]
    r = admin.put("/v1/admin/action-types", json={"items": [*items, {**row, "label": taken.replace("_", " ").title()}]})
    assert (
        r.status_code == 422
        and r.json()["detail"] == f"Two actions would share the key {taken}; give one of them its own key"
    )
    assert admin.ok("get", "/v1/admin/action-types") == items
    # distinct keys still save
    saved = admin.ok("put", "/v1/admin/action-types", json={"items": [*items, {**row, "label": "Block a URL"}]})
    assert any(a["key"] == "block_a_url" for a in saved)


def test_management_stage_always_approves_action_requests(demo, client_for):
    """Defect 73: the internal Management stage's flag had no effect. Management always approves, so
    the flag is stored as set for Management and never for the Intel cell; external stages keep theirs."""
    admin = client_for("admin")
    stages = admin.ok("get", "/v1/admin/pipeline")
    assert [s["key"] for s in stages][0] == "intel" and any(s["owner_role"] == "management" for s in stages)
    body = [
        {k: s[k] for k in ("key", "label", "kind", "owner_role", "service_client_id")}
        | {"may_approve_actions": s["owner_role"] != "management"}
        for s in stages
    ]
    saved = admin.ok("put", "/v1/admin/pipeline", json={"stages": body})
    assert next(s for s in saved if s["owner_role"] == "management")["may_approve_actions"] is True
    assert next(s for s in saved if s["key"] == "intel")["may_approve_actions"] is False
    assert client_for("mara").get("/v1/management/action-requests").status_code == 200


# ---- organization settings (SPEC 3, 3.5) ---------------------------------------------------


def test_a_new_organization_has_the_settings_defaults(org):
    out = org.admin.ok("get", "/v1/admin/organization")

    assert {k: out[k] for k in SETTINGS_DEFAULTS} == SETTINGS_DEFAULTS


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"coach_mode": "strict"}, "The coach mode must be one of training, guided, operational"),
        ({"model_policy": "gpu"}, "The model policy must be one of cloud, local, off"),
        ({"settings": {"ioc_mode": "anyone"}}, "The IOC mode setting must be one of fusion_confirms, review_cell"),
        (
            {"settings": {"network_model": "one_big_lan"}},
            "The network model setting must be one of separate_enclaves, shared_network",
        ),
    ],
    ids=["coach_mode", "model_policy", "ioc_mode", "network_model"],
)
def test_a_setting_outside_its_choices_is_refused_and_nothing_changes(org, body, detail):
    before = org.admin.ok("get", "/v1/admin/organization")

    r = org.admin.put("/v1/admin/organization", json={**body, "pii_redaction": True})

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert org.admin.ok("get", "/v1/admin/organization") == before


@pytest.mark.parametrize("shown", [False, True])
def test_the_whats_next_strip_switch_is_saved(org, shown):
    org.admin.ok("put", "/v1/admin/organization", json={"next_steps_strip": not shown})

    out = org.admin.ok("put", "/v1/admin/organization", json={"next_steps_strip": shown})

    saved = org.admin.ok("get", "/v1/admin/organization")
    assert (out["next_steps_strip"], saved["next_steps_strip"]) == (shown, shown)


def test_the_organization_says_how_many_internal_domains_it_keeps(org):
    out = org.admin.ok("get", "/v1/admin/organization")

    assert out["internal_domains_max"] == 50


def test_clear_retention_removes_the_retention(org):
    org.admin.ok("put", "/v1/admin/organization", json={"retention_days": 30})

    out = org.admin.ok("put", "/v1/admin/organization", json={"clear_retention": True})

    assert out["retention_days"] is None


def test_other_settings_keys_are_stored_as_given_and_merge(org):
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"x_custom": {"a": [1, 2]}}})

    out = org.admin.ok("put", "/v1/admin/organization", json={"settings": {"ioc_mode": "review_cell"}})

    assert out["settings"] == {"x_custom": {"a": [1, 2]}, "ioc_mode": "review_cell"}


def test_a_settings_key_cannot_be_removed_through_the_api(org):
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"x_custom": 1}})

    out = org.admin.ok("put", "/v1/admin/organization", json={"settings": {"x_custom": None}})

    assert "x_custom" in out["settings"]


def test_every_settings_change_is_audited_with_its_field_names(org):
    org.admin.ok("put", "/v1/admin/organization", json={"pii_redaction": True, "settings": {"ioc_mode": "review_cell"}})

    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": "admin.organization.updated"})

    assert [e["detail"] for e in entries] == [{"fields": ["pii_redaction", "settings"]}]


def test_an_organization_already_off_local_accounts_saves_other_settings_without_sso(org, monkeypatch):
    monkeypatch.setattr(get_settings(), "oidc_issuer", "https://idp.example")
    monkeypatch.setattr(get_settings(), "oidc_client_id", "bluemeld")
    org.admin.ok("put", "/v1/admin/organization", json={"local_accounts": False})
    monkeypatch.setattr(get_settings(), "oidc_issuer", None)
    monkeypatch.setattr(get_settings(), "oidc_client_id", None)

    out = org.admin.ok("put", "/v1/admin/organization", json={"local_accounts": False, "pii_redaction": True})

    assert (out["local_accounts"], out["pii_redaction"]) == (False, True)


def test_empty_label_values_are_dropped_and_fall_back_to_the_default(org):
    out = org.admin.ok("put", "/v1/admin/organization", json={"labels": {"intel_cell": "", "gold": "Ops"}})

    assert out["labels_override"] == {"gold": "Ops"}
    assert (out["labels"]["intel_cell"], out["labels"]["gold"]) == ("Intel cell", "Ops")


def test_an_admin_may_set_any_label_key(org):
    out = org.admin.ok("put", "/v1/admin/organization", json={"labels": {"x_anything": "Thing"}})

    assert out["labels"]["x_anything"] == "Thing"


# ---- the pipeline (SPEC 3.7) ----------------------------------------------------------------


def test_while_reports_are_in_review_stages_can_be_relabelled_and_added(org):
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/submit")
    judging = {
        "key": "judging",
        "kind": "external",
        "service_client_id": org.api_client(["reports:review"])["client_id"],
    }

    saved = org.admin.ok(
        "put", "/v1/admin/pipeline", json={"stages": [{**INTEL_STAGE, "label": "Desk"}, judging, MGMT_STAGE]}
    )

    assert [s["key"] for s in saved] == ["intel", "judging", "management"]
    assert saved[0]["label"] == "Desk"


def test_a_pipeline_change_is_audited(org):
    org.admin.ok("put", "/v1/admin/pipeline", json={"stages": [INTEL_STAGE, MGMT_STAGE]})

    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": "admin.pipeline.updated"})

    assert [e["detail"] for e in entries] == [{"stages": ["intel", "management"]}]


# ---- the action catalog (SPEC 3.9) ----------------------------------------------------------


def test_a_new_organization_has_the_five_seeded_actions(org):
    items = org.admin.ok("get", "/v1/admin/action-types")

    assert {(a["key"], a["executor_group"], a["enabled"]) for a in items} == SEEDED_ACTIONS


def test_an_action_left_out_of_a_save_is_disabled_not_deleted(org):
    items = org.admin.ok("get", "/v1/admin/action-types")

    saved = org.admin.ok("put", "/v1/admin/action-types", json={"items": items[1:]})

    assert len(saved) == len(items)
    assert next(a for a in saved if a["key"] == items[0]["key"])["enabled"] is False


def test_an_action_saved_without_an_executor_group_goes_to_gold(org):
    items = org.admin.ok("get", "/v1/admin/action-types")

    saved = org.admin.ok("put", "/v1/admin/action-types", json={"items": [*items, {"label": "Reset a password"}]})

    row = next(a for a in saved if a["key"] == "reset_a_password")
    assert (row["executor_group"], row["enabled"]) == ("gold", True)


def test_actions_are_upserted_by_key(org):
    items = org.admin.ok("get", "/v1/admin/action-types")

    saved = org.admin.ok(
        "put", "/v1/admin/action-types", json={"items": [{**items[0], "label": "Renamed"}, *items[1:]]}
    )

    assert len(saved) == len(items)
    assert next(a for a in saved if a["key"] == items[0]["key"])["label"] == "Renamed"


def test_a_catalog_change_is_audited(org):
    items = org.admin.ok("get", "/v1/admin/action-types")

    org.admin.ok("put", "/v1/admin/action-types", json={"items": items})

    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": "admin.action_types.updated"})
    assert [e["detail"] for e in entries] == [{"count": len(items), "rerouted": 0}]
