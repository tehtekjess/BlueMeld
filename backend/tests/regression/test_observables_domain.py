"""Defects in the observables' domain rules (observables/) found by the second bug hunt, that stay
fixed: custom types, MAC addresses, and the live updates a change to an observable sends. Each
test's docstring names what broke."""

from __future__ import annotations

import pytest

from bluemeld import realtime
from bluemeld.observables import taxonomy as tx

from helpers import new_board
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _published(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    """Record the (topic, message type) of each live update sent once a request commits."""
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: sent.append((topic, payload.get("type"))))
    return sent


# ---- custom types -------------------------------------------------------------------------


def test_a_custom_type_a_report_cites_cannot_be_deleted(org):
    """Regression: deleting a custom type removed its value from every TTP report citing it (and
    left dangling ids on events), when nothing on a board or in the IOC queue used it."""
    b = new_board(org.lead, org.ws_id, title="Mutex probe")
    key = org.lead.ok("post", "/v1/observable-types", json={"label": "Mutex name"})["key"]
    link = org.lead.ok("post", f"/v1/investigations/{b['id']}/observables", json={"type": key, "value": "Global\\abc"})
    org.lead.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/observables", json={"observable_id": link["id"]})
    org.lead.ok("delete", f"/v1/investigations/{b['id']}/observables/{link['id']}")

    r = org.admin.delete(f"/v1/observable-types/{key}")

    assert (r.status_code, r.json()["detail"]) == (
        409,
        "1 observable on boards, in reports or in events uses Mutex name; retype or remove it first",
    )
    report = org.lead.ok("get", f"/v1/ttp-reports/{b['ttp']['id']}")
    assert "Global\\abc" in [o["value"] for o in report["observables"]]


def test_a_custom_type_an_event_cites_cannot_be_deleted(org):
    """Regression: deleting a custom type left events citing its value with an id that names
    nothing."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "B"})["investigation"]["id"]
    key = org.lead.ok("post", "/v1/observable-types", json={"label": "Mutex name"})["key"]
    ev = org.lead.ok(
        "post", f"/v1/investigations/{inv}/events", json={"kind": "other", "observables": [{"type": key, "value": "m"}]}
    )
    org.lead.ok("delete", f"/v1/investigations/{inv}/observables/{ev['observables'][0]['observable_id']}")

    r = org.admin.delete(f"/v1/observable-types/{key}")

    assert r.status_code == 409


@pytest.mark.parametrize("label", ["Мьютекс", "ミューテックス", "مفتاح"])
def test_a_custom_type_may_be_named_in_any_script(org, label):
    """Regression: a custom type's name needed a Latin letter or digit, so a name in another
    script was refused."""
    r = org.lead.post("/v1/observable-types", json={"label": label})

    assert r.status_code == 201 and r.json()["label"] == label


def test_a_report_filing_a_value_twice_is_listed_once_on_its_page(org):
    """Regression: an observable's page listed a TTP report once for each field the report filed
    the value under."""
    b = new_board(org.lead, org.ws_id)
    ip = next(o for o in org.lead.ok("get", f"/v1/investigations/{b['id']}/observables") if o["type"] == "ip")
    org.lead.ok(
        "post", f"/v1/ttp-reports/{b['ttp']['id']}/observables", json={"observable_id": ip["id"], "field_key": ""}
    )

    page = org.lead.ok("get", f"/v1/observables/{ip['id']}")

    assert [t["id"] for t in page["ttp_reports"]] == [b["ttp"]["id"]]


# ---- MAC addresses ------------------------------------------------------------------------


@pytest.mark.parametrize("written", ["001A.2B3C.4D5E", "001a2b3c4d5e", "00-1A-2B-3C-4D-5E", "00:1A:2B:3C:4D:5E"])
def test_a_mac_address_is_stored_with_colons(written):
    """Regression: a MAC written in Cisco's dotted form or as bare hex was stored as written, so
    it never matched the same address written with colons."""
    assert tx.normalize("mac", written) == "00:1a:2b:3c:4d:5e"


# ---- live updates -------------------------------------------------------------------------


def test_marking_a_value_common_tells_its_workspace(org, monkeypatch):
    """Regression: marking an observable common (or retyping it) sent no live update, so
    adjacency, the chart and the Observables tab stayed stale in other people's browsers."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "B"})["investigation"]["id"]
    obs = org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "10.7.7.7"})
    sent = _published(monkeypatch)

    org.lead.ok("patch", f"/v1/observables/{obs['id']}", json={"common": True})

    assert (f"ws:{org.ws_id}", "observables") in sent


def test_relating_two_values_tells_their_workspace(org, monkeypatch):
    """Regression: adding or deleting a relation between observables sent no live update (merge
    suggestions and the chart read relations)."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "B"})["investigation"]["id"]
    a = org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "domain", "value": "evil.example"})
    b = org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "203.0.113.7"})
    sent = _published(monkeypatch)

    rel = org.lead.ok("post", f"/v1/observables/{a['id']}/relations", json={"to_id": b["id"], "verb": "resolves_to"})
    org.lead.ok("delete", f"/v1/observable-relations/{rel['id']}")

    assert sent.count((f"ws:{org.ws_id}", "observables")) == 2
