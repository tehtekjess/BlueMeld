"""In-process pub/sub for server-sent events.

Publishing is transactional: `publish(db, topic, payload)` queues the message on the session and
it is broadcast only after the transaction commits. Subscribers are SSE connections. The
embedded worker runs in the same process, so its changes reach browsers too; a separately run
worker relies on the clients' polling fallback.

Topics: `inv:<id>` (a board), `ws:<id>` (a workspace's lists and maps), `intel`, `mgmt`,
`gold`, `org:<id>`. A message that carries a `tlp` reaches only subscribers cleared for it, so
Management never learns that a TLP:RED version exists.
"""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final

from sqlalchemy import event
from sqlalchemy.orm import Session

TLP_RANK = {"CLEAR": 0, "WHITE": 0, "GREEN": 1, "AMBER": 2, "AMBER+STRICT": 3, "RED": 4}
# Messages a subscriber has not read yet; beyond this the slowest consumers start losing messages.
QUEUE_LIMIT_MESSAGES: Final = 1000


class Topic(StrEnum):
    """The role queues' topics. Per-object topics are `<TopicPrefix>:<id>`."""

    INTEL = "intel"
    MGMT = "mgmt"
    GOLD = "gold"


class TopicPrefix(StrEnum):
    """The kinds of per-object topic: a board, a workspace, an organization."""

    INVESTIGATION = "inv"
    WORKSPACE = "ws"
    ORGANIZATION = "org"


@dataclass
class Subscriber:
    """One open stream: its event loop and queue, its topics and clearance, and whether it fell so
    far behind that a message was dropped (`overflowed`; the stream then ends, see
    `integrations/routes/live.py`)."""

    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[str]
    topics: set[str] = field(default_factory=set)
    clearance: str = "RED"  # messages marked above this TLP are not delivered
    overflowed: bool = False

    def cleared_for(self, tlp: str | None) -> bool:
        """Whether a message marked `tlp` may reach this subscriber (unmarked messages always may)."""
        return tlp is None or TLP_RANK.get(self.clearance, 0) >= TLP_RANK.get(tlp, 0)


class Bus:
    """The process's subscribers, and delivery of each message to those cleared for it."""

    def __init__(self) -> None:
        self._subs: list[Subscriber] = []
        self._lock = threading.Lock()

    def subscribe(self, topics: set[str], clearance: str = "RED") -> Subscriber:
        """A new subscriber on the running event loop, for `topics`, cleared up to `clearance` (a TLP)."""
        sub = Subscriber(
            loop=asyncio.get_running_loop(),
            queue=asyncio.Queue(maxsize=QUEUE_LIMIT_MESSAGES),
            topics=set(topics),
            clearance=clearance,
        )
        with self._lock:
            self._subs.append(sub)
        return sub

    def unsubscribe(self, sub: Subscriber) -> None:
        """Stop delivering to `sub` (a subscriber already gone is ignored)."""
        with self._lock:
            if sub in self._subs:
                self._subs.remove(sub)

    def broadcast(self, topic: str, payload: Mapping[str, object]) -> None:
        """Queue `payload` for every subscriber to `topic` cleared for its `tlp` (from any thread)."""
        msg = json.dumps({"topic": topic, **payload}, default=str)
        marked = payload.get("tlp")
        tlp = marked if isinstance(marked, str) else None  # any other value never outranked a clearance
        with self._lock:
            subs = [s for s in self._subs if topic in s.topics and s.cleared_for(tlp)]
        for s in subs:
            try:
                s.loop.call_soon_threadsafe(_put, s, msg)
            except RuntimeError:  # loop closed
                self.unsubscribe(s)


def _put(sub: Subscriber, msg: str) -> None:
    try:
        sub.queue.put_nowait(msg)
    except asyncio.QueueFull:  # a slow consumer: its stream ends, and the client reconnects and refetches
        sub.overflowed = True


bus = Bus()


def publish(db: Session, topic: str, type_: str, **data: object) -> None:
    """Broadcast `{type: type_, **data}` on `topic` once `db` commits; dropped on rollback."""
    if not db.in_transaction():
        # Begin the session's transaction now: with none begun (just after a commit, before any
        # database work), a rollback does nothing and fires no event, so the message would go out
        # with the next commit.
        db.begin()
    pending = db.info.setdefault("pending_publish", [])
    pending.append((topic, {"type": type_, **data}))


@event.listens_for(Session, "after_commit")
def _flush(session: Session) -> None:
    pending = session.info.pop("pending_publish", None)
    if not pending:
        return
    seen = set()
    for topic, payload in pending:
        key = (topic, json.dumps(payload, sort_keys=True, default=str))
        if key in seen:
            continue
        seen.add(key)
        bus.broadcast(topic, payload)


@event.listens_for(Session, "after_rollback")
def _drop(session: Session) -> None:
    session.info.pop("pending_publish", None)
