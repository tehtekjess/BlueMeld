"""The organization's display labels in what the backend itself writes (SPEC 3.5): stage labels in a
report's status, and the system cards for a recall, a request for an update and a re-attribution."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import Demo, UserClient
from helpers import new_board, to_management


@pytest.fixture
def relabelled(demo: Demo, client_for: Any) -> Demo:
    """The demo organization, with its Intel cell called "Threat desk" and Management "The board"."""
    labels = {"intel_cell": "Threat desk", "management": "The board"}
    client_for("admin").ok("put", "/v1/admin/organization", json={"labels": labels})
    return demo


def _system_cards(c: UserClient, inv_id: str) -> list[str]:
    return [x["body"] for x in c.ok("get", f"/v1/investigations/{inv_id}/cards") if x["kind"] == "system"]


def test_a_recall_card_names_the_intel_cell_by_its_label(relabelled, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    b = new_board(lee, relabelled["ws"]["blue-1"].id)
    v = to_management(lee, ian, b["ttp"]["id"])

    ian.ok("post", f"/v1/intel/versions/{v['id']}/recall", json={"reason": "Wrong host"})

    assert any(f"v{v['number']} was recalled by Threat desk for correction." in x for x in _system_cards(lee, b["id"]))


def test_a_request_for_an_update_card_names_management_by_its_label(relabelled, client_for):
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    b = new_board(lee, relabelled["ws"]["blue-1"].id)
    v = to_management(lee, ian, b["ttp"]["id"])
    mara.ok("post", f"/v1/management/versions/{v['id']}/accept", json={})

    mara.ok("post", f"/v1/management/versions/{v['id']}/request-update", json={"feedback": "Which account?"})

    assert any(x.startswith("The board requested more information on ") for x in _system_cards(lee, b["id"]))


def test_a_reattribution_card_names_the_intel_cell_by_its_label(relabelled, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, relabelled["ws"]["blue-1"].id)
    spider = next(a for a in ivy.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    move = {"ttp_report_ids": [b["ttp"]["id"]], "threat_actor_id": spider["id"], "rationale": "Same infrastructure"}

    ivy.ok("post", "/v1/intel/ttp-reports/reattribute", json=move)

    cards = _system_cards(lee, b["id"])
    assert any(x.startswith("Threat desk re-attributed ") and " to INVOICE SPIDER." in x for x in cards)


@pytest.mark.parametrize("label", ["INTEL CELL", "intel", " Intel "])
def test_a_stage_label_that_restates_the_default_follows_the_organizations_label(relabelled, client_for, label):
    admin, lee = client_for("admin"), client_for("lee")
    stages = admin.ok("get", "/v1/admin/pipeline")
    body = [{k: s[k] for k in ("key", "label", "kind", "owner_role", "service_client_id")} for s in stages]
    admin.ok("put", "/v1/admin/pipeline", json={"stages": [{**body[0], "label": label}, *body[1:]]})
    tid = new_board(lee, relabelled["ws"]["blue-1"].id)["ttp"]["id"]

    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")

    assert lee.ok("get", f"/v1/ttp-reports/{tid}")["status_label"]["label"] == "Under review: Threat desk"
