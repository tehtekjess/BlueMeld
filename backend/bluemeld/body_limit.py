"""The hard cap on a request body, so that one request can't make the server hold more than it.

Routes with their own limit (evidence and environment uploads, `max_upload_mb`; a profile picture,
`pictures.MAX_PICTURE_MB`) check it first and say so in their own words. Every other body (sign-in,
intake, imports) is held only to this cap: `max_request_mb`, or by default the upload limit plus room
for a form's other fields. The one exception is the ATT&CK import, whose cap is larger
(`max_attack_import_mb`): it takes MITRE's whole Enterprise bundle, which is bigger than the cap on
everything else.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import Settings, get_settings

BYTES_PER_MB: Final = 1024 * 1024
# A multipart upload's other fields (each at most 1 MB in Starlette) and part headers.
MULTIPART_ALLOWANCE_MB: Final = 2
CONTENT_LENGTH: Final = b"content-length"
HTTP_SCOPE: Final = "http"
BODY_MESSAGE: Final = "http.request"
# The one route with a cap of its own: the Admin ATT&CK import (method, path).
ATTACK_IMPORT_ROUTE: Final = ("POST", "/v1/admin/attack/import")


def max_request_bytes(s: Settings) -> int:
    """The largest request body the server reads, in bytes."""
    mb = s.max_request_mb if s.max_request_mb is not None else s.max_upload_mb + MULTIPART_ALLOWANCE_MB
    return mb * BYTES_PER_MB


def attack_import_mb(s: Settings) -> int:
    """The largest ATT&CK bundle the Admin import takes, in MB: `max_attack_import_mb`, and never less
    than the cap on any other request leaves for a file."""
    return max(s.max_attack_import_mb, max_request_bytes(s) // BYTES_PER_MB - MULTIPART_ALLOWANCE_MB)


def _too_large(limit: int) -> str:
    return f"The request is larger than the {limit // BYTES_PER_MB} MB the server accepts."


def _cap(scope: Scope, s: Settings) -> tuple[int, str]:
    """The request's cap in bytes, and what a 413 says when the body goes over it."""
    if (scope.get("method"), scope.get("path")) == ATTACK_IMPORT_ROUTE:
        mb = attack_import_mb(s)
        return (mb + MULTIPART_ALLOWANCE_MB) * BYTES_PER_MB, (
            f"The ATT&CK bundle is larger than the {mb} MB the server accepts; "
            "import it on the server with bluemeld import-attack instead."
        )
    limit = max_request_bytes(s)
    return limit, _too_large(limit)


def _declared_length(scope: Scope) -> int | None:
    """The body's length as the Content-Length header gives it; None when it isn't given."""
    for name, value in scope.get("headers", []):
        if name == CONTENT_LENGTH:
            return int(value) if value.isdigit() else None
    return None


class BodyLimit:
    """ASGI middleware: 413 for a body over the cap, whether it is declared or streamed."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != HTTP_SCOPE:
            await self.app(scope, receive, send)
            return
        limit, too_large = _cap(scope, get_settings())
        declared = _declared_length(scope)
        if declared is not None and declared > limit:
            response = JSONResponse(status_code=HTTPStatus.REQUEST_ENTITY_TOO_LARGE, content={"detail": too_large})
            await response(scope, receive, send)
            return
        await self.app(scope, _counted(receive, limit, too_large), send)


def _counted(receive: Receive, limit: int, too_large: str) -> Receive:
    """`receive`, refusing (413, saying `too_large`) once the body it has passed on goes over `limit` bytes.

    The route reading the body sees the HTTPException, which FastAPI answers as it does any other.
    """
    received = 0

    async def counted() -> Message:
        nonlocal received
        message = await receive()
        if message["type"] == BODY_MESSAGE:
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, too_large)
        return message

    return counted
