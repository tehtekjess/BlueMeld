"""The error responses the API description declares (SPEC.md 6.5), so that it names every status a
route can answer, and the shape of its body.

- Every API route can answer 401 (not signed in), 403 (not allowed, or the CSRF token is missing),
  404 (not found, or not visible to the caller) and 422 (invalid input). `create_app` declares
  them for every router (`API_ERRORS`).
- A route that changes something can also answer 409: the thing is not in a state that allows
  the change.
- A route that reads a body can also answer 400 (the body can't be read) and 413 (the body is
  larger than the server accepts).
- A route with errors of its own (410, 429, 500, 502, 503) declares them in its `responses=`,
  with `error()`.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Any, Final

from fastapi import FastAPI

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict


class ErrorOut(TypedDict):
    """An error. `detail` is a sentence to show as it is. A few errors give an object instead (a
    `message` and the data behind it), and a request that fails validation lists what is wrong."""

    detail: str | dict[str, Any] | list[dict[str, Any]]


def error(description: str) -> dict[str, Any]:
    """An error response, for a route's `responses=`: an `ErrorOut` body, and when it happens."""
    return {"model": ErrorOut, "description": description}


def file_response(description: str, *media_types: str) -> dict[str, Any]:
    """A download, for a route's `responses=`: a file in one of `media_types` (`*/*` for a file's
    own type). The route should also set `response_class=Response`, or FastAPI adds JSON."""
    return {
        "description": description,
        "content": {m: {"schema": {"type": "string", "format": "binary"}} for m in media_types},
    }


API_ERRORS: Final[dict[int | str, dict[str, Any]]] = {
    HTTPStatus.UNAUTHORIZED.value: error("Not signed in"),
    HTTPStatus.FORBIDDEN.value: error("Not allowed, or the CSRF token is missing"),
    HTTPStatus.NOT_FOUND.value: error("Not found, or not visible to the caller"),
    HTTPStatus.UNPROCESSABLE_ENTITY.value: error("Invalid input: a sentence, or the fields that fail validation"),
}
CHANGE_METHODS: Final = frozenset({"post", "put", "patch", "delete"})
CHANGE_ERRORS: Final = {HTTPStatus.CONFLICT: "Not in a state that allows the change"}
BODY_ERRORS: Final = {
    HTTPStatus.BAD_REQUEST: "The body could not be read",
    HTTPStatus.REQUEST_ENTITY_TOO_LARGE: "The body is larger than the server accepts",
}
ERROR_SCHEMA: Final = {"$ref": f"#/components/schemas/{ErrorOut.__name__}"}
# How OpenAPI names an operation's request body, and the media type of every error.
REQUEST_BODY: Final = "requestBody"
JSON_MEDIA_TYPE: Final = "application/json"


def _declare(responses: dict[str, Any], errors: dict[HTTPStatus, str]) -> None:
    for status, description in errors.items():
        responses.setdefault(
            str(status.value), {"description": description, "content": {JSON_MEDIA_TYPE: {"schema": ERROR_SCHEMA}}}
        )


def declare_change_and_body_errors(doc: dict[str, Any]) -> None:
    """Add 409 to the API routes that change something, and 400 and 413 to those that read a body.
    An API route is one that declares `API_ERRORS`."""
    for ops in doc.get("paths", {}).values():
        for method, op in ops.items():
            responses = op["responses"]
            if str(HTTPStatus.UNAUTHORIZED.value) not in responses:
                continue
            if method in CHANGE_METHODS:
                _declare(responses, CHANGE_ERRORS)
            if REQUEST_BODY in op:
                _declare(responses, BODY_ERRORS)


class BlueMeldAPI(FastAPI):
    """The application. Its API description also names the errors that depend on the method and
    the body, which FastAPI's per-router `responses=` can't say."""

    def openapi(self) -> dict[str, Any]:
        """The API description, built once."""
        first = self.openapi_schema is None
        doc = super().openapi()
        if first:
            declare_change_and_body_errors(doc)
        return doc
