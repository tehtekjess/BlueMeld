"""The firm kit (SPEC 3.13): an organization's setup exported as one JSON file and imported into a new
incident's organization, which has no boards yet. The import replaces the setup and lists what it left
out with the reason; it refuses an organization with boards, a newer kit and a malformed one, and saves
nothing when it refuses; a restart gives back none of the starter content the kit replaced. How each
part lands is in `test_firm_kit_parts.py`, the command line in `test_firm_kit_cli.py`."""

from __future__ import annotations

import io

import pytest
from kit_testkit import UNKNOWN_TECHNIQUE, export_kit, import_kit, minimal_kit, new_org, without_source
from sqlalchemy import select

from bluemeld.app import bootstrap
from bluemeld.core.models import AuditLog
from bluemeld.observables import taxonomy as tx


@pytest.fixture(name="new_org")
def new_org_fixture(app, db):
    return new_org(app, db)


# ---- export ---------------------------------------------------------------------------------


def test_the_export_holds_the_setup_and_no_incident_data(demo, client_for):
    # made here: the demo an older release seeds (the upgrade lane) has no requirements
    client_for("mara").ok("post", "/v1/requirements", json={"text": "Is data leaving?", "why": "Notification"})

    kit = export_kit(client_for("admin"))

    assert kit["kit_version"] == 1
    assert kit["source"]["organization"] == demo["org"].name
    assert [s["key"] for s in kit["pipeline"]][0] == "intel"
    assert kit["action_catalog"] and kit["question_bank"] and kit["data_sources"] and kit["canned_questions"]
    assert any(t["attack_id"] is None for t in kit["ttp_templates"])
    assert kit["threat_actors"] and all(a["name"] != "Unknown actor" for a in kit["threat_actors"])
    assert kit["requirements"] and all(set(r) == {"text", "why"} for r in kit["requirements"])
    assert "internal_domains" not in kit["settings"]["settings"]
    assert {"legal_hold", "local_accounts"}.isdisjoint(kit["settings"])
    assert not {"workspaces", "users", "webhooks", "api_clients"} & set(kit)


def test_the_export_is_a_named_download_and_audited(demo, db, client_for):
    r = client_for("admin").get("/v1/admin/kit")

    assert r.headers["content-type"].startswith("application/json")
    assert 'filename="bluemeld-kit-demo-' in r.headers["content-disposition"]
    assert db.scalar(select(AuditLog).where(AuditLog.action == "organization.kit_exported")) is not None


def test_two_exports_of_one_setup_differ_only_in_their_source(demo, client_for):
    admin = client_for("admin")

    assert without_source(export_kit(admin)) == without_source(export_kit(admin))


def test_a_disabled_action_is_not_part_of_the_kit(demo, client_for):
    admin = client_for("admin")
    items = admin.ok("get", "/v1/admin/action-types")
    off = items[0]["key"]
    admin.ok("put", "/v1/admin/action-types", json={"items": [{**a, "enabled": a["key"] != off} for a in items]})

    assert off not in {a["key"] for a in export_kit(admin)["action_catalog"]}


# ---- import ---------------------------------------------------------------------------------


def test_a_kit_round_trips_through_a_new_organization(demo, client_for, new_org):
    kit = export_kit(client_for("admin"))
    _, admin = new_org

    r = import_kit(admin, kit)

    assert r.status_code == 200, r.text
    assert without_source(export_kit(admin)) == without_source(kit)


def test_the_import_reports_what_it_saved_and_is_audited(demo, db, client_for, new_org):
    kit = export_kit(client_for("admin"))
    org, admin = new_org

    result = import_kit(admin, kit).json()

    assert result["saved"]["ttp_templates"] == len(kit["ttp_templates"])
    assert result["saved"]["threat_actors"] == len(kit["threat_actors"])
    assert "coach_mode" in result["settings"] and result["skipped"] == []
    row = db.scalar(select(AuditLog).where(AuditLog.action == "organization.kit_imported"))
    assert row is not None and row.org_id == org.id and row.detail["saved"] == result["saved"]


def test_a_restart_gives_back_no_starter_content_the_kit_left_out(new_org):
    _, admin = new_org
    base = next(t for t in export_kit(admin)["ttp_templates"] if t["attack_id"] is None)
    kit = minimal_kit(ttp_templates=[base], question_bank=[], data_sources=[], canned_questions=[])
    assert import_kit(admin, kit).status_code == 200

    bootstrap()

    after = export_kit(admin)
    assert after["ttp_templates"] == [base]
    assert (after["question_bank"], after["data_sources"], after["canned_questions"]) == ([], [], [])


def test_unknown_techniques_and_external_stages_are_left_out_with_reasons(new_org):
    _, admin = new_org
    kit = minimal_kit(
        pipeline=[
            {"key": "intel", "label": "Intel", "kind": "internal", "owner_role": "intel"},
            {"key": "legal", "label": "Legal", "kind": "external"},
            {"key": "management", "label": "Management", "kind": "internal", "owner_role": "management"},
        ],
        ttp_templates=[{"attack_id": UNKNOWN_TECHNIQUE, "fields": []}],
    )

    result = import_kit(admin, kit).json()

    assert {(s["part"], s["item"]) for s in result["skipped"]} == {
        ("pipeline", "legal"),
        ("ttp_templates", UNKNOWN_TECHNIQUE),
    }
    assert all(s["reason"] for s in result["skipped"])
    assert [s["key"] for s in admin.ok("get", "/v1/admin/pipeline")] == ["intel", "management"]


def test_settings_missing_from_the_kit_are_left_as_they_are(new_org):
    _, admin = new_org
    admin.ok("put", "/v1/admin/organization", json={"retention_days": 30, "pii_redaction": True})

    import_kit(admin, minimal_kit(settings={"coach_mode": "guided"}))

    org = admin.ok("get", "/v1/admin/organization")
    assert (org["coach_mode"], org["retention_days"], org["pii_redaction"]) == ("guided", 30, True)


def test_a_null_retention_in_the_kit_keeps_everything(new_org):
    _, admin = new_org
    admin.ok("put", "/v1/admin/organization", json={"retention_days": 30})

    import_kit(admin, minimal_kit(settings={"retention_days": None}))

    assert admin.ok("get", "/v1/admin/organization")["retention_days"] is None


def test_the_catalog_takes_the_kits_actions_and_disables_the_rest(new_org):
    _, admin = new_org
    action = {"key": "reset_password", "label": "Reset a password", "executor_group": "gold", "target_kind": "user"}

    import_kit(admin, minimal_kit(action_catalog=[action]))

    enabled = [a["key"] for a in admin.ok("get", "/v1/admin/action-types") if a["enabled"]]
    assert enabled == ["reset_password"]


def test_custom_types_go_in_first_so_templates_and_actions_may_name_them(new_org):
    org, admin = new_org
    field = {"key": "badge", "kind": "observable", "types": ["x_badge_id"], "requirement": "recommended"}
    kit = minimal_kit(
        observable_types=[{"key": "x_badge_id", "label": "Badge ID"}],
        action_catalog=[{"key": "revoke_badge", "label": "Revoke a badge", "target_kind": "x_badge_id"}],
        ttp_templates=[{"attack_id": "T1078", "fields": [field]}],
    )

    r = import_kit(admin, kit)

    assert r.status_code == 200, r.text
    assert "x_badge_id" in tx.types(org.id)
    assert {"key": "x_badge_id", "label": "Badge ID"} in export_kit(admin)["observable_types"]


def test_actors_are_added_with_their_briefs_and_an_existing_name_is_left_out(new_org):
    _, admin = new_org
    kit = minimal_kit(
        threat_actors=[
            {
                "name": "INVOICE SPIDER",
                "kind": "named",
                "aliases": ["TA-1"],
                "brief": {"text": "Phishes.", "tlp": "GREEN"},
            },
            {"name": "unknown ACTOR", "kind": "cluster"},
        ]
    )

    result = import_kit(admin, kit).json()

    assert result["saved"]["threat_actors"] == 1
    assert [s["item"] for s in result["skipped"]] == ["unknown ACTOR"]
    actors = export_kit(admin)["threat_actors"]
    assert actors == [
        {
            "name": "INVOICE SPIDER",
            "kind": "named",
            "aliases": ["TA-1"],
            "description": "",
            "attack_group_id": None,
            "brief": {"text": "Phishes.", "tlp": "GREEN"},
        }
    ]


def test_requirements_are_added_once_and_up_to_the_lists_limit(new_org):
    _, admin = new_org
    many = [{"text": f"Question {n}?", "why": ""} for n in range(21)]

    result = import_kit(admin, minimal_kit(requirements=[*many, {"text": "question 1?", "why": ""}])).json()

    assert result["saved"]["requirements"] == 20
    assert [(s["item"], s["reason"]) for s in result["skipped"]] == [
        ("Question 20?", "The list holds at most 20 requirements"),
        ("question 1?", "The list already asks this"),
    ]


# ---- refusals ---------------------------------------------------------------------------------


def test_the_import_is_refused_on_an_organization_with_boards(demo, client_for):
    admin = client_for("admin")
    before = export_kit(admin)

    r = import_kit(admin, minimal_kit(question_bank=[]))

    assert (r.status_code, r.json()["detail"]) == (409, "A kit sets up a new incident; this one already has boards")
    assert without_source(export_kit(admin)) == without_source(before)


def test_a_kit_from_a_newer_bluemeld_is_refused(new_org):
    _, admin = new_org

    r = import_kit(admin, minimal_kit(kit_version=2))

    assert r.status_code == 422
    assert "kit version 2" in r.json()["detail"]


@pytest.mark.parametrize(
    ("part", "value", "named"),
    [
        ("settings", {"legal_hold": True}, '"settings.legal_hold"'),
        ("settings", {"settings": {"internal_domains": ["corp.example"]}}, "internal_domains"),
        ("settings", {"coach_mode": "relaxed"}, "coach mode"),
        ("threat_actors", [{"name": "X", "kind": "unknown"}], '"threat_actors[0].kind"'),
        ("pipeline", [{"key": "legal", "label": "Legal", "kind": "internal", "owner_role": "intel"}], "Intel cell"),
    ],
    ids=["a-setting-no-kit-carries", "internal-domains", "bad-coach-mode", "the-unknown-actor-kind", "no-intel-stage"],
)
def test_a_value_the_kit_may_not_hold_is_refused(new_org, part, value, named):
    _, admin = new_org

    r = import_kit(admin, minimal_kit(**{part: value}))

    assert r.status_code == 422
    assert named in r.json()["detail"]


def test_a_refused_kit_saves_nothing(new_org):
    org, admin = new_org
    before = export_kit(admin)
    bad_field = {"key": "x", "kind": "telepathy"}
    kit = minimal_kit(
        observable_types=[{"key": "x_badge_id", "label": "Badge ID"}],
        question_bank=[],
        ttp_templates=[{"attack_id": "T1078", "fields": [bad_field]}],
    )

    r = import_kit(admin, kit)

    assert r.status_code == 422
    assert r.json()["detail"].startswith("The kit's template for T1078: Field x: the kind must be one of")
    assert without_source(export_kit(admin)) == without_source(before)
    assert "x_badge_id" not in tx.types(org.id)


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        (b"not json", "The file is not valid JSON"),
        (b"[]", "The file is not a BlueMeld kit: it has no kit_version"),
        (b'{"kit_version": "1"}', "The file is not a BlueMeld kit: it has no kit_version"),
    ],
    ids=["not-json", "not-an-object", "version-as-text"],
)
def test_a_file_that_is_no_kit_is_refused(new_org, body, detail):
    _, admin = new_org

    r = admin.post("/v1/admin/kit", files={"file": ("kit.json", io.BytesIO(body), "application/json")})

    assert r.status_code == 422
    assert r.json()["detail"].startswith(detail)


@pytest.mark.parametrize("who", ["ian", "mara", "lee"])
def test_only_an_admin_exports_or_imports_a_kit(demo, client_for, who):
    c = client_for(who)

    assert c.get("/v1/admin/kit").status_code == 403
    assert import_kit(c, minimal_kit()).status_code == 403
