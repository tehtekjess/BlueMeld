"""Text a person writes into a field, such as a requirement, an answer or a working theory: trimmed, and refused
when it is empty where something has to be written, or longer than the field takes."""

from __future__ import annotations

from http import HTTPStatus

from fastapi import HTTPException


def checked_text(text: str | None, *, limit: int, empty: str | None, what: str) -> str:
    """The text, trimmed; 422 when it is empty (and `empty` says how to fix it) or over `limit`."""
    text = (text or "").strip()
    if not text and empty:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, empty)
    if len(text) > limit:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"Keep {what} to {limit} characters")
    return text
