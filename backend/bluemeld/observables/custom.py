"""Custom observable types: names people give values the built-in taxonomy has no type for
(a mutex, a named pipe, a beacon config field).

They belong to the organization, so every team and Intel tag with one vocabulary and the same
name yields the same key everywhere in it. Another organization never sees them: two may each
have an `x_mutex`, with labels of their own. Anyone who tags can name one from the tag menu; an
admin can rename one or delete one nothing uses. `taxonomy.types(org_id)` sees an organization's
types through `custom_registry`, which `load` keeps in step with the table.
"""

from __future__ import annotations

import re
from collections import Counter
from typing import Final

from fastapi import HTTPException
from sqlalchemy import ColumnElement, Select
from sqlalchemy import delete as sa_delete
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from typing_extensions import NotRequired, TypedDict

from ..actions.models import ActionType
from ..boards.models import Event, Investigation
from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal
from ..serialize import iso
from ..ttp.models import TTPReportObservable, TTPTemplate
from ..ttp.templates import BASE_KEY
from . import custom_registry
from . import taxonomy as tx
from .models import CustomObservableType, InvestigationObservable, IocState, Observable

PREFIX: Final = custom_registry.PREFIX
# IOC states that keep a value of a custom type in use (it waits in, or passed, the IOC queue).
IOC_STATES_IN_USE: Final = (IocState.YES, IocState.CANDIDATE)
MIN_LABEL_CHARS: Final = 2
MAX_LABEL_CHARS: Final = 60  # CustomObservableType.label is wider; the menu shows about this much
MAX_KEY_CHARS: Final = 20  # CustomObservableType.key
# How many of the catalog actions and templates naming a type a refused delete names.
SETUP_NAMES_SHOWN: Final = 3


class CustomTypeOut(TypedDict):
    """A custom type as the API returns it; `uses` only for admins."""

    key: str
    label: str
    created_at: str
    uses: NotRequired[int]


class BuiltinMatch(TypedDict):
    """The built-in type (and subtype, when it has one) a proposed name already belongs to."""

    type: str
    subtype: str | None
    label: str


def load(db: Session) -> None:
    """Make `taxonomy.types(org_id)` know every organization's custom types in the database."""
    custom_registry.replace(
        db.execute(
            select(CustomObservableType.org_id, CustomObservableType.key, CustomObservableType.label).order_by(
                CustomObservableType.created_at, CustomObservableType.id
            )
        )
        .tuples()
        .all()
    )


def is_custom(type_: str) -> bool:
    """Whether a type key names a custom type rather than a built-in one."""
    return custom_registry.is_custom(type_)


def for_org(db: Session, org_id: str) -> list[CustomObservableType]:
    """The organization's custom types, by name."""
    return list(
        db.scalars(
            select(CustomObservableType)
            .where(CustomObservableType.org_id == org_id)
            .order_by(func.lower(CustomObservableType.label))
        ).all()
    )


def get(db: Session, org_id: str, key: str) -> CustomObservableType | None:
    """The organization's custom type with this key, if there is one."""
    return db.scalar(
        select(CustomObservableType).where(CustomObservableType.org_id == org_id, CustomObservableType.key == key)
    )


def require_known(db: Session, ws_id: str, type_: str) -> str | None:
    """A custom type must be one the workspace's organization named (422 otherwise). Returns that
    organization's id for a custom type, so its types can be checked; None for a built-in one."""
    if not is_custom(type_):
        return None
    org_id = db.scalar(select(Workspace.org_id).where(Workspace.id == ws_id))
    if not org_id or not get(db, org_id, type_):
        raise HTTPException(422, f"{type_} is not an observable type in this organization")
    if type_ not in tx.types(org_id):
        load(db)  # named by another process (a worker run on its own) since this one last loaded
    return org_id


def _org_obs(org_id: str, *where: ColumnElement[bool]) -> Select[tuple[str]]:
    return (
        select(Observable.id)
        .join(Workspace, Workspace.id == Observable.workspace_id)
        .where(Workspace.org_id == org_id, *where)
    )


def uses(db: Session, org_id: str) -> dict[str, int]:
    """Observables of each custom type still in use: on a board, flagged as an IOC, or cited by a
    TTP report or an event (which deleting the type would strip of them)."""
    custom_obs = dict(
        db.execute(
            select(Observable.id, Observable.type).where(
                Observable.id.in_(_org_obs(org_id, Observable.type.startswith(PREFIX, autoescape=True)))
            )
        )
        .tuples()
        .all()
    )
    ids = list(custom_obs)
    if not ids:
        return {}
    used = set(db.scalars(select(Observable.id).where(Observable.id.in_(ids), Observable.ioc.in_(IOC_STATES_IN_USE))))
    for column in (
        InvestigationObservable.observable_id,
        TTPReportObservable.observable_id,
        Event.principal_observable_id,
    ):
        used |= {i for i in db.scalars(select(column).where(column.in_(ids))) if i}
    if rest := set(ids) - used:
        # Events keep their other observables in a JSON list, which databases search differently.
        events = select(Event.observable_ids).join(Investigation, Investigation.id == Event.investigation_id)
        for cited in db.scalars(events.where(Investigation.org_id == org_id)):
            used |= rest & set(cited or [])
    return dict(Counter(custom_obs[i] for i in used))


def ser(t: CustomObservableType, n: int | None = None) -> CustomTypeOut:
    """A custom type for the API; `n` (its uses) only for admins."""
    out: CustomTypeOut = {"key": t.key, "label": t.label, "created_at": iso(t.created_at)}
    if n is not None:
        out["uses"] = n
    return out


def clean_label(label: str) -> str:
    """A proposed name with its whitespace collapsed; 422 when it is too short or too long, or has
    no letter or digit (of any script)."""
    s = re.sub(r"\s+", " ", (label or "").strip())
    if len(s) < MIN_LABEL_CHARS or not re.search(r"[^\W_]", s):
        raise HTTPException(422, "Name the type (at least two characters)")
    if len(s) > MAX_LABEL_CHARS:
        raise HTTPException(422, f"Keep the name under {MAX_LABEL_CHARS} characters")
    return s


def builtin_match(label: str) -> BuiltinMatch | None:
    """The built-in type or subtype already called this, if any."""
    want = label.lower()
    for t in tx.taxonomy()["types"]:
        for st in t["subtypes"]:
            if st["label"].lower() == want:
                return {"type": t["key"], "subtype": st["key"], "label": st["label"]}
        if t["label"].lower() == want:
            return {
                "type": t["key"],
                "subtype": t["subtypes"][0]["key"] if len(t["subtypes"]) == 1 else None,
                "label": t["label"],
            }
    return None


def _key_for(db: Session, org_id: str, label: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_") or "type"
    base = (PREFIX + slug)[:MAX_KEY_CHARS].rstrip("_")
    key, n = base, 2
    while get(db, org_id, key):
        suffix = f"_{n}"
        key, n = base[: MAX_KEY_CHARS - len(suffix)].rstrip("_") + suffix, n + 1
    return key


def create(db: Session, p: Principal, label: str) -> tuple[CustomObservableType, bool]:
    """The type named `label`: an existing one with that name, or a new one. (type, created)"""
    label = clean_label(label)
    hit = builtin_match(label)
    if hit:
        raise HTTPException(409, {"message": f"There is already a type called {hit['label']}", "builtin": hit})
    same = db.scalar(
        select(CustomObservableType).where(
            CustomObservableType.org_id == p.org_id, func.lower(CustomObservableType.label) == label.lower()
        )
    )
    if same:
        return same, False
    t = CustomObservableType(
        org_id=p.org_id, key=_key_for(db, p.org_id, label), label=label, created_by=p.id if p.is_user else None
    )
    db.add(t)
    db.flush()
    audit(db, p, "observable_type.created", target_type="observable_type", target_id=t.key, label=label)
    load(db)
    return t, True


def rename(db: Session, p: Principal, key: str, label: str) -> CustomObservableType:
    """Rename a custom type; its key, and so every observable of it, stays the same.

    Raises:
        HTTPException: 404 for an unknown key; 409 when a built-in or another custom type has the name.
    """
    t = get(db, p.org_id, key)
    if not t:
        raise HTTPException(404, "The observable type was not found")
    label = clean_label(label)
    hit = builtin_match(label)
    if hit:
        raise HTTPException(409, {"message": f"There is already a type called {hit['label']}", "builtin": hit})
    other = db.scalar(
        select(CustomObservableType).where(
            CustomObservableType.org_id == p.org_id,
            func.lower(CustomObservableType.label) == label.lower(),
            CustomObservableType.id != t.id,
        )
    )
    if other:
        raise HTTPException(409, {"message": f"There is already a type called {other.label}"})
    audit(db, p, "observable_type.renamed", target_type="observable_type", target_id=t.key, before=t.label, after=label)
    t.label = label
    db.flush()
    load(db)
    return t


def _setup_naming(db: Session, org_id: str, key: str) -> list[str]:
    """What in the organization's setup names the type: catalog actions that target it (disabled
    ones too, which can be enabled again) and TTP template levels with a field of it."""
    actions = db.scalars(
        select(ActionType.label)
        .where(ActionType.org_id == org_id, ActionType.target_kind == key)
        .order_by(ActionType.label)
    ).all()
    levels = sorted(
        t.attack_id or BASE_KEY
        for t in db.scalars(select(TTPTemplate).where(TTPTemplate.org_id == org_id)).all()
        if any(key in (f.get("types") or []) for f in t.fields or [])
    )
    return [f"the action {a}" for a in actions] + [f"the TTP template for {lvl}" for lvl in levels]


def delete(db: Session, p: Principal, key: str) -> None:
    """Delete a custom type nothing uses, with what is left of its observables.

    Raises:
        HTTPException: 404 for an unknown key; 409 while observables on boards, flagged as IOCs, or
            cited by TTP reports or events use it, or while catalog actions or TTP templates name it.
    """
    t = get(db, p.org_id, key)
    if not t:
        raise HTTPException(404, "The observable type was not found")
    naming = _setup_naming(db, p.org_id, key)
    if naming:
        names = ", ".join(naming[:SETUP_NAMES_SHOWN]) + ("…" if len(naming) > SETUP_NAMES_SHOWN else "")
        raise HTTPException(409, f"{t.label} is named by {names}; change {'them' if len(naming) > 1 else 'it'} first")
    n = uses(db, p.org_id).get(key, 0)
    if n:
        many = n != 1
        raise HTTPException(
            409,
            f"{n} observable{'s' if many else ''} on boards, in reports or in events {'use' if many else 'uses'} "
            f"{t.label}; retype or remove {'them' if many else 'it'} first",
        )
    # what is left of it is off every board and report, unflagged, and cited by no event
    db.execute(sa_delete(Observable).where(Observable.id.in_(_org_obs(p.org_id, Observable.type == key))))
    audit(db, p, "observable_type.deleted", target_type="observable_type", target_id=t.key, label=t.label)
    db.delete(t)
    db.flush()
    load(db)
