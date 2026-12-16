"""The actor replay across the COP (shared network): each team's timeline items are mapped from
team systems to their COP systems, without naming the team, and compiled into keyframes."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from sqlalchemy.orm import Session

from ..core.models import Organization
from ..reports.keyframes import Item, compile_keyframes
from .containment import team_to_cop
from .picture import cop_nodes

CLUSTER_WINDOW_SETTING: Final = "replay_cluster_window_s"


def _cop_id(cop_of: Mapping[str, str], system_id: str | None) -> str | None:
    return cop_of.get(system_id or "")


def _on_cop(it: Item, cop_of: Mapping[str, str]) -> dict[str, Any]:
    """A timeline item drawn on COP systems; the COP never names the team."""
    m = dict(it)
    m["source_system_id"] = _cop_id(cop_of, it.get("source_system_id"))
    m["target_system_id"] = _cop_id(cop_of, it.get("target_system_id"))
    m["affected_system_ids"] = [cop_of[a] for a in it.get("affected_system_ids") or [] if a in cop_of]
    m.pop("investigation_id", None)
    return m


def cop_keyframes(
    db: Session,
    org: Organization,
    items: Sequence[Item],
    *,
    scope: Mapping[str, str | None],
    tlp: str | None = None,
) -> dict[str, Any] | None:
    """Actor replay across the COP: team systems map to their COP systems. None when the COP has
    no systems to draw on."""
    picture = cop_nodes(db, org.id)
    if not picture["nodes"]:
        return None
    cop_of = team_to_cop(db, {ws_id for it in items if (ws_id := it.get("workspace_id"))})
    return compile_keyframes(
        {**picture, "canonical": {}},
        [_on_cop(it, cop_of) for it in items],
        scope,
        tlp=tlp,
        cluster_window_s=org.setting(CLUSTER_WINDOW_SETTING),
    )
