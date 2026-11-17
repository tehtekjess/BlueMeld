"""TTP reports, templates, actors and replays (SPEC 2.5, 2.12, 3.8, 4.14 to 4.17), as wave 2 of the
bug hunt found them: templates and values the server took but couldn't read back, a report create
that skipped an edit's checks, a filing refused over an IOC flag, Management's actor counts, a
replay compiled at another step window, the replay's compromise rule, and a DOCX footer without a
page number."""

from __future__ import annotations

import io
import zipfile
from typing import Any

import pytest

from bluemeld.reports.keyframes import compile_keyframes

from conftest import UserClient
from helpers import new_board, to_management
from small_org import SmallOrg, connection

# ---- templates and template values ---------------------------------------------------------


@pytest.mark.parametrize(
    "field",
    [
        {"key": "beacon_interval", "kind": "number", "min": "two"},
        {"key": "beacon_interval", "kind": "number", "min": {"n": 1}},
        {"key": "beacon_interval", "kind": "number", "min": -1},
        {"key": "g1", "kind": "text", "label": 5, "required_group": "grp", "requirement": "required"},
        {"key": "g2", "kind": "text", "required_group": ["x"]},
        {"key": "g3", "kind": "enum", "options": [1, 2]},
        {"key": "g4", "kind": "observable", "types": "ip"},
        {"key": 7, "kind": "text"},
    ],
    ids=[
        "min-text",
        "min-object",
        "min-negative",
        "label-number",
        "group-list",
        "options-numbers",
        "types-text",
        "key-number",
    ],
)
def test_a_template_field_of_the_wrong_shape_is_refused(demo, client_for, field):
    """Regression: the template editor took any JSON in a field's attributes, and every report on
    the technique then failed to load (422 for `min: "two"`, 500 for the others)."""
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]

    r = ian.put("/v1/intel/ttp-templates/T1071.001", json={"fields": [field]})

    assert r.status_code == 422
    assert lee.get(f"/v1/ttp-reports/{tid}").status_code == 200


@pytest.mark.parametrize("value", ["nan", "inf", "-Infinity"])
def test_a_number_template_value_that_is_no_amount_is_refused(demo, client_for, value):
    """Regression: "nan" and "inf" read as floats, so the field counted as filled with a value that
    read back as null (and that PostgreSQL's JSON refuses with a server error)."""
    lee = client_for("lee")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]

    r = lee.patch(f"/v1/ttp-reports/{tid}", json={"template_values": {"beacon_interval": value}})

    assert (r.status_code, r.json()["detail"]) == (422, "Beacon interval (seconds) must be a number")


# ---- creating a report keeps an edit's checks --------------------------------------------------


def _create(lee: UserClient, inv_id: str, **body: Any) -> Any:
    return lee.post(f"/v1/investigations/{inv_id}/ttp-reports", json={"attack_id": "T1071.001", **body})


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"tactic": "execution"}, "T1071.001 is not in tactic execution"),
        ({"confidence": "certain"}, "The confidence must be low, medium or high"),
    ],
    ids=["tactic", "confidence"],
)
def test_creating_a_report_refuses_what_an_edit_refuses(demo, client_for, body, detail):
    """Regression: the create route kept a tactic the technique isn't in (or dropped a bad
    confidence without a word), though an edit refuses both."""
    lee = client_for("lee")
    inv = new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"]

    r = _create(lee, inv, **body)

    assert (r.status_code, r.json()["detail"]) == (422, detail)


def test_creating_a_report_keeps_its_behavior_to_the_limit(demo, client_for):
    """Regression: the create route kept a behavior of any length; an edit keeps 20,000 characters."""
    lee = client_for("lee")
    inv = new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"]

    r = _create(lee, inv, behavior="b" * 20_001)

    assert r.status_code == 201 and len(r.json()["behavior"]) == 20_000


# ---- filing a value the Intel cell decided --------------------------------------------------------


def test_filing_a_value_the_intel_cell_decided_skips_the_flag_and_files_it(demo, client_for):
    """Regression: filing such a value with `ioc: true` refused the whole filing with 403, though
    SPEC 2.5 skips the team's flag and still files the value."""
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.75")
    o = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == "198.51.100.75")
    ivy.ok("post", f"/v1/observables/{o['id']}/ioc", json={"action": "no"})

    out = lee.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/observables", json={"observable_id": o["id"], "ioc": True})

    filed = next(x for x in out["observables"] if x["observable_id"] == o["id"])
    assert filed["ioc"] == "no"


# ---- Management's actor counts -----------------------------------------------------------------


def _accepted(lee: UserClient, ian: UserClient, casey: UserClient, tid: str, note: str) -> Any:
    version = to_management(lee, ian, tid, note=note)
    casey.ok("post", f"/v1/management/versions/{version['id']}/accept")
    return version


def _mgmt_counts(casey: UserClient, actor_id: str) -> Any:
    row = next(a for a in casey.ok("get", "/v1/threat-actors?view=management") if a["id"] == actor_id)
    page = casey.ok("get", f"/v1/threat-actors/{actor_id}?view=management")
    return row["counts"], page["counts"]


def test_management_counts_a_report_once_however_many_versions_it_has(demo, client_for):
    """Regression: Management's actor counts counted versions, so a report accepted as v1 and v2
    counted as two accepted reports, while the actor page listed one."""
    lee, ian, casey = client_for("lee"), client_for("ian"), client_for("casey")
    actor = ian.ok("post", "/v1/threat-actors", json={"name": "Countme Group", "kind": "named"})
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    ian.ok(
        "post",
        "/v1/intel/ttp-reports/reattribute",
        json={"ttp_report_ids": [tid], "threat_actor_id": actor["id"], "rationale": "Same infrastructure"},
    )
    _accepted(lee, ian, casey, tid, "Initial report.")
    lee.ok("post", f"/v1/ttp-reports/{tid}/reopen")

    _accepted(lee, ian, casey, tid, "Second look.")

    once = {"reports": 1, "accepted": 1, "pending": 0}
    assert _mgmt_counts(casey, actor["id"]) == (once, once)


def test_management_counts_versions_of_a_merged_actor_under_the_actor_it_joined(demo, client_for):
    """Regression: a version keeps the id of the actor it was published with; after a merge,
    Management's count of the surviving actor left those versions out."""
    lee, ian, casey = client_for("lee"), client_for("ian"), client_for("casey")
    duplicate = ian.ok("post", "/v1/threat-actors", json={"name": "Copy Group", "kind": "named"})
    survivor = ian.ok("post", "/v1/threat-actors", json={"name": "Kept Group", "kind": "named"})
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    ian.ok(
        "post",
        "/v1/intel/ttp-reports/reattribute",
        json={"ttp_report_ids": [tid], "threat_actor_id": duplicate["id"], "rationale": "Same infrastructure"},
    )
    _accepted(lee, ian, casey, tid, "Initial report.")

    ian.ok("post", f"/v1/threat-actors/{duplicate['id']}/merge", json={"into_id": survivor["id"]})

    once = {"reports": 1, "accepted": 1, "pending": 0}
    assert _mgmt_counts(casey, survivor["id"]) == (once, once)


# ---- replays ------------------------------------------------------------------------------------


def test_a_changed_step_window_reaches_the_draft_board_replay_at_once(app, db):
    """Regression: the draft replay's cache key left the step window out, so for five minutes the
    board replayed at the old window after an admin changed it."""
    org = SmallOrg(app, db)
    b = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacons"})
    inv = b["investigation"]["id"]
    connection(org.lead, inv, "2026-09-24T10:00:00Z", "WKS-1")
    connection(org.lead, inv, "2026-09-24T10:02:00Z", "WKS-1")
    first = org.lead.ok("get", f"/v1/investigations/{inv}/replay")

    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"replay_cluster_window_s": 600}})

    again = org.lead.ok("get", f"/v1/investigations/{inv}/replay")
    assert (len(first["steps"]), again["cluster_window_s"], len(again["steps"])) == (2, 600, 1)


@pytest.mark.parametrize("band", ["red", "grey"])
def test_an_execution_with_a_compromising_tactic_compromises_a_system_outside_the_network(band):
    """Regression: an event with a compromising tactic compromised only blue systems, so an
    execution on a red or grey system in a version's replay stayed "touched", though the board's
    own replay (whose events carry no tactic) marks it compromised."""
    node = {"id": "sys_far", "label": "Far host", "band": band, "kind": "host", "x": 0.5, "y": 0.5}
    item = {
        "id": "evt_1",
        "occurred_at": "2026-09-24T10:00:00Z",
        "precision": "second",
        "kind": "execution",
        "tactic": "execution",
        "target_system_id": "sys_far",
        "evidence_ids": [],
    }

    doc = compile_keyframes({"nodes": [node], "subnets": [], "edges": []}, [item], {"kind": "ttp_report", "id": "t"})

    assert doc["steps"][0]["node_states"]["sys_far"] == "compromised"


# ---- the DOCX export ----------------------------------------------------------------------------


def test_the_docx_footer_numbers_its_pages(demo, client_for):
    """Regression: the Word export's footer had no page number, though SPEC 4.17 gives it the PDF's
    footer ("… - page n")."""
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    version = to_management(lee, ian, tid)

    docx = ian.get(f"/v1/versions/{version['id']}/export?format=docx").content

    with zipfile.ZipFile(io.BytesIO(docx)) as z:
        footer = z.read("word/footer1.xml").decode()
    assert "- page " in footer and ">PAGE<" in footer


def test_someone_in_management_and_on_the_team_exports_the_teams_indicators(app, demo, client_for):
    """Regression: a person who is both in Management and on the version's team was refused the
    indicator exports, though rights are the union of a person's roles (SPEC 1.1)."""
    admin, lee, ian = client_for("admin"), client_for("lee"), client_for("ian")
    roles = [{"role": "management"}, {"role": "investigator", "workspace_id": demo["ws"]["blue-1"].id}]
    admin.ok(
        "post",
        "/v1/admin/users",
        json={"display_name": "Morgan", "email": "morgan@demo.test", "password": "bluemeld-morgan", "roles": roles},
    )
    morgan = UserClient(app, "morgan@demo.test", "bluemeld-morgan")
    version = to_management(lee, ian, new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"])

    r = morgan.get(f"/v1/versions/{version['id']}/export?format=stix")

    assert r.status_code == 200
    assert client_for("mara").get(f"/v1/versions/{version['id']}/export?format=stix").status_code == 403
