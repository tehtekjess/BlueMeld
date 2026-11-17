"""A subnet's space (SPEC 4.5 Band, Environment → Subnets): a workspace subnet lies in red, grey or
blue space, its systems take its band unless a person set theirs, and the API still reads and
answers the `is_blue` flag that `band` replaced."""

from __future__ import annotations

from typing import Any

import pytest

from small_org import SmallOrg


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _subnets_url(org: SmallOrg) -> str:
    return f"/v1/workspaces/{org.ws_id}/environment/subnets"


def _subnet(org: SmallOrg, cidr: str, **fields: Any) -> Any:
    return org.lead.ok("post", _subnets_url(org), json={"cidr": cidr, **fields})


def _system(org: SmallOrg, label: str, ip: str | None = None) -> Any:
    identifiers = [{"type": "ip", "value": ip}] if ip else []
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": label, "identifiers": identifiers})


def _hub(org: SmallOrg, system_id: str) -> Any:
    return org.lead.ok("get", f"/v1/systems/{system_id}")


# ---- the API: band, and the old is_blue flag ------------------------------------------------


@pytest.mark.parametrize(("band", "is_blue"), [("red", False), ("grey", False), ("blue", True)])
def test_a_subnet_answers_with_its_band_and_the_old_flag(org, band, is_blue):
    created = _subnet(org, "10.9.0.0/24", band=band)

    listed = org.lead.ok("get", _subnets_url(org))

    assert (created["band"], created["is_blue"]) == (band, is_blue)
    assert [(s["band"], s["is_blue"]) for s in listed] == [(band, is_blue)]


def test_a_subnet_sent_without_a_space_is_blue(org):
    created = _subnet(org, "10.9.0.0/24")

    assert (created["band"], created["is_blue"]) == ("blue", True)


@pytest.mark.parametrize(("is_blue", "band"), [(True, "blue"), (False, "grey")])
def test_a_subnet_sent_with_only_the_old_flag_is_blue_or_grey(org, is_blue, band):
    created = _subnet(org, "10.9.0.0/24", is_blue=is_blue)

    assert created["band"] == band


@pytest.mark.parametrize(
    ("band", "is_blue", "saved"),
    [
        ("red", True, "blue"),
        ("grey", True, "blue"),
        ("blue", False, "grey"),
        ("red", False, "red"),
        ("grey", False, "grey"),
        ("blue", True, "blue"),
    ],
    ids=["red-made-blue", "grey-made-blue", "blue-made-grey", "red-kept", "grey-kept", "blue-kept"],
)
def test_an_edit_with_only_the_old_flag_moves_the_subnet_only_when_it_disagrees(org, band, is_blue, saved):
    created = _subnet(org, "10.9.0.0/24", band=band)

    edited = org.lead.ok("patch", f"{_subnets_url(org)}/{created['id']}", json={"is_blue": is_blue})

    assert edited["band"] == saved


@pytest.mark.regression
def test_an_old_client_renaming_a_red_subnet_keeps_it_red(org):
    """Regression: a client written before `band` sends the fields it knows, `is_blue: false` for a
    red subnet among them, and renaming the subnet that way turned it grey."""
    created = _subnet(org, "203.0.113.0/24", band="red")
    old_row = {k: created[k] for k in ("cidr", "name", "is_blue", "notes")}

    edited = org.lead.ok("patch", f"{_subnets_url(org)}/{created['id']}", json={**old_row, "name": "C2"})

    assert (edited["band"], edited["name"]) == ("red", "C2")


def test_a_subnet_sent_back_as_it_was_read_keeps_its_band(org):
    created = _subnet(org, "203.0.113.0/24", band="red")

    edited = org.lead.ok("patch", f"{_subnets_url(org)}/{created['id']}", json={**created, "name": "C2"})

    assert (edited["band"], edited["name"]) == ("red", "C2")


def test_a_row_read_back_with_its_band_changed_and_the_old_flag_left_in_saves_the_new_band(org):
    """`is_blue` is read-only in responses: a request that sends a band ignores it."""
    created = _subnet(org, "10.9.0.0/24", band="blue")

    edited = org.lead.ok("patch", f"{_subnets_url(org)}/{created['id']}", json={**created, "band": "red"})

    assert (edited["band"], edited["is_blue"]) == ("red", False)


@pytest.mark.parametrize(("band", "is_blue"), [("blue", False), ("grey", True), ("red", True)])
def test_a_new_subnet_takes_the_band_it_is_sent_whatever_the_old_flag_says(org, band, is_blue):
    created = _subnet(org, "10.9.0.0/24", band=band, is_blue=is_blue)

    assert created["band"] == band


@pytest.mark.parametrize("band", ["purple", "Blue", "", None, True])
def test_a_band_that_is_not_a_space_is_refused(org, band):
    r = org.lead.post(_subnets_url(org), json={"cidr": "10.9.0.0/24", "band": band})

    assert r.status_code == 422
    assert [e["loc"] for e in r.json()["detail"]] == [["body", "band"]]
    assert not org.lead.ok("get", _subnets_url(org))


# ---- the band rule: a system in a subnet takes its band -------------------------------------


@pytest.mark.parametrize("band", ["red", "grey", "blue"])
def test_a_subnet_puts_the_systems_in_it_in_its_space(org, band):
    inside, outside = _system(org, "C2-1", "203.0.113.5"), _system(org, "C2-2", "203.0.114.5")

    subnet = _subnet(org, "203.0.113.0/24", band=band)

    assert (_hub(org, inside["id"])["band"], _hub(org, inside["id"])["subnet_id"]) == (band, subnet["id"])
    assert (_hub(org, outside["id"])["band"], _hub(org, outside["id"])["subnet_id"]) == ("grey", None)


def test_moving_a_subnet_to_red_space_turns_its_systems_red(org):
    dc = _system(org, "DC-9", "10.9.0.10")
    subnet = _subnet(org, "10.9.0.0/24")

    org.lead.ok("patch", f"{_subnets_url(org)}/{subnet['id']}", json={"band": "red"})

    assert _hub(org, dc["id"])["band"] == "red"


def test_a_band_set_by_hand_stays_inside_a_red_subnet(org):
    kept, follows = _system(org, "JUMP-1", "10.9.0.10"), _system(org, "JUMP-2", "10.9.0.11")
    org.lead.ok("patch", f"/v1/systems/{kept['id']}", json={"band": "grey"})

    red = _subnet(org, "10.9.0.0/24", band="red")

    hub = _hub(org, kept["id"])
    assert (hub["band"], hub["band_locked"], hub["subnet_id"]) == ("grey", True, red["id"])
    assert _hub(org, follows["id"])["band"] == "red"


def test_a_band_set_by_hand_made_automatic_takes_its_red_subnets_band(org):
    box = _system(org, "JUMP-1", "10.9.0.10")
    org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"band": "blue"})
    _subnet(org, "10.9.0.0/24", band="red")

    out = org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"band_locked": False})

    assert (out["band"], out["band_locked"]) == ("red", False)


def test_a_system_a_person_puts_in_a_red_subnet_turns_red_and_stays_red(org):
    red = _subnet(org, "203.0.113.0/24", band="red")
    box = _system(org, "C2-BOX")  # no address: blue by its name

    put = org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"subnet_id": red["id"]})
    _subnet(org, "10.9.0.0/24")  # any subnet change re-bands the workspace

    assert (put["band"], put["band_locked"]) == ("red", False)
    assert (_hub(org, box["id"])["band"], _hub(org, box["id"])["subnet_id"]) == ("red", red["id"])


def test_a_system_with_a_hand_set_band_put_in_a_red_subnet_keeps_its_band(org):
    red = _subnet(org, "203.0.113.0/24", band="red")
    box = _system(org, "C2-BOX")
    org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"band": "grey"})

    put = org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"subnet_id": red["id"]})

    assert (put["band"], put["subnet_id"]) == ("grey", red["id"])


def _merge(org: SmallOrg, survivor_id: str, other_id: str) -> Any:
    return org.lead.ok("post", f"/v1/systems/{survivor_id}/merge", json={"system_ids": [other_id]})


@pytest.mark.regression
def test_a_system_put_in_a_wider_subnet_stays_in_the_more_specific_one_holding_its_address(org):
    """Regression: a system a person put in a subnet took that subnet's band, though a more specific
    subnet held its address; the next re-band moved it back there and changed its band again."""
    site = _subnet(org, "10.9.0.0/16", band="blue")
    c2 = _subnet(org, "10.9.0.0/24", band="red")
    box = _system(org, "JUMP-1", "10.9.0.10")

    put = org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"subnet_id": site["id"]})
    _subnet(org, "10.8.0.0/24")  # any subnet change re-bands the workspace

    assert (put["band"], put["subnet_id"]) == ("red", c2["id"])
    assert (_hub(org, box["id"])["band"], _hub(org, box["id"])["subnet_id"]) == ("red", c2["id"])


@pytest.mark.regression
def test_a_system_a_blue_system_was_merged_into_stays_blue_when_a_person_puts_it_in_a_red_subnet(org):
    """Regression: putting such a system in a red subnet by hand turned it red, and the next re-band
    turned it blue again (SPEC 4.5: a survivor a blue system was merged into stays blue)."""
    red = _subnet(org, "203.0.113.0/24", band="red")
    box, alias = _system(org, "C2-BOX"), _system(org, "C2-BOX-OLD")  # no addresses: blue by name
    _merge(org, box["id"], alias["id"])

    put = org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"subnet_id": red["id"]})
    _subnet(org, "10.8.0.0/24")  # any subnet change re-bands the workspace

    assert (put["band"], put["subnet_id"]) == ("blue", red["id"])
    assert (_hub(org, box["id"])["band"], _hub(org, box["id"])["subnet_id"]) == ("blue", red["id"])


def test_a_survivor_a_blue_system_was_merged_into_stays_blue_in_a_red_subnet(org):
    red = _subnet(org, "203.0.113.0/24", band="red")
    c2, web = _system(org, "C2-1", "203.0.113.5"), _system(org, "WEB-PUB-01")
    _merge(org, c2["id"], web["id"])

    _subnet(org, "10.8.0.0/24")  # any subnet change re-bands the workspace

    assert (_hub(org, c2["id"])["band"], _hub(org, c2["id"])["subnet_id"]) == ("blue", red["id"])


@pytest.mark.regression
def test_a_system_a_person_takes_out_of_a_red_subnet_leaves_its_space_at_once(org):
    """Regression: a system taken out of the red subnet a person had put it in stayed red, though it
    was in no subnet, until an unrelated subnet change re-banded the workspace and turned it blue."""
    red = _subnet(org, "203.0.113.0/24", band="red")
    box = _system(org, "C2-BOX")  # no address: blue by its name
    org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"subnet_id": red["id"]})

    out = org.lead.ok("patch", f"/v1/systems/{box['id']}", json={"subnet_id": None})

    assert (out["band"], out["subnet_id"]) == ("blue", None)


def test_a_system_cannot_be_taken_out_of_the_subnet_that_holds_its_address(org):
    red = _subnet(org, "203.0.113.0/24", band="red")
    c2 = _system(org, "C2-1", "203.0.113.5")

    out = org.lead.ok("patch", f"/v1/systems/{c2['id']}", json={"subnet_id": None})

    assert (out["band"], out["subnet_id"]) == ("red", red["id"])


# ---- the map: systems sit in their subnet's tile, in their own band's column -------------------


def _nodes(org: SmallOrg) -> dict[str, Any]:
    return {n["label"]: n for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"]}


def test_the_map_carries_each_subnets_band(org):
    _subnet(org, "203.0.113.0/24", name="C2", band="red")

    subnets = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["subnets"]

    assert [(s["name"], s["band"], s["is_blue"]) for s in subnets] == [("C2", "red", False)]


def test_a_red_subnets_systems_sit_together_in_the_red_column(org):
    _subnet(org, "203.0.113.0/24", name="C2", band="red")
    for i in range(3):
        _system(org, f"C2-{i}", f"203.0.113.{i + 1}")
    _system(org, "A-LONE", "198.51.100.1")
    org.lead.ok("patch", f"/v1/systems/{_nodes(org)['A-LONE']['id']}", json={"band": "red"})

    nodes = _nodes(org)

    tile = [nodes[f"C2-{i}"] for i in range(3)]
    assert all(n["band"] == "red" and n["x"] < 0.31 for n in [*tile, nodes["A-LONE"]])
    assert max(n["y"] for n in tile) < nodes["A-LONE"]["y"]  # the tile first, systems in no subnet after
