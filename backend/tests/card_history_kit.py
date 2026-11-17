"""What the card edit history tests share (`test_card_history.py`, `test_card_history_readers.py`): a
card's texts, and posting, editing and reading a card through the API in the small organization."""

from __future__ import annotations

from typing import Any, Final

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg

POSTED: Final = "Beacon every 30s from WKS-OPS-11"
EDITED: Final = "Beacon every 60s from WKS-OPS-11"
NOT_FOUND: Final = (404, "The card was not found")


def board(org: SmallOrg) -> str:
    """A new board of the team's, by its lead; its id."""
    return str(new_board(org.lead, org.ws_id, complete=False)["id"])


def posted(c: UserClient, inv: str) -> str:
    """A card as the composer leaves it once finished: posted, and its lock let go; its id."""
    card_id = str(c.ok("post", f"/v1/investigations/{inv}/cards", json={"body": POSTED})["id"])
    c.ok("delete", f"/v1/cards/{card_id}/lock")
    return card_id


def edited(org: SmallOrg, inv: str | None = None) -> str:
    """A card the lead posted on board `inv` (a new one by default) and then edited once; its id."""
    card_id = posted(org.lead, inv or board(org))
    session(org.lead, card_id, EDITED)
    return card_id


def session(c: UserClient, card_id: str, *texts: str) -> None:
    """Open the card in the editor (which takes its lock), autosave each text, and close it."""
    c.ok("post", f"/v1/cards/{card_id}/lock")
    for text in texts:
        c.ok("patch", f"/v1/cards/{card_id}", json={"body": text})
    c.ok("delete", f"/v1/cards/{card_id}/lock")


def earlier(c: UserClient, card_id: str) -> list[str]:
    """The card's earlier texts, newest first."""
    return [r["body"] for r in c.ok("get", f"/v1/cards/{card_id}/revisions")["revisions"]]


def listed(c: UserClient, inv: str, card_id: str) -> Any:
    """The card as the board's stream lists it."""
    return next(card for card in c.ok("get", f"/v1/investigations/{inv}/cards") if card["id"] == card_id)
