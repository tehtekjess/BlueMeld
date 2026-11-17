"""The signed-in caller (`/v1/me`): who they are, as a sign-in returns it, and their own preferences."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, StrictBool
from sqlalchemy.orm import Session

from ..db import get_db
from .me import MeOut, me_dict, save_preferences
from .principal import Principal, current_principal, require_user, writable_when_archived

router = APIRouter(prefix="/v1", tags=["auth"])


@router.get("/me")
def me(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> MeOut:
    """The signed-in caller: identity, organization, roles, workspaces and apps."""
    return me_dict(db, p)


class PreferencesIn(BaseModel):
    """The caller's own preferences to change; a missing one is left as it is."""

    # true or false only: "yes" or 1 is refused rather than read as a choice
    show_advanced_tools: StrictBool | None = None


@router.patch("/me")
@writable_when_archived
def update_me(body: PreferencesIn, p: Principal = Depends(require_user), db: Session = Depends(get_db)) -> MeOut:
    """Save the caller's own preferences, which follow them to every browser; returns the caller as
    `/me` does. For people only: a service account gets 403."""
    save_preferences(db, p, show_advanced_tools=body.show_advanced_tools)
    db.commit()
    return me_dict(db, p)
