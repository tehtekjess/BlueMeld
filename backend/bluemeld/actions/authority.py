"""Whose authority an approval of an action request rests on (SPEC 2.9): the approver's own, or the
incident commander's instruction for an urgent request the Intel lead signs off (`delegated`), or
the customer's (`customer`), given outside BlueMeld by call, email, a ticket and so on. An
approval records it, and the request's history, card, webhook and executor task show it.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from fastapi import HTTPException
from pydantic import BaseModel

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..core.principal import Principal
from ..db import CLOCK_SKEW, utcnow
from ..serialize import iso
from .models import ActionType


class AuthorityKind(StrEnum):
    """Whose authority an approval rests on."""

    DELEGATED = "delegated"
    CUSTOMER = "customer"


# How an authority outside BlueMeld was given, and how a sentence names it.
AUTHORITY_VIA: Final = {
    "in_person": "in person",
    "call": "by phone or video call",
    "chat": "by chat or message",
    "email": "by email",
    "meeting": "in a meeting",
    "ticket": "by ticket or change request",
    "other": "another way",
}
MAX_AUTHORITY_CHARS: Final = 200


class AuthorityIn(BaseModel):
    """The authority an approval rests on, as the approver gives it."""

    kind: str = AuthorityKind.DELEGATED
    by: str = ""  # who gave it: the incident commander, or the customer's approver
    via: str | None = None  # one of AUTHORITY_VIA
    ref: str = ""  # a ticket number, an email's subject
    at: datetime | None = None  # when it was given; now when left out


class Authority(TypedDict):
    """An approval's authority as it is stored on the request (`ActionRequest.authority`)."""

    kind: str
    by: str
    via: str | None
    ref: str
    at: str


def _given(text: str, what: str) -> str:
    text = text.strip()
    if len(text) > MAX_AUTHORITY_CHARS:
        raise HTTPException(422, f"Keep {what} to {MAX_AUTHORITY_CHARS} characters")
    return text


def _when(at: datetime | None) -> str:
    now = utcnow()
    if at is None:
        return iso(now) or ""
    if at.tzinfo is None:
        raise HTTPException(422, "Give the time with its offset (or Z for UTC)")
    if at > now + CLOCK_SKEW:
        raise HTTPException(422, "The authority can't be given in the future")
    return iso(at) or ""


def resolve(p: Principal, at_type: ActionType | None, given: AuthorityIn | None, *, fast_lane: bool) -> Authority:
    """The authority to store with an approval.

    Management approving needs no more than its own say-so (a delegated authority in its own name),
    unless the action needs the customer's approval. The Intel lead approving an urgent request in
    the fast lane always says whose instruction it acted on, and how it was given.

    Raises:
        HTTPException: 422 when the authority is missing what the approval needs, or is not one of
            the kinds, ways or times allowed.
    """
    customer_only = _needs_customer(at_type)
    if given is None and not fast_lane and customer_only is None:
        return {"kind": AuthorityKind.DELEGATED, "by": p.name, "via": None, "ref": "", "at": _when(None)}
    given = given or AuthorityIn()
    _check_kind(given.kind, customer_only)
    by = _given(given.by, "who gave it")
    _check_way(given, by, outside=fast_lane or given.kind == AuthorityKind.CUSTOMER)
    return {
        "kind": given.kind,
        "by": _whose(given, by, p),
        "via": given.via,
        "ref": _given(given.ref, "the reference"),
        "at": _when(given.at),
    }


def _needs_customer(at_type: ActionType | None) -> str | None:
    """The action's label when it needs the customer's approval, else None."""
    return at_type.label if at_type and at_type.needs_customer_approval else None


def _whose(given: AuthorityIn, by: str, p: Principal) -> str:
    """Who gave the authority: with no way it was given, the approver's own, whatever name was sent."""
    return (by or p.name) if given.via is not None else p.name


def _check_kind(kind: str, customer_only: str | None) -> None:
    """Refuse (422) an unknown kind, or another than the customer's for an action (named) that needs it."""
    if kind not in tuple(AuthorityKind):
        raise HTTPException(422, "The authority must be delegated or customer")
    if customer_only is not None and kind != AuthorityKind.CUSTOMER:
        raise HTTPException(422, f"{customer_only} needs the customer's approval: say who gave it, and how")


def _check_way(given: AuthorityIn, by: str, *, outside: bool) -> None:
    """Refuse (422) an unknown way it was given, or, for an authority from outside the approver (an
    instruction, the customer's), one that doesn't say who gave it and how."""
    if given.via is not None and given.via not in AUTHORITY_VIA:
        raise HTTPException(422, f"How it was given must be one of {', '.join(AUTHORITY_VIA)}")
    if outside and (not by or given.via is None):
        raise HTTPException(422, _missing(given.kind))


def _missing(kind: str) -> str:
    if kind == AuthorityKind.CUSTOMER:
        return "Say who at the customer approved it, and how"
    return "Say whose instruction this approval follows, and how it was given"


def sentence(auth: Mapping[str, Any] | None) -> str:
    """The authority as words for a card or a history note ("on Dana Reyes's instruction, by phone
    or video call"), or "" for none or an approver's own."""
    if not auth or not auth.get("via"):
        return ""
    how = AUTHORITY_VIA.get(auth["via"] or "", "")
    ref = f" ({auth['ref']})" if auth.get("ref") else ""
    when = f", {_minute(str(auth['at']))}" if auth.get("at") else ""
    if auth["kind"] == AuthorityKind.CUSTOMER:
        return f"with the customer's approval: {auth['by']}, {how}{when}{ref}"
    return f"on {auth['by']}'s instruction, {how}{when}{ref}"


def _minute(at: str) -> str:
    """An instant as "2026-10-19 08:30 UTC" (the stored ISO time cut to the minute)."""
    return f"{at[:10]} {at[11:16]} UTC"
