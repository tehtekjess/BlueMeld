"""What a request that links investigations and questions, or cites cards, carries (SPEC 2.21): the plan's routes take
it, and so does closing a board."""

from __future__ import annotations

from typing import Annotated, Final

from pydantic import BaseModel, Field

from .links import Change

# The most things a request may add, or remove, at once.
MAX_IDS: Final = 1000
Ids = Annotated[list[Annotated[str, Field(min_length=1)]], Field(max_length=MAX_IDS)]


class PlanLinksIn(BaseModel):
    """What to link, or cite, and what to unlink, by id. What is not named stays as it is, so two people changing the
    same thing at once keep both changes."""

    add: Ids = []
    remove: Ids = []

    def change(self) -> Change:
        """The change it asks for."""
        return Change.of(self.add, self.remove)
