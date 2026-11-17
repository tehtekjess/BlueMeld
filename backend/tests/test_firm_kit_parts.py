"""How each part of a firm kit lands (SPEC 3.13): names trimmed and free text kept, stage labels, custom
types that would clash, templates, requirements, notes and audits, and every field held to the width of
the column it fills."""

from __future__ import annotations

import pytest
from kit_testkit import export_kit, import_kit, minimal_kit, new_org
from sqlalchemy import select

from bluemeld.actions.models import ActionType
from bluemeld.agents.models import DataSource, QuestionBankItem
from bluemeld.core.models import AuditLog
from bluemeld.incident import kit as kit_module
from bluemeld.observables.models import CustomObservableType
from bluemeld.reports.models import PipelineStage
from bluemeld.ttp.models import ThreatActor, TTPTemplate


@pytest.fixture(name="new_org")
def new_org_fixture(app, db):
    return new_org(app, db)


def test_names_are_trimmed_and_free_text_is_kept_as_written(new_org):
    _, admin = new_org
    actor = {
        "name": "  INVOICE SPIDER  ",
        "aliases": [" TA-1 "],
        "description": "Phishes finance staff.\n",
        "brief": {"text": "    invoke-payload.ps1\n", "tlp": "AMBER"},
    }

    import_kit(admin, minimal_kit(threat_actors=[actor]))

    [saved] = export_kit(admin)["threat_actors"]
    assert (saved["name"], saved["aliases"]) == ("INVOICE SPIDER", ["TA-1"])
    assert saved["description"] == "Phishes finance staff.\n"
    assert saved["brief"]["text"] == "    invoke-payload.ps1\n"


def test_a_stage_without_a_label_keeps_following_the_display_labels(new_org):
    _, admin = new_org
    stages = [
        {"key": "intel", "label": "", "kind": "internal", "owner_role": "intel"},
        {"key": "judging", "label": "", "kind": "internal", "owner_role": "intel"},
        {"key": "management", "label": "", "kind": "internal", "owner_role": "management"},
    ]

    import_kit(admin, minimal_kit(pipeline=stages))

    assert export_kit(admin)["pipeline"] == stages


def test_an_existing_type_takes_the_kits_name(new_org):
    _, admin = new_org
    admin.ok("post", "/v1/observable-types", json={"label": "Badge"})

    import_kit(admin, minimal_kit(observable_types=[{"key": "x_badge", "label": "Badge number"}]))

    assert export_kit(admin)["observable_types"] == [{"key": "x_badge", "label": "Badge number"}]


@pytest.mark.parametrize(
    ("types", "detail"),
    [
        (
            [{"key": "x_a", "label": "Alpha"}, {"key": "x_a", "label": "Beta"}],
            "The kit has two observable types with the key x_a",
        ),
        (
            [{"key": "x_a", "label": "Alpha"}, {"key": "x_b", "label": "alpha"}],
            "The kit has two observable types called alpha",
        ),
        ([{"key": "x_domain", "label": "Domain"}], "The kit's observable type Domain has the name of a built-in type"),
    ],
    ids=["one-key-twice", "one-name-twice", "a-built-in-name"],
)
def test_types_that_would_clash_are_refused(new_org, types, detail):
    _, admin = new_org

    r = import_kit(admin, minimal_kit(observable_types=types))

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert export_kit(admin)["observable_types"] == []


def test_a_type_name_the_organization_has_under_another_key_is_refused(new_org):
    _, admin = new_org
    admin.ok("post", "/v1/observable-types", json={"label": "Badge"})

    r = import_kit(admin, minimal_kit(observable_types=[{"key": "x_badge_id", "label": "BADGE"}]))

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "There is already an observable type called BADGE, under another key",
    )


def test_two_templates_for_one_technique_are_refused(new_org):
    _, admin = new_org
    level = {"attack_id": "T1078", "fields": []}

    r = import_kit(admin, minimal_kit(ttp_templates=[level, {**level, "attack_id": "t1078"}]))

    assert (r.status_code, r.json()["detail"]) == (422, "The kit has two templates for T1078")


def test_the_base_template_stays_when_the_kit_has_none(new_org):
    _, admin = new_org
    base = next(t for t in export_kit(admin)["ttp_templates"] if t["attack_id"] is None)

    import_kit(admin, minimal_kit(ttp_templates=[{"attack_id": "T1078", "fields": []}]))

    assert export_kit(admin)["ttp_templates"] == [base, {"attack_id": "T1078", "fields": []}]


def test_the_kit_carries_open_and_answered_requirements_but_not_closed_ones(demo, client_for):
    mara, ian = client_for("mara"), client_for("ian")
    asked = {}
    for text in ("Is data leaving?", "Is the actor still in?", "Was the VPN the way in?"):
        asked[text] = mara.ok("post", "/v1/requirements", json={"text": text, "why": ""})["id"]
    ian.ok(
        "post", f"/v1/requirements/{asked['Is the actor still in?']}/answer", json={"text": "No.", "confidence": "low"}
    )
    mara.ok("patch", f"/v1/requirements/{asked['Was the VPN the way in?']}", json={"status": "closed"})

    kit = export_kit(client_for("admin"))

    texts = [r["text"] for r in kit["requirements"]]
    assert {"Is data leaving?", "Is the actor still in?"} <= set(texts)
    assert "Was the VPN the way in?" not in texts


def test_an_attack_version_that_differs_from_the_kits_is_noted(new_org):
    _, admin = new_org

    result = import_kit(admin, minimal_kit(attack_version="16.0")).json()

    assert result["notes"] == ["The kit was made with ATT&CK 16.0; this organization has ATT&CK bundled"]


def test_a_kit_that_widens_what_management_sees_is_audited_with_both_values(db, new_org):
    _, admin = new_org

    import_kit(admin, minimal_kit(settings={"settings": {"management_view": "live"}}))

    row = db.scalar(select(AuditLog).where(AuditLog.action == "organization.kit_imported"))
    assert row is not None and row.detail["management_view"] == {"from": "reviewed", "to": "live"}


def test_null_settings_are_left_as_they_are(new_org):
    _, admin = new_org
    before = admin.ok("get", "/v1/admin/organization")

    r = import_kit(admin, minimal_kit(settings=None))

    assert r.status_code == 200 and r.json()["settings"] == []
    assert admin.ok("get", "/v1/admin/organization") == before


@pytest.mark.parametrize(
    ("stage", "accepted"),
    [("k" * 40, True), ("k" * 41, False)],
    ids=["40-characters", "41-characters"],
)
def test_a_stage_key_is_held_to_its_columns_width(new_org, stage, accepted):
    _, admin = new_org
    stages = [
        {"key": "intel", "kind": "internal", "owner_role": "intel"},
        {"key": stage, "kind": "internal", "owner_role": "intel"},
    ]

    r = import_kit(admin, minimal_kit(pipeline=stages))

    assert (r.status_code == 200) is accepted
    if not accepted:
        assert '"pipeline[1].key" can have at most 40 characters' in r.json()["detail"]


@pytest.mark.parametrize(
    ("part", "field", "column"),
    [
        (kit_module.KitStage, "key", PipelineStage.key),
        (kit_module.KitStage, "label", PipelineStage.label),
        (kit_module.KitAction, "key", ActionType.key),
        (kit_module.KitAction, "label", ActionType.label),
        (kit_module.KitAction, "platform", ActionType.platform),
        (kit_module.KitAction, "executor_group", ActionType.executor_group),
        (kit_module.KitAction, "target_kind", ActionType.target_kind),
        (kit_module.KitQuestion, "trigger_kind", QuestionBankItem.trigger_kind),
        (kit_module.KitDataSource, "platform", DataSource.platform),
        (kit_module.KitDataSource, "data_category", DataSource.data_category),
        (kit_module.KitObservableType, "key", CustomObservableType.key),
        (kit_module.KitObservableType, "label", CustomObservableType.label),
        (kit_module.KitTemplate, "attack_id", TTPTemplate.attack_id),
        (kit_module.KitActor, "name", ThreatActor.name),
        (kit_module.KitActor, "attack_group_id", ThreatActor.attack_group_id),
    ],
    ids=lambda v: v if isinstance(v, str) else "",
)
def test_a_kits_field_holds_what_its_column_holds(part, field, column):
    limit = next(m.max_length for m in part.model_fields[field].metadata if hasattr(m, "max_length"))

    assert limit == column.property.columns[0].type.length


def test_a_deeply_nested_file_is_refused_not_a_server_error(new_org):
    _, admin = new_org

    r = admin.post("/v1/admin/kit", files={"file": ("kit.json", b"[" * 100_000, "application/json")})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "The file is not a BlueMeld kit: its JSON is nested too deeply",
    )
