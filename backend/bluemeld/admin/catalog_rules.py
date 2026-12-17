"""Changing the action catalog (SPEC 3.9): what a catalog action may hold, and saving the whole
catalog. `routes/catalog.py` saves an admin's edit with it, and a firm kit's import
(`incident/kit_import.py`) saves the kit's catalog the same way."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final

from fastapi import HTTPException
from pydantic import BaseModel, StrictBool
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..actions import service as actions_service
from ..actions.models import ActionType
from ..core.principal import DEFAULT_EXECUTOR_GROUP, Principal
from ..observables import taxonomy as tx
from .access import slugify

# A target kind that is no observable type: a whole network range.
SUBNET_TARGET: Final = "subnet"
# The words an action that cuts its target off the network goes by, and those of one that undoes it or
# is about a message or a file. Read only for a new action that doesn't say whether it does (a kit or a
# script from before `contains_target`).
_CUTS_OFF: Final = re.compile(r"isolat|contain(?!er)|quarantin", re.I)
_CUTS_NOTHING_OFF: Final = re.compile(
    r"releas|lift|remov|restor|reconnect|undo|(?<![a-z])end[ _]|un-?(isolat|contain|quarantin)"
    r"|mail|message|attachment|file",
    re.I,
)


class ActionTypeIn(BaseModel):
    """One catalog action. A field of the wrong JSON type is refused with 422 (FastAPI's field
    list); a missing key is made from the label."""

    key: str | None = None
    label: str
    platform: str | None = None
    executor_group: str | None = None
    target_kind: str | None = None  # an observable type, `subnet`, or empty (any target); see `_target_kind`
    enabled: StrictBool = True
    needs_customer_approval: StrictBool = False
    contains_target: StrictBool | None = None  # left out: see `_contains_target`


def _target_kind(item: ActionTypeIn, org_id: str) -> str:
    """The action's target kind: an observable type the organization knows (its free-text target
    is read as one), a subnet, or empty for any target (SPEC 3.9).

    Raises:
        HTTPException: 422 for any other kind ("printer", another organization's custom type).
    """
    kind = (item.target_kind or "").strip()
    if kind and kind != SUBNET_TARGET and kind not in tx.types(org_id):
        raise HTTPException(422, f"{kind} is not a target kind: pick an observable type, subnet, or none")
    return kind


def _action_key(item: ActionTypeIn) -> str:
    """The item's key, or one made from its label: lower case with underscores."""
    return slugify(item.key or item.label).replace("-", "_")


def _contains_target(a: ActionType, item: ActionTypeIn) -> bool:
    """Whether carrying the action out cuts its target off. Left out, a saved action keeps its own
    answer, and a new one is read from its name (isolate, contain, quarantine)."""
    if item.contains_target is not None:
        return item.contains_target
    return (
        a.contains_target
        if a.id
        else _name_contains(f"{item.key or ''} {item.label}", (item.target_kind or "").strip())
    )


def _name_contains(name: str, target_kind: str) -> bool:
    """Whether an action of this name cuts its target off: one that isolates, contains or quarantines a
    system, a subnet or any target."""
    on_systems = target_kind in ("", SUBNET_TARGET) or tx.identifies_system(target_kind)
    return on_systems and bool(_CUTS_OFF.search(name)) and not _CUTS_NOTHING_OFF.search(name)


def _fill(a: ActionType, item: ActionTypeIn) -> None:
    a.label = item.label.strip()
    a.platform = (item.platform or "").strip()
    a.executor_group = (item.executor_group or "").strip() or DEFAULT_EXECUTOR_GROUP
    a.target_kind = _target_kind(item, a.org_id)
    a.enabled = item.enabled
    a.needs_customer_approval = item.needs_customer_approval
    a.contains_target = _contains_target(a, item)


def _save_action(db: Session, p: Principal, a: ActionType, item: ActionTypeIn) -> int:
    """Save one catalog action. Renaming its executor group moves its requests still to be carried
    out to the new name (SPEC 3.9); returns how many moved."""
    old_group = a.executor_group if a.id else None  # a saved action's group (a new one has no id yet)
    _fill(a, item)
    db.add(a)
    if old_group is None or old_group == a.executor_group:
        return 0
    return actions_service.reroute_open_requests(db, p, a, old_group=old_group)


def replace_catalog(db: Session, p: Principal, items: Sequence[ActionTypeIn]) -> tuple[list[str], int]:
    """Make `items` the organization's action catalog: actions are matched by key, and one left out
    is disabled rather than deleted, because requests refer to it. Renaming an action's executor
    group moves its requests still to be carried out to the new name. The caller audits and commits.

    Returns:
        The catalog's keys, and how many requests moved to another executor group.

    Raises:
        HTTPException: 422 for an action without a key or label, two actions with one key, or a
            target kind the organization doesn't know.
    """
    existing = {a.key: a for a in db.scalars(select(ActionType).where(ActionType.org_id == p.org_id)).all()}
    keys: list[str] = []
    rerouted = 0
    for it in items:
        key = _action_key(it)
        if not key or not it.label.strip():
            raise HTTPException(422, "Each action needs a key and a label")
        if key in keys:
            # e.g. two new rows whose labels slug alike; upserting both would silently merge them
            raise HTTPException(422, f"Two actions would share the key {key}; give one of them its own key")
        keys.append(key)
        rerouted += _save_action(db, p, existing.get(key) or ActionType(org_id=p.org_id, key=key), it)
    for k, a in existing.items():
        if k not in keys:
            a.enabled = False  # requests reference action types; disable instead of deleting
    return keys, rerouted
