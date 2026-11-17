"""Connected groups on the link chart: boards joined through drawn observables, relations between
them, and links people set. A group of two or more boards is a candidate campaign; a named
campaign follows the group that shares most of its boards."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from typing import Final

from .models import Campaign, CampaignStatus
from .scope import ChartScope
from .shapes import ChartGroup

# An unnamed group's id: this prefix and its first board's id.
GROUP_ID_PREFIX: Final = "grp:"
MIN_GROUP_BOARDS: Final = 2


def _find(parent: dict[str, str], x: str) -> str:
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


def connected_groups(scope: ChartScope, shown: Iterable[str], pairs: Iterable[tuple[str, str]]) -> list[ChartGroup]:
    """The groups of two or more boards that `pairs` (board or observable ids) connect.

    Boards in a group are in board-number order and its observables in id order; the groups are
    in the order of their first boards. A group's `campaign_id`, `also`, `id` and `closed` are
    filled in by `attach_campaigns`.
    """
    groups: list[ChartGroup] = []
    for members in _components(scope, shown, pairs):
        boards = sorted((m for m in members if m in scope.by_id), key=lambda i: scope.by_id[i].number)
        if len(boards) >= MIN_GROUP_BOARDS:
            groups.append(_group(boards, sorted(m for m in members if m not in scope.by_id)))
    return sorted(groups, key=lambda g: scope.by_id[g["board_ids"][0]].number)


def _components(scope: ChartScope, shown: Iterable[str], pairs: Iterable[tuple[str, str]]) -> list[list[str]]:
    """The connected components of boards and drawn observables (union-find), in board order."""
    parent = {i: i for i in scope.board_ids}
    parent.update({oid: oid for oid in shown})
    for a, b in pairs:
        parent[_find(parent, a)] = _find(parent, b)
    components: dict[str, list[str]] = defaultdict(list)
    for nid in parent:
        components[_find(parent, nid)].append(nid)
    return list(components.values())


def _group(board_ids: list[str], observable_ids: list[str]) -> ChartGroup:
    return {
        "board_ids": board_ids,
        "observable_ids": observable_ids,
        # set by attach_campaigns
        "campaign_id": None,
        "also": [],
        "id": "",
        "closed": False,
        "new_since_closed": [],
    }


def assign_campaigns(groups: list[ChartGroup], campaigns: Sequence[Campaign]) -> None:
    """Attach each connected group to the campaign that shares the most boards with it (the
    oldest wins a tie); other campaigns that now fall in the same group are listed as `also`.
    A campaign sharing as many boards with two groups follows the first (the groups are in board
    order). A campaign that shares no board with any group keeps its last membership but isn't
    drawn."""
    scored: list[tuple[int, int, Campaign]] = []
    for c in campaigns:
        best, best_n = _best_group(set(c.board_ids or []), groups)
        if best is not None:
            scored.append((best, best_n, c))
    for g in groups:
        g["campaign_id"] = None
        g["also"] = []
    for idx, _, c in sorted(scored, key=lambda s: (-s[1], s[2].created_at, s[2].id)):
        if groups[idx]["campaign_id"] is None:
            groups[idx]["campaign_id"] = c.id
        else:
            groups[idx]["also"].append(c.id)


def _best_group(members: set[str], groups: Sequence[ChartGroup]) -> tuple[int | None, int]:
    """The index of the first group sharing the most of `members`, and how many it shares."""
    best: int | None = None
    best_n = 0
    for idx, g in enumerate(groups):
        n = len(members & set(g["board_ids"]))
        if n > best_n:
            best, best_n = idx, n
    return best, best_n


def attach_campaigns(scope: ChartScope, groups: list[ChartGroup], campaigns: Sequence[Campaign]) -> None:
    """Name each group after its campaign (or its first board), and mark the groups whose
    campaign was closed by the chart's moment, with the boards that joined since."""
    assign_campaigns(groups, campaigns)
    by_id: Mapping[str, Campaign] = {c.id: c for c in campaigns}
    for g in groups:
        g["id"] = g["campaign_id"] or GROUP_ID_PREFIX + g["board_ids"][0]
        c = by_id.get(g["campaign_id"] or "")
        if c is not None and _closed_by(c, scope):
            _mark_closed(g, c)


def _closed_by(c: Campaign, scope: ChartScope) -> bool:
    """Whether the campaign was closed at the chart's moment."""
    return c.status == CampaignStatus.CLOSED and scope.existed(c.closed_at)


def _mark_closed(g: ChartGroup, c: Campaign) -> None:
    """The group's campaign is closed; boards that joined since show as new activity."""
    members = set(c.board_ids or [])
    g["closed"] = True
    g["new_since_closed"] = [b for b in g["board_ids"] if b not in members]
