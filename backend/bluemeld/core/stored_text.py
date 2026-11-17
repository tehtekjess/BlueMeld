"""Text the database can't hold, refused before it gets there (SPEC.md 6.1): a value longer than
its column, or text with the NUL character, which PostgreSQL can't store (not even inside JSON).

Every model's insert and update is checked (`register`, from `create_app`), so a value a route
stores without a limit of its own is a 422 that names the field, on SQLite (which would store it)
as on PostgreSQL (which would fail with a server error). A lookup by such a value is caught at the
edge instead (`refused_text`).
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any, Final

from sqlalchemy import String, event, inspect
from sqlalchemy.engine import Connection
from sqlalchemy.exc import DataError
from sqlalchemy.orm import Mapper

from ..db import Base
from .request_errors import InputError

NUL: Final = "\x00"
# What PostgreSQL (psycopg) raises for text it can't take: a value over the column's length, NUL in
# text or in JSON.
REFUSED_TEXT_ERRORS: Final = frozenset({"StringDataRightTruncation", "UntranslatableCharacter"})
NUL_MESSAGE_MARK: Final = "NUL"
REFUSED_TEXT: Final = "The request has text that can't be stored: the NUL character, or a value that is too long"
EVENTS: Final = ("before_insert", "before_update")


def _strings(value: Any) -> Iterator[str]:
    """Every string in a JSON value: itself, or those in its lists and objects (keys too)."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for k, v in value.items():
            yield from _strings(k)
            yield from _strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from _strings(v)


def check_row(mapper: Mapper[Any], target: Any, *, changed_only: bool) -> None:
    """Refuse (InputError, a 422) a value of `target` its column can't hold; with `changed_only`,
    look only at the values that changed.

    Raises:
        InputError: Text longer than its column holds, or with the NUL character.
    """
    state = inspect(target)
    for attr in mapper.column_attrs:
        if changed_only and not state.attrs[attr.key].history.has_changes():
            continue
        value = getattr(target, attr.key, None)
        if any(NUL in s for s in _strings(value)):
            raise InputError(f'The field "{attr.key}" cannot contain the NUL character')
        column_type = attr.columns[0].type
        limit = column_type.length if isinstance(column_type, String) else None
        if isinstance(value, str) and limit is not None and len(value) > limit:
            raise InputError(f'The field "{attr.key}" can have at most {limit} characters')


def _before_insert(mapper: Mapper[Any], _connection: Connection, target: Any) -> None:
    check_row(mapper, target, changed_only=False)


def _before_update(mapper: Mapper[Any], _connection: Connection, target: Any) -> None:
    check_row(mapper, target, changed_only=True)


def register() -> None:
    """Check every model's inserts and updates (once, however often it is called)."""
    for name, listener in zip(EVENTS, (_before_insert, _before_update), strict=True):
        if not event.contains(Base, name, listener):
            event.listen(Base, name, listener, propagate=True)


def refused_text(exc: DataError) -> bool:
    """Whether the database refused text it can't hold (a lookup by text with NUL, say), which
    `check_row` could not see before the statement ran."""
    orig = exc.orig
    return type(orig).__name__ in REFUSED_TEXT_ERRORS or NUL_MESSAGE_MARK in str(orig)
