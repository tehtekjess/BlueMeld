"""Defects in the common operating picture (cop/) found by the second bug hunt, that stay fixed:
what a release carries and to whom, red infrastructure reaching the teams, and building the COP.
Each test's docstring names what broke."""

from __future__ import annotations

from typing import Any

import pytest

from bluemeld.integrations.models import Outbox

from helpers import new_board, to_management
from small_org import SmallOrg

C2_ADDRESS = "203.0.113.77"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _release(c, **body) -> Any:
    return c.ok("post", "/v1/intel/cop/releases", json=body)


# ---- what a release carries -----------------------------------------------------------------


def test_a_release_carries_only_lines_at_or_below_its_tlp(demo, client_for):
    """Regression: a release's actor lines were drawn from versions of any TLP, so Management with
    AMBER clearance read RED-version lines through an AMBER release (the live COP map hid them)."""
    lee, ian, casey, mara = client_for("lee"), client_for("ian"), client_for("casey"), client_for("mara")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, title="Red probe", host="WKS-RED-1", ip="198.51.100.123")
    ver = to_management(lee, ian, b["ttp"]["id"], tlp="RED")
    casey.ok("post", f"/v1/management/versions/{ver['id']}/accept")
    for q in ("WKS-RED-1", "198.51.100.123"):
        for s in lee.ok("get", f"/v1/workspaces/{ws}/systems", params={"q": q}):
            ian.ok("post", "/v1/cop/links", json={"system_id": s["id"]})

    amber = _release(ian, layers=["baseline", "actor_ttps"], tlp="AMBER", management_only=True)

    lines = mara.ok("get", f"/v1/cop/releases/{amber['id']}")["snapshot"]["ttp_lines"]
    assert lines and {line["tlp"] for line in lines} <= {"CLEAR", "GREEN", "AMBER"}


def test_a_red_release_carries_the_red_lines(demo, client_for):
    """Regression guard: a release at RED still carries the lines of RED versions."""
    lee, ian, casey = client_for("lee"), client_for("ian"), client_for("casey")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, title="Red probe", host="WKS-RED-1", ip="198.51.100.123")
    ver = to_management(lee, ian, b["ttp"]["id"], tlp="RED")
    casey.ok("post", f"/v1/management/versions/{ver['id']}/accept")
    for q in ("WKS-RED-1", "198.51.100.123"):
        for s in lee.ok("get", f"/v1/workspaces/{ws}/systems", params={"q": q}):
            ian.ok("post", "/v1/cop/links", json={"system_id": s["id"]})

    red = _release(ian, layers=["baseline", "actor_ttps"], tlp="RED", management_only=True)

    lines = ian.ok("get", f"/v1/cop/releases/{red['id']}")["snapshot"]["ttp_lines"]
    assert "RED" in {line["tlp"] for line in lines}


def test_an_unknown_release_layer_is_refused(org):
    """Regression: an unknown layer named beside known ones was dropped silently."""
    r = org.intel_lead.post(
        "/v1/intel/cop/releases", json={"layers": ["baseline", "bogus"], "workspace_ids": [org.ws_id]}
    )

    assert (r.status_code, r.json()["detail"]) == (422, "Each layer must be one of baseline, red_infra, actor_ttps")


def test_a_workspace_named_twice_receives_the_release_once(org):
    """Regression: a workspace named twice in a release failed with 409 "Someone else saved the
    same thing at the same moment"."""
    rel = _release(org.intel_lead, layers=["baseline"], workspace_ids=[org.ws_id, org.ws_id])

    got = org.intel_lead.ok("get", f"/v1/cop/releases/{rel['id']}")
    assert [d["workspace_id"] for d in got["delivered_to"]] == [org.ws_id]


def test_a_management_only_release_names_no_workspaces(org, db):
    """Regression: a Management-only release that also listed workspaces delivered to none of
    them, but its webhook event and audit entry counted them."""
    _release(org.intel_lead, layers=["baseline"], management_only=True, workspace_ids=[org.ws_id])

    [event] = [o for o in db.query(Outbox).all() if o.event_type == "cop.released"]
    assert event.payload["release"]["workspaces"] == 0


# ---- red infrastructure ---------------------------------------------------------------------


def test_red_infrastructure_turns_a_teams_system_red(org):
    """Regression: a team system the release's red infrastructure named stayed grey: the release
    linked it but marked the COP's values as applied (the diff said "same"), and an import set
    red only for the next re-band to undo it."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "C2"})["investigation"]["id"]
    org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "connection", "target": {"type": "ip", "value": C2_ADDRESS}},
    )
    obs = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/observables", params={"q": C2_ADDRESS})[0]
    org.intel_lead.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "yes"})
    rel = _release(org.intel_lead, layers=["red_infra"], workspace_ids=[org.ws_id])

    diff = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/cop/releases/{rel['id']}/diff")
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/cop/releases/{rel['id']}/import", json={"all": True})

    assert [x["status"] for x in diff["systems"] if x["label"] == C2_ADDRESS] == ["changed"]
    [s] = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems", params={"q": C2_ADDRESS})
    assert (s["band"], s["band_locked"]) == ("red", True)


def test_a_vetted_domain_is_not_filed_under_an_internal_host(org):
    """Regression: a vetted IOC domain whose first label matched an internal COP host
    (`mail.attacker-cdn.net` and MAIL) was filed under that blue host instead of becoming red
    infrastructure."""
    org.intel_lead.ok(
        "post", "/v1/cop/systems", json={"label": "MAIL", "identifiers": [{"type": "host", "value": "MAIL"}]}
    )
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Phish"})["investigation"][
        "id"
    ]
    obs = org.lead.ok(
        "post", f"/v1/investigations/{inv}/observables", json={"type": "domain", "value": "mail.attacker-cdn.net"}
    )
    org.intel_lead.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "yes"})

    _release(org.intel_lead, layers=["red_infra"], workspace_ids=[org.ws_id])

    systems = {s["label"]: s for s in org.intel_lead.ok("get", "/v1/cop/systems")}
    assert systems["mail.attacker-cdn.net"]["band"] == "red"
    assert systems["MAIL"]["identifiers"] == [{"type": "host", "value": "MAIL"}]


# ---- building the COP -----------------------------------------------------------------------


def test_a_cop_build_skips_a_runs_on_cycle(org):
    """Regression: a CMDB CSV where two hosts run on each other built a runs-on cycle in the COP
    (the team's map refuses one)."""
    csv = b"hostname,ip,runs_on\nVM-A,10.8.0.1,VM-B\nVM-B,10.8.0.2,VM-A\n"

    org.intel_lead.ok("post", "/v1/cop/build", files={"file": ("cmdb.csv", csv, "text/csv")})

    systems = {s["label"]: s for s in org.intel_lead.ok("get", "/v1/cop/systems")}
    assert systems["VM-A"]["runs_on_id"] == systems["VM-B"]["id"]
    assert systems["VM-B"]["runs_on_id"] is None
