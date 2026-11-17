"""Who has a board open, and which card they are on.

Presence is kept in this process's memory, from the heartbeats the board page sends; someone whose
last heartbeat is older than `PRESENCE_TTL_SECONDS` has left. Card-level locking lives on cards.
"""

from __future__ import annotations

import threading
import time
from typing import Final

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and presence is returned by
# routes.
from typing_extensions import TypedDict

from ..core.principal import Principal

PRESENCE_TTL_SECONDS: Final = 25


class Presence(TypedDict):
    """Someone with the board open."""

    user_id: str
    name: str
    card_id: str | None
    at: float  # time.time() of the last heartbeat


_rooms: dict[str, dict[str, Presence]] = {}
_rooms_lock = threading.Lock()


def heartbeat(inv_id: str, p: Principal, card_id: str | None) -> tuple[list[Presence], bool]:
    """Record that `p` has the board open, on `card_id`, and forget whoever has left.

    Returns:
        Everyone on the board now, and whether that changed (someone came, left, or moved card).
    """
    now = time.time()
    with _rooms_lock:
        room = _rooms.setdefault(inv_id, {})
        mine = room.get(p.id)
        changed = (mine["card_id"] if mine else None) != card_id or p.id not in room
        room[p.id] = {"user_id": p.id, "name": p.name, "card_id": card_id, "at": now}
        for uid in [u for u, v in room.items() if now - v["at"] > PRESENCE_TTL_SECONDS]:
            room.pop(uid)
            changed = True
        return list(room.values()), changed


def present(inv_id: str) -> list[Presence]:
    """Everyone whose last heartbeat on the board is recent enough."""
    now = time.time()
    with _rooms_lock:
        return [v for v in _rooms.get(inv_id, {}).values() if now - v["at"] <= PRESENCE_TTL_SECONDS]
