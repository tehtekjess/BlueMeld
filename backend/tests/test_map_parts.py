"""Reading a big diagram in parts (agents/map_parts.py): the outline the model gives, and the parts it is
split into."""

from __future__ import annotations

import pytest

from bluemeld.agents.map_parts import Area, Outline, read_outline, split_into_parts

pytestmark = pytest.mark.unit


def _area(name: str, hosts: int = 5) -> Area:
    return Area(name, "", hosts)


def _names(parts: list[list[Area]]) -> list[list[str]]:
    return [[a.name for a in part] for part in parts]


# ---- the outline ----------------------------------------------------------------------------


def test_outline_keeps_each_areas_name_cidr_and_count():
    answer = {"areas": [{"name": " Servers ", "cidr": " 10.20.0.0/24 ", "hosts": 12}], "hosts_outside": 2}

    outline = read_outline(answer)

    assert outline == Outline((Area("Servers", "10.20.0.0/24", 12),), 2)


@pytest.mark.parametrize("given, counted", [(12.7, 12), (-3, 0), (True, 0), ("12", 0), (None, 0)])
def test_a_count_is_a_whole_number_of_at_least_0(given, counted):
    outline = read_outline({"areas": [], "hosts_outside": given})

    assert outline.outside == counted


def test_an_outline_counts_the_hosts_in_its_areas_and_outside_them():
    assert Outline((_area("a", 3), _area("b", 4)), 2).hosts == 9


@pytest.mark.parametrize(
    "area, label",
    [
        (Area("Servers", "10.20.0.0/24", 3), "Servers (10.20.0.0/24)"),
        (Area("", "10.20.0.0/24", 3), "(10.20.0.0/24)"),
        (Area("unnamed box, top left", "", 3), "unnamed box, top left"),
        (Area("", "", 3), "an unnamed area"),
    ],
)
def test_a_prompt_names_an_area_by_its_name_and_cidr(area, label):
    assert area.label() == label


# ---- parts ----------------------------------------------------------------------------------


def test_areas_are_joined_into_parts_of_at_most_the_hosts_a_part_holds():
    areas = [_area("a", 30), _area("b", 30), _area("c", 1)]

    assert _names(split_into_parts(areas, most=60)) == [["a", "b"], ["c"]]


def test_an_area_with_more_hosts_than_a_part_holds_is_a_part_of_its_own():
    areas = [_area("a", 10), _area("b", 100), _area("c", 10)]

    assert _names(split_into_parts(areas, most=60)) == [["a"], ["b"], ["c"]]
