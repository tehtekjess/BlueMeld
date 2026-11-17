"""Property-based tests of TTP template resolution and of the gaps and completeness a template's
form gives (SPEC.md 4.14).

The editor's live preview (`frontend/src/intel/templates/fields.ts`) merges one level onto the
template the server resolved for the level above, so resolving must give the same form whether
it starts from the stored levels or from the resolved parent. The golden vectors in
`template_merge_vectors.json` pin the backend's results; the frontend runs the same file.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Final, cast

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from sqlalchemy.orm import Session

from bluemeld.ttp import form, templates
from bluemeld.ttp.constants import FieldKind, Requirement
from bluemeld.ttp.models import SYSTEM_ROLES, TTPReport

HERE: Final = Path(__file__).resolve().parent
VECTORS_PATH: Final = HERE / "template_merge_vectors.json"
FRONTEND_VECTORS_PATH: Final = (
    HERE.parents[1] / "frontend" / "src" / "intel" / "templates" / "template_merge_vectors.json"
)
VECTORS: Final[list[dict[str, Any]]] = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))["cases"]

PROPERTY: Final = settings(deadline=None, max_examples=400, derandomize=True, database=None)

# ---- strategies ---------------------------------------------------------------------------

KEYS: Final = st.sampled_from(["source", "dst_IP", "ß_hash"])
ATTRIBUTE_VALUES: Final[dict[str, st.SearchStrategy[Any]]] = {
    "label": st.sampled_from(["", "Ünïcode label"]),
    "kind": st.sampled_from([FieldKind.SYSTEM, FieldKind.OBSERVABLE]),
    "requirement": st.sampled_from(list(Requirement)),
    "role": st.sampled_from(list(SYSTEM_ROLES)),
    "types": st.lists(st.sampled_from(["ip", "edr"]), max_size=2),
    "required_group": st.just("c2"),
}
ABSENT, DROPPED, SET = "absent", "dropped", "set"


@st.composite
def stored_fields(draw: st.DrawFn, keys: st.SearchStrategy[str] = KEYS) -> dict[str, Any]:
    """A field as a level stores it: each attribute left out, null (drop the inherited one), or
    set, equally often, so overrides of inherited attributes are common."""
    field: dict[str, Any] = {"key": draw(keys)}
    for name, values in ATTRIBUTE_VALUES.items():
        how = draw(st.sampled_from([ABSENT, DROPPED, SET]))
        if how != ABSENT:
            field[name] = draw(values) if how == SET else None
    return field


REMOVED_FIELD: Final = st.builds(lambda key: {"key": key, "remove": True}, KEYS)
# Template validation refuses two fields with one key in a level.
LEVEL: Final = st.lists(st.one_of(stored_fields(), REMOVED_FIELD), max_size=3, unique_by=lambda f: f["key"])
LEVELS: Final = st.lists(LEVEL, min_size=1, max_size=3)


@st.composite
def overriding_levels(draw: st.DrawFn) -> list[list[dict[str, Any]]]:
    """Levels whose most specific one overrides fields that the levels above it hold."""
    above = draw(st.lists(LEVEL, min_size=1, max_size=2))
    held = st.sampled_from(sorted({f["key"] for level in above for f in level}) or ["source"])
    own = draw(st.lists(stored_fields(held), min_size=1, max_size=3, unique_by=lambda f: f["key"]))
    return [*above, own]


# ---- resolution ---------------------------------------------------------------------------


@pytest.mark.unit
@PROPERTY
@given(levels=LEVELS)
def test_an_empty_level_changes_nothing(levels):
    assert templates.merge_levels([[], *levels, []]) == templates.merge_levels(levels)


@pytest.mark.unit
@PROPERTY
@given(levels=LEVELS)
def test_applying_a_level_twice_is_applying_it_once(levels):
    assert templates.merge_levels([*levels, levels[-1]]) == templates.merge_levels(levels)


@pytest.mark.unit
@PROPERTY
@given(levels=overriding_levels())
def test_a_level_merged_onto_the_resolved_parent_gives_the_resolved_template(levels):
    """What the editor's preview does: the parent comes resolved by the server, defaults and all."""
    resolved_parent = templates.merge_levels(levels[:-1])

    assert templates.merge_levels([resolved_parent, levels[-1]]) == templates.merge_levels(levels)


@pytest.mark.unit
@PROPERTY
@given(levels=LEVELS)
def test_resolving_never_changes_the_stored_levels(levels):
    before = json.dumps(levels)

    templates.merge_levels(levels)

    assert json.dumps(levels) == before


@pytest.mark.unit
@PROPERTY
@given(levels=LEVELS)
def test_the_most_specific_level_leads_the_form(levels):
    own = [f["key"] for f in levels[-1] if not f.get("remove")]

    keys = [f["key"] for f in templates.merge_levels(levels)]

    assert keys[: len(own)] == own


@pytest.mark.unit
@PROPERTY
@given(levels=LEVELS)
def test_every_resolved_field_has_a_label_and_a_requirement_and_only_system_fields_a_role(levels):
    resolved = templates.merge_levels(levels)

    assert all("label" in f and f["requirement"] in list(Requirement) for f in resolved)
    assert [f["key"] for f in resolved if "role" in f] == [f["key"] for f in resolved if f.get("kind") == "system"]


@pytest.mark.regression
def test_a_field_that_stops_being_a_system_field_drops_its_default_role():
    """Regression: the editor's preview kept the default role ("affected") a system field got
    from the level above after an override made it an observable field; the saved template had
    none, so the preview and the resolved form disagreed."""
    base = [{"key": "beacon_host", "kind": "system"}]
    override = [{"key": "beacon_host", "kind": "observable", "types": ["ip"]}]

    from_resolved_parent = templates.merge_levels([templates.merge_levels([base]), override])

    assert from_resolved_parent == templates.merge_levels([base, override])
    assert "role" not in from_resolved_parent[0]


@pytest.mark.regression
def test_a_default_label_keeps_the_case_of_the_key():
    """Regression: the default label lowercased all but the key's first letter ("dst_IP" became
    "Dst ip") while the editor's preview showed "Dst IP"."""
    resolved = templates.merge_levels([[{"key": "dst_IP", "kind": "observable"}]])

    assert resolved[0]["label"] == "Dst IP"


@pytest.mark.unit
@pytest.mark.parametrize(("key", "role"), [("target", "target"), ("beacon_host", "affected")])
def test_a_system_fields_default_role_is_its_key_when_that_is_a_role(key, role):
    resolved = templates.merge_levels([[{"key": key, "kind": "system"}]])

    assert resolved[0]["role"] == role


@pytest.mark.unit
def test_a_fields_default_requirement_is_recommended():
    resolved = templates.merge_levels([[{"key": "share", "kind": "text"}]])

    assert resolved[0]["requirement"] == "recommended"


# ---- the golden vectors, shared with the frontend -----------------------------------------


@pytest.mark.unit
@pytest.mark.parametrize("case", VECTORS, ids=[c["name"] for c in VECTORS])
def test_the_template_vectors_hold_for_the_backend(case):
    assert templates.merge_levels(case["levels"]) == case["resolved"]


@pytest.mark.unit
def test_the_frontend_copy_of_the_template_vectors_is_identical():
    if not FRONTEND_VECTORS_PATH.exists():
        pytest.skip("frontend sources not present")

    assert FRONTEND_VECTORS_PATH.read_bytes() == VECTORS_PATH.read_bytes(), f"copy {VECTORS_PATH.name} to the frontend"


# ---- gaps and completeness ----------------------------------------------------------------


class _NoTechniques:
    """A session that knows no ATT&CK technique: the database boundary of `form.compute_gaps`,
    which asks only whether a technique has several tactics."""

    @staticmethod
    def get(_entity: object, _ident: object) -> None:
        return None


NO_TECHNIQUES: Final = cast(Session, _NoTechniques())
FIRST_SEEN: Final = datetime(2026, 9, 20, 10, tzinfo=timezone.utc)
BEHAVIOR: Final = "Beacons to the C2 every minute over HTTPS."

FORM_ENTRY: Final = st.fixed_dictionaries(
    {
        "key": st.sampled_from(["c2_domain", "c2_ip", "sender"]),
        "label": st.sampled_from(["Sender", "C2 domain", "C2 IP"]),
        "requirement": st.sampled_from(list(Requirement)),
        "satisfied": st.booleans(),
    },
    optional={"required_group": st.just("c2")},
)
FORM: Final = st.lists(FORM_ENTRY, max_size=3, unique_by=lambda f: f["key"])


@st.composite
def reports(draw: st.DrawFn) -> TTPReport:
    """A report whose core items are all set, or each set or missing."""
    complete = draw(st.booleans())
    return TTPReport(
        attack_id="T1071.001" if complete else draw(st.sampled_from([None, "T1071.001"])),
        threat_actor_id="act_unknown" if complete else draw(st.sampled_from([None, "act_unknown"])),
        first_seen=FIRST_SEEN if complete else draw(st.sampled_from([None, FIRST_SEEN])),
        behavior=BEHAVIOR if complete else draw(st.sampled_from(["", "Beacons", BEHAVIOR])),
        confidence="high" if complete else draw(st.sampled_from([None, "high"])),
    )


@pytest.mark.unit
@PROPERTY
@given(report=reports(), fields=FORM)
def test_a_report_is_complete_exactly_when_no_gap_blocks_it(report, fields):
    gaps = form.compute_gaps(NO_TECHNIQUES, report, fields)

    score = form.completeness(fields, gaps)

    assert any(g["blocking"] for g in gaps) == (score["required_met"] < score["required_total"])


@pytest.mark.regression
def test_a_one_of_group_filled_by_a_recommended_field_counts_as_met():
    """Regression: a required one-of group that a recommended member filled gave no gap (the
    report could be submitted) but still counted as a missing required item in completeness."""
    report = TTPReport(
        attack_id="T1071.001",
        threat_actor_id="act_unknown",
        first_seen=FIRST_SEEN,
        behavior=BEHAVIOR,
        confidence="high",
    )
    fields = [
        {
            "key": "c2_domain",
            "label": "C2 domain",
            "requirement": "required",
            "required_group": "c2",
            "satisfied": False,
        },
        {"key": "c2_ip", "label": "C2 IP", "requirement": "recommended", "required_group": "c2", "satisfied": True},
    ]
    gaps = form.compute_gaps(NO_TECHNIQUES, report, fields)

    score = form.completeness(fields, gaps)

    assert gaps == []
    assert (score["required_met"], score["required_total"], score["percent"]) == (6, 6, 100)


@pytest.mark.unit
def test_a_report_without_an_actor_has_the_actor_gap():
    """No route leaves a report without an actor (it falls back to the default one), so the gate is
    checked on its own."""
    report = TTPReport(attack_id="T1071.001", first_seen=FIRST_SEEN, behavior=BEHAVIOR, confidence="high")

    gaps = form.compute_gaps(NO_TECHNIQUES, report, [])

    assert [(g["code"], g["blocking"]) for g in gaps] == [("core_actor", True)]
