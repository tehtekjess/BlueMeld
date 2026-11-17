"""Plain-language details for the errors the framework raises before a route runs.

- **A body or parameter of the wrong shape** (FastAPI's 422). The `detail` keeps FastAPI's shape,
  a list of `{type, loc, msg, input, ...}` entries, but each `msg` becomes a sentence that names
  the field: `The field "title" is required`, not `Field required`.
- **An HTTP error Starlette raises with only its status phrase**, such as 405 for a method a path
  does not take. Its `detail` becomes a sentence; a route's own `detail` is left as it is.
- **A ValueError that reaches the edge** (422). BlueMeld's own, `InputError`, carries a sentence
  for the user; a parser's or a library's message names internals, so it is replaced.

The backend's `detail` is shown to people as written (docs/style/README.md §7).
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from http import HTTPStatus
from typing import Any, Final

# How a sentence names where a value came from: the first item of a validation error's `loc`.
_SOURCES: Final[Mapping[str, str]] = {
    "body": "field",
    "query": "query parameter",
    "path": "path parameter",
    "header": "header",
    "cookie": "cookie",
}
WHOLE_BODY: Final = "The request body"
UNREADABLE_VALUE: Final = "A value in the request could not be read; check it and send it again"
TIME_EXAMPLE: Final = "2026-09-20T10:00:00Z"

# A sentence per pydantic error type. `{place}` names the value; the other fields come from the
# error's `ctx`. A type not listed here, or a `ctx` without a field the sentence needs, falls back
# to `FALLBACK`.
_SENTENCES: Final[Mapping[str, str]] = {
    "missing": "{place} is required",
    "bool_type": "{place} must be true or false",
    "bool_parsing": "{place} must be true or false",
    "int_type": "{place} must be a whole number",
    "int_parsing": "{place} must be a whole number",
    "int_from_float": "{place} must be a whole number",
    "float_type": "{place} must be a number",
    "float_parsing": "{place} must be a number",
    "finite_number": "{place} must be a finite number",
    "string_type": "{place} must be text",
    "list_type": "{place} must be a list",
    "dict_type": "{place} must be an object",
    "model_type": "{place} must be an object",
    "model_attributes_type": "{place} must be an object",
    "datetime_type": f"{{place}} must be a date and time, such as {TIME_EXAMPLE}",
    "datetime_parsing": f"{{place}} must be a date and time, such as {TIME_EXAMPLE}",
    "datetime_from_date_parsing": f"{{place}} must be a date and time, such as {TIME_EXAMPLE}",
    "date_parsing": "{place} must be a date, such as 2026-09-20",
    "json_invalid": "The request body is not valid JSON",
    "string_too_short": "{place} must have at least {min_length} characters",
    "string_too_long": "{place} can have at most {max_length} characters",
    "too_short": "{place} must have at least {min_length} items",
    "too_long": "{place} can have at most {max_length} items",
    "greater_than": "{place} must be more than {gt}",
    "greater_than_equal": "{place} must be {ge} or more",
    "less_than": "{place} must be less than {lt}",
    "less_than_equal": "{place} must be {le} or less",
    "literal_error": "{place} must be {expected}",
    "enum": "{place} must be {expected}",
    "string_pattern_mismatch": "{place} must match the pattern {pattern}",
    "extra_forbidden": "{place} is not one this request takes",
    "value_error": "{place} is not valid: {error}",
}
FALLBACK: Final = "{place} is not valid: {msg}"

# A sentence for each status Starlette raises with nothing but its phrase.
_STATUS_SENTENCES: Final[Mapping[int, str]] = {
    HTTPStatus.BAD_REQUEST: "The request could not be read; check its format and send it again",
    HTTPStatus.NOT_FOUND: "There is nothing at this address",
    HTTPStatus.METHOD_NOT_ALLOWED: "This address does not take {method} requests",
    HTTPStatus.REQUEST_ENTITY_TOO_LARGE: "The request is too large",
    HTTPStatus.UNSUPPORTED_MEDIA_TYPE: "The request's content type is not one this address takes",
}


def _place(loc: Sequence[str | int]) -> str:
    """How a sentence names the value at `loc`: `The field "stages[0].key"`, `The query parameter
    "limit"`, or `The request body`."""
    source, *path = loc or ("body",)
    if not path:
        return WHOLE_BODY
    name = "".join(f"[{part}]" if isinstance(part, int) else f".{part}" for part in path).lstrip(".")
    return f'The {_SOURCES.get(str(source), "value")} "{name}"'


def _lower_first(text: str) -> str:
    return text[:1].lower() + text[1:]


def validation_sentence(error: Mapping[str, Any]) -> str:
    """The sentence for one FastAPI validation error (`RequestValidationError.errors()` item)."""
    ctx: Mapping[str, Any] = error.get("ctx") or {}
    fields = {
        **{key: str(value) for key, value in ctx.items()},
        "place": _place(error.get("loc") or ()),
        "msg": _lower_first(str(error.get("msg", ""))),
    }
    template = _SENTENCES.get(str(error.get("type")), FALLBACK)
    try:
        return template.format_map(fields)
    except (KeyError, IndexError, ValueError):  # a ctx field the sentence needs is missing
        return FALLBACK.format_map(fields)


def _json_safe(value: Any) -> Any:
    """`value` with every number JSON cannot carry (NaN, infinity) written as text, at any depth: the
    API's JSON parser reads them, and an error that echoes one must still be written as JSON."""
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, Mapping):
        return {k: _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    return value


def validation_detail(errors: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """FastAPI's validation errors, each with its `msg` rewritten as a sentence (and a NaN or infinity
    it echoes written as text)."""
    return [{**{k: _json_safe(v) for k, v in e.items()}, "msg": validation_sentence(e)} for e in errors]


def status_sentence(status: int, detail: str, method: str) -> str:
    """A sentence for Starlette's bare status phrase (`Method Not Allowed`); any other `detail` is
    a route's own and is returned unchanged (FastAPI's may even be an object)."""
    template = _STATUS_SENTENCES.get(status)
    if template is None or detail != HTTPStatus(status).phrase:
        return detail
    return template.format(method=method)


class InputError(ValueError):
    """Bad input found below the HTTP layer, with a sentence to show the person who sent it; the
    API answers it with 422."""


class StateError(Exception):
    """A change refused below the HTTP layer because something is not in a state that allows it,
    with a sentence to show the person who asked; the API answers it with 409, and a command
    refuses with it."""


def value_error_detail(exc: ValueError) -> str:
    """The sentence for a ValueError that reached the edge: an `InputError` as written, a JSON or
    text decoding failure in plain words, and any other (whose message names internals) in general
    terms."""
    if isinstance(exc, InputError):
        return str(exc)
    if isinstance(exc, json.JSONDecodeError):
        return f"The file is not valid JSON (line {exc.lineno}, column {exc.colno})"
    if isinstance(exc, UnicodeDecodeError):
        return "The file is not UTF-8 text"
    return UNREADABLE_VALUE
