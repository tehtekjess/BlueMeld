"""Types of the fields the plan's requests carry."""

from __future__ import annotations

from typing import Annotated

from pydantic import Field

# The id of a row or a person, as a request's body names it.
RowId = Annotated[str, Field(min_length=1)]
