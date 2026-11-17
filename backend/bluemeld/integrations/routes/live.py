"""Live updates and the pull feed: the server-sent-events stream and the outbox feed."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import suppress
from typing import Any, Final

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core.models import TLP, ApiScope
from ...core.principal import Principal, current_principal, resolve_principal
from ...core.scoping import require
from ...db import MAX_INTEGER, get_db, new_session
from ...realtime import Subscriber, bus
from ...serialize import iso
from ..models import Outbox
from ..topics import allowed_topics

router = APIRouter(prefix="/v1", tags=["integrations"])

# A quiet stream sends a comment this often, so proxies keep the connection open.
KEEPALIVE_SECONDS: Final = 15
MAX_FEED_PAGE: Final = 1000
FEED_SCOPES: Final = frozenset({ApiScope.FEED_READ, ApiScope.REPORTS_READ})


# ---- SSE ----------------------------------------------------------------------------------


def _open_stream(request: Request, topics: list[str]) -> tuple[Principal, set[str]]:
    """Who is asking and which topics they may follow, on a session closed before streaming."""
    db = new_session()
    try:
        p = resolve_principal(request, db)
        if p is None:
            raise HTTPException(401, "You are not signed in")
        return p, allowed_topics(db, p, topics)
    finally:
        db.close()


def _clearance(p: Principal) -> str:
    """The TLP marking the caller's stream is filtered at; Intel and service accounts get all."""
    if p.is_intel or p.is_client:
        return TLP.RED
    return p.tlp_clearance or TLP.CLEAR


def still_entitled(request: Request, sub: Subscriber) -> bool:
    """Whether the stream's caller is still signed in, at the same clearance, and may still follow
    every topic the stream carries (a fresh session, closed at once)."""
    db = new_session()
    try:
        p = resolve_principal(request, db)
        return p is not None and _clearance(p) == sub.clearance and allowed_topics(db, p, sub.topics) == sub.topics
    finally:
        db.close()


async def stream_events(request: Request, sub: Subscriber) -> AsyncIterator[str]:
    """The stream's messages, with a keepalive comment when it is quiet. Every `KEEPALIVE_SECONDS`
    the caller's access is checked again; the stream ends when the session has ended, the caller
    may no longer follow one of its topics, its clearance changed, or the subscriber fell so far
    behind that messages were dropped. The client then reconnects, with the topics it may follow
    now, and refetches what it shows."""
    loop = asyncio.get_running_loop()
    check_at = loop.time() + KEEPALIVE_SECONDS
    while not sub.overflowed and not await request.is_disconnected():
        msg: str | None = None
        with suppress(asyncio.TimeoutError):
            msg = await asyncio.wait_for(sub.queue.get(), timeout=max(0.0, check_at - loop.time()))
        if msg is not None:
            yield f"data: {msg}\n\n"
        if loop.time() < check_at:
            continue
        if not await run_in_threadpool(still_entitled, request, sub):
            return
        if msg is None:
            yield ": keepalive\n\n"
        check_at = loop.time() + KEEPALIVE_SECONDS


@router.get("/stream")
async def stream(request: Request, topics: str = Query("")) -> StreamingResponse:
    """Server-sent events for boards, workspaces, queues, and action requests. Clients refetch
    on each message; they fall back to polling when the stream drops, and reconnect when the
    server ends it (`stream_events`).

    The caller is resolved here rather than through `current_principal`: FastAPI keeps a
    dependency's database session open until a streaming response ends, so every open tab
    would hold a pooled connection and about 15 tabs would exhaust the pool."""
    p, allowed = await run_in_threadpool(_open_stream, request, [t for t in topics.split(",") if t])
    sub = bus.subscribe(allowed, clearance=_clearance(p))

    async def gen() -> AsyncIterator[str]:
        try:
            yield f"event: hello\ndata: {json.dumps({'topics': sorted(allowed)})}\n\n"
            async for chunk in stream_events(request, sub):
                yield chunk
        finally:
            bus.unsubscribe(sub)

    return StreamingResponse(
        gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )


# ---- pull feed ----------------------------------------------------------------------------


class FeedEvent(TypedDict):
    """One outbox event; `cursor` orders the feed."""

    cursor: int
    type: str
    urgent: bool
    created_at: str
    payload: dict[str, Any]


class FeedOut(TypedDict):
    """A page of the outbox feed; `next` is the cursor to pass as `since`."""

    events: list[FeedEvent]
    next: int


@router.get("/events")
def feed(
    since: int = Query(0, ge=0, le=MAX_INTEGER),
    limit: int = Query(200, ge=1),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> FeedOut:
    """Outbox feed for integrators that prefer polling. `since` is the last cursor seen."""
    require(
        p.is_admin or (p.is_client and bool(FEED_SCOPES & set(p.scopes))),
        "Only integrators and administrators can read the event feed",
    )
    stmt = select(Outbox).where(Outbox.org_id == p.org_id, Outbox.id > since)
    if p.is_client and p.client_workspaces is not None:
        # Filtered before the limit: a page of other workspaces' events would otherwise come back
        # empty with `next == since`, and the client would read that page forever.
        stmt = stmt.where(or_(Outbox.workspace_id.is_(None), Outbox.workspace_id.in_(list(p.client_workspaces))))
    rows = db.scalars(stmt.order_by(Outbox.id).limit(min(limit, MAX_FEED_PAGE))).all()
    return {
        "events": [
            {
                "cursor": r.id,
                "type": r.event_type,
                "urgent": r.urgent,
                "created_at": iso(r.created_at),
                "payload": r.payload,
            }
            for r in rows
        ],
        "next": rows[-1].id if rows else since,
    }
