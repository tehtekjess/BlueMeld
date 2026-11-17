"""Load test: dozens of people use one BlueMeld at once, each with a live-update stream, and the
server must keep up (DEV.md, "Load test").

    backend/.venv/Scripts/python backend/scripts/load_test.py http://127.0.0.1:8013 --project bluemeld-load

Run it against a stack with the demo organization and load_data.py's data. Each of `--people`
simulated people (default 50, spread over the roles as load_kit.crowd says) signs in, holds one
stream (`/v1/stream`) with the topics their page follows, and works as the browser would:

- a team member opens the workspace, opens a board (its header, cards, events, TTP reports, the
  workspace's systems, bulletins and COP releases, and one side tab), sends a presence heartbeat
  every 12 s, posts a card every 10 to 30 s as the composer does (create, save the rest half the
  time, release the lock), and now and then moves to another board;
- the Intel cell, Management and Gold move between their pages (the queue, the dashboard, the
  tasks, ...), and an admin reads the user list and the audit log;
- every live message reloads what the open page reloads for it (150 ms debounce). `--refetch
  wide` models the board page before DEV.md quirk 19 was narrowed: every `inv:` or `ws:` message
  reloaded the whole board.

It measures latency by route (p50, p95, p99), errors, the time from a post to the other people
on the board receiving it, streams that end, the app container's memory (`docker stats`, with
`--project`) and its own event loop's lag, prints them as tables with a verdict per criterion
(load_stats.py), and exits with 0 when every one passed. It stops early, and fails, when the
machine's free memory falls under `--min-free-gb`."""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import sys
import time
from collections.abc import Awaitable, Callable, Sequence
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import httpx
from load_kit import (
    EVERYONE,
    KEEPALIVE_SECONDS,
    LEAD,
    TEAM_AREA,
    TEAMS,
    Person,
    board_titles,
    crowd,
    password_of,
    route_group,
)
from load_probe import container_id, free_memory_gb, memory_mb
from load_stats import STREAM_ENDED, STREAM_FAILED, Stats, report, save

DEFAULT_PEOPLE: Final = 50
DEFAULT_MINUTES: Final = 10.0
WARMUP_SECONDS: Final = 60.0
ARRIVAL_SECONDS: Final = 0.6  # between one person's sign-in and the next one's: fifty arrive in 30 s
POST_EVERY: Final = (10.0, 30.0)
DWELL: Final = (8.0, 25.0)
MOVE_BOARD_EVERY: Final = (120.0, 300.0)
PRESENCE_SECONDS: Final = 12.0
DEBOUNCE_SECONDS: Final = 0.15
RECONNECT_SECONDS: Final = 3.0
CONNECTIONS: Final = 6  # a browser's per-host limit; the stream holds one
TIMEOUT: Final = httpx.Timeout(30.0)
STREAM_TIMEOUT: Final = httpx.Timeout(10.0, read=40.0)
SAMPLE_SECONDS: Final = 15.0
LAG_TICK_SECONDS: Final = 0.1
# Live messages, as the server types them, and the board topic's prefix.
CARD: Final = "card"
LOCK: Final = "lock"
PRESENCE: Final = "presence"
INVESTIGATION: Final = "investigation"
BOARD_TOPIC: Final = "inv:"
TOPIC: Final = "topic"
DATA_LINE: Final = "data: "
# What the workspace frame reloads on a board page for the board's own `ws:` messages.
LAYOUT_ENDINGS: Final = ("/bulletins", "/cop/releases", "/systems")
WIDE, NARROW = "wide", "narrow"
HALF: Final = 0.5
MIN_FREE_GB: Final = 3.0
# The board page's side tabs and what each reads (`{inv}` the board, `{ws}` its workspace).
TABS: Final = {
    "events": ("/v1/investigations/{inv}/evidence",),
    "observables": ("/v1/investigations/{inv}/observables", "/v1/investigations/{inv}/evidence"),
    "adjacent": ("/v1/investigations/{inv}/adjacent",),
    "actions": ("/v1/investigations/{inv}/action-requests",),
}
BOARD_READS: Final = (
    "/v1/investigations/{inv}",
    "/v1/investigations/{inv}/cards",
    "/v1/investigations/{inv}/events",
    "/v1/investigations/{inv}/ttp-reports",
)
WORKSPACE_READS: Final = (
    "/v1/workspaces/{ws}/systems",
    "/v1/workspaces/{ws}/bulletins",
    "/v1/workspaces/{ws}/cop/releases",
)
# The pages the other areas move between, and the topic each area follows.
PAGES: Final[dict[str, tuple[tuple[str, ...], ...]]] = {
    "intel": (
        ("/v1/intel/overview",),
        ("/v1/intel/queue",),
        ("/v1/intel/iocs?state=candidate,yes,no",),
        ("/v1/intel/overlaps",),
        ("/v1/intel/action-requests?status=all",),
        ("/v1/intel/investigations?status=open",),
        ("/v1/threat-actors", "/v1/versions"),
    ),
    "management": (
        ("/v1/management/dashboard",),
        ("/v1/management/versions",),
        ("/v1/management/action-requests?status=all",),
        ("/v1/threat-actors?view=management",),
    ),
    "gold": (("/v1/gold/tasks?status=all",), ("/v1/gold/assistance?status=all",)),
    "admin": (("/v1/admin/users",), ("/v1/admin/audit",), ("/v1/admin/workspaces",), ("/v1/admin/api-clients",)),
}
AREA_TOPIC: Final = {"intel": "intel", "management": "mgmt", "gold": "gold"}


@dataclass(frozen=True)
class BoardRef:
    """A load board and its workspace."""

    id: str
    ws: str


class Run:
    """What every simulated person shares: the address, the boards, who is on which board with a
    stream connected, the measurements and the clock."""

    def __init__(self, base: str, seconds: float, wide: bool) -> None:
        self.base = base
        self.wide = wide
        self.stats = Stats()
        self.started = time.monotonic()
        self.stats.warmup_until = self.started + WARMUP_SECONDS
        self.ends = self.started + seconds
        self.boards: dict[str, list[BoardRef]] = {}
        self.watching: dict[str, set[Session]] = {}
        self.stop = asyncio.Event()

    def over(self) -> bool:
        """Whether the run's time is up (or it was stopped)."""
        return self.stop.is_set() or time.monotonic() >= self.ends


class Reloads:
    """A page's reloads waiting for the 150 ms debounce, as react-query's invalidations do."""

    def __init__(self) -> None:
        self.pending: set[str] = set()
        self.task: asyncio.Task[None] | None = None

    def ask(self, paths: Sequence[str], read: Callable[[Sequence[str]], Awaitable[None]]) -> None:
        """Reload `paths` with `read` once the debounce is over (with any asked for meanwhile)."""
        self.pending.update(paths)
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self._flush(read))

    async def _flush(self, read: Callable[[Sequence[str]], Awaitable[None]]) -> None:
        await asyncio.sleep(DEBOUNCE_SECONDS)
        paths, self.pending = sorted(self.pending), set()
        await read(paths)


class Session:
    """One person in a browser: a signed-in HTTP client, the page they have open, and its stream."""

    def __init__(self, run: Run, person: Person) -> None:
        self.run = run
        self.person = person
        self.http = httpx.AsyncClient(
            base_url=run.base,
            timeout=TIMEOUT,
            limits=httpx.Limits(max_connections=CONNECTIONS, keepalive_expiry=KEEPALIVE_SECONDS),
        )
        self.reads: tuple[str, ...] = ()
        self.board: BoardRef | None = None
        self.topics: tuple[str, ...] = ()
        self.connected = False
        self.reloads = Reloads()
        self._stream: asyncio.Task[None] | None = None
        self.rng = random.Random(person.email)  # nosec B311  # simulated pauses and choices, not secrets

    # ---- requests ----

    async def call(self, method: str, path: str, **kwargs: Any) -> httpx.Response | None:
        """Send one request and measure it; None when no answer came."""
        group = route_group(method, path)
        began = time.monotonic()
        try:
            r = await self.http.request(method, path, **kwargs)
        except httpx.HTTPError as e:
            self.run.stats.failed(group, type(e).__name__)
            return None
        now = time.monotonic()
        self.run.stats.took(group, now - began, now)
        if r.status_code >= httpx.codes.BAD_REQUEST:
            self.run.stats.failed(group, str(r.status_code))
        return r

    async def read(self, paths: Sequence[str]) -> None:
        """GET every path at once, as a page loads its queries."""
        await asyncio.gather(*(self.call("GET", p) for p in paths))

    async def sign_in(self) -> bool:
        """Sign in; False when the server refused."""
        body = {"email": self.person.email, "password": password_of(self.person.email)}
        r = await self.call("POST", "/v1/auth/login", json=body)
        if r is None or not r.is_success:
            return False
        self.http.headers["x-csrf-token"] = r.json()["csrf_token"]
        return True

    # ---- the page and its stream ----

    def open_page(self, reads: Sequence[str], topics: Sequence[str], board: BoardRef | None = None) -> None:
        """Show a page: what it reads and the topics it follows (a change reconnects the stream)."""
        if self.board is not None:
            self.run.watching.get(self.board.id, set()).discard(self)
        self.reads, self.board = tuple(reads), board
        if board is not None:
            self.run.watching.setdefault(board.id, set()).add(self)
        if tuple(topics) != self.topics:
            self.topics = tuple(topics)
            if self._stream is not None:
                self._stream.cancel()
            self._stream = asyncio.create_task(self.follow()) if self.topics else None

    async def follow(self) -> None:
        """Hold the stream for the page's topics; reconnect after 3 s when it ends, and refetch."""
        while not self.run.over():
            ended = await self._hold()
            if self.run.over():
                return
            self.run.stats.live.ends[ended] += 1
            await asyncio.sleep(RECONNECT_SECONDS)
            self.refetch(self.reads, "resync")

    async def _hold(self) -> str:
        """Read the stream until it ends; how it ended (`STREAM_ENDED` or `STREAM_FAILED`)."""
        params = {"topics": ",".join(self.topics)}
        try:
            async with self.http.stream("GET", "/v1/stream", params=params, timeout=STREAM_TIMEOUT) as r:
                if r.status_code != httpx.codes.OK:
                    return STREAM_FAILED
                self.connected = True
                async for line in r.aiter_lines():
                    if line.startswith(DATA_LINE):
                        self.on_message(json.loads(line[len(DATA_LINE) :]))
                return STREAM_ENDED
        except httpx.HTTPError:
            return STREAM_FAILED
        finally:
            self.connected = False

    def on_message(self, m: dict[str, Any]) -> None:
        """A live message: note a card's arrival, and reload what the page reloads for it. The
        stream's `hello` names no topic, and the page ignores it (`liveHub.parseMessage`)."""
        if TOPIC not in m:
            return
        if m.get("type") == CARD and isinstance(m.get("card_id"), str):
            self.run.stats.live.arrivals.append((m["card_id"], time.monotonic(), self.person.email))
        self.refetch(self.affected(m), str(m.get("type")))

    def _ending(self, *endings: str) -> tuple[str, ...]:
        return tuple(p for p in self.reads if p.endswith(endings))

    def affected(self, m: dict[str, Any]) -> tuple[str, ...]:
        """What the open page reloads for message `m` (the frontend's useLiveInvalidate calls): the
        Intel, Management and Gold pages reload on every message; a board page, see `_on_board`."""
        if self.board is None:
            return self.reads
        kind = m.get("type")
        if kind in (LOCK, PRESENCE):
            return self._ending("/cards") if kind == LOCK else ()
        return self.reads if self.run.wide else self._on_board(m, self.board)

    def _on_board(self, m: dict[str, Any], b: BoardRef) -> tuple[str, ...]:
        """What a board page reloads for a message other than presence or a lock (DEV.md quirk 19)."""
        kind = m.get("type")
        if str(m.get(TOPIC, "")).startswith(BOARD_TOPIC):
            return self._ending(b.id, "/cards") if kind == CARD else self.reads
        if kind == INVESTIGATION and m.get("what") == CARD:
            return ()  # a card posted on a board of the workspace; this board's came on `inv:`
        if m.get("investigation_id") == b.id:  # the rest came on `inv:`: the frame's lists
            return self._ending(*LAYOUT_ENDINGS)
        return self.reads

    def refetch(self, paths: Sequence[str], why: str) -> None:
        """Reload `paths` after the 150 ms debounce, together with any others asked for meanwhile."""
        if paths:
            self.run.stats.live.refetches[why] += 1
            self.reloads.ask(paths, self.read)

    async def close(self) -> None:
        """Stop the stream and close the client."""
        for task in (self._stream, self.reloads.task):
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError, httpx.HTTPError):
                    await task
        await self.http.aclose()

    # ---- what people do ----

    async def pause(self, span: tuple[float, float]) -> None:
        """Wait a random time in `span`, or until the run is over."""
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(self.run.stop.wait(), timeout=self.rng.uniform(*span))

    async def work_on_boards(self) -> None:
        """A team member: open the workspace, then a board; beat, post, and move on."""
        boards = self.run.boards[self.person.team or ""]
        while not self.run.over():
            ws = boards[0].ws
            await self.read(["/v1/me", "/v1/workspaces", f"/v1/workspaces/{ws}/investigations"])
            await self.on_board(self.rng.choice(boards), time.monotonic() + self.rng.uniform(*MOVE_BOARD_EVERY))

    async def on_board(self, b: BoardRef, leave_at: float) -> None:
        """Open board `b` and work on it until `leave_at`."""
        tab = self.rng.choice(list(TABS))
        reads = [p.format(inv=b.id, ws=b.ws) for p in (*BOARD_READS, *TABS[tab], *WORKSPACE_READS)]
        self.open_page(reads, [f"inv:{b.id}", f"ws:{b.ws}"], b)
        await self.read(self.reads)
        next_post = time.monotonic() + self.rng.uniform(*POST_EVERY)
        next_beat = time.monotonic()
        while not self.run.over() and time.monotonic() < leave_at:
            now = time.monotonic()
            if now >= next_beat:
                await self.call("POST", f"/v1/investigations/{b.id}/presence", json={"card_id": None})
                next_beat = now + PRESENCE_SECONDS
            if now >= next_post:
                await self.post_card(b)
                next_post = now + self.rng.uniform(*POST_EVERY)
            await self.pause((1.0, 3.0))

    async def post_card(self, b: BoardRef) -> None:
        """Post a note as the composer does: create the card with the first words, save the rest
        (half the time), and release its edit lock. The page reloads only on the live messages its
        own posts cause, like everyone else's."""
        owed = sum(1 for s in self.run.watching.get(b.id, set()) if s is not self and s.connected)
        began = time.monotonic()
        text = f"Load note from {self.person.name} at {began:.0f}: checked the proxy logs"
        r = await self.call("POST", f"/v1/investigations/{b.id}/cards", json={"body": text, "kind": "note"})
        if r is None or not r.is_success:
            return
        card = r.json()["id"]
        self.run.stats.live.posts[card] = (began, owed, self.person.email)
        if self.rng.random() < HALF:
            await self.call("PATCH", f"/v1/cards/{card}", json={"body": f"{text}; nothing new beyond the beacon."})
        await self.call("DELETE", f"/v1/cards/{card}/lock")

    async def browse(self, area: str) -> None:
        """Intel, Management, Gold or an admin: move between the area's pages, reading each."""
        topic = AREA_TOPIC.get(area)
        while not self.run.over():
            page = self.rng.choice(PAGES[area])
            self.open_page(page, [topic] if topic else [])
            await self.read(page)
            await self.pause(DWELL)


async def live(run: Run, person: Person, delay: float) -> None:
    """One person's whole visit."""
    await asyncio.sleep(delay)
    s = Session(run, person)
    try:
        if not await s.sign_in():
            return
        if person.area == TEAM_AREA:
            await s.work_on_boards()
        else:
            await s.browse(person.area)
    finally:
        await s.close()


async def load_boards(run: Run) -> None:
    """Find the load boards on each team's workspace, as each team's lead sees them."""
    for team in TEAMS:
        lead = next(p for p in crowd(len(EVERYONE)) if p.team == team and p.role == LEAD)
        s = Session(run, lead)
        try:
            if not await s.sign_in():
                raise SystemExit(f"could not sign in as {lead.email}")
            ws = (await s.http.get("/v1/workspaces")).json()[0]["id"]
            rows = (await s.http.get(f"/v1/workspaces/{ws}/investigations")).json()
            wanted = set(board_titles(team))
            run.boards[team] = [BoardRef(r["id"], ws) for r in rows if r["title"] in wanted]
            if not run.boards[team]:
                raise SystemExit(f"no load boards on {team}: run load_data.py first")
        finally:
            await s.close()


async def watch(run: Run, project: str | None, min_free_gb: float) -> None:
    """Sample the app's memory and the machine's free memory; stop the run when memory runs low."""
    container = await container_id(project) if project else None
    while not run.over():
        if container:
            mb = await memory_mb(container)
            if mb is not None:
                run.stats.memory.append((time.monotonic(), mb))
        free = await free_memory_gb()
        if free is not None and free < min_free_gb:
            run.stats.stopped = f"the machine's free memory fell to {free:.1f} GB (under {min_free_gb} GB)"
            run.stop.set()
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(run.stop.wait(), timeout=SAMPLE_SECONDS)


async def lag(run: Run) -> None:
    """How late the driver's own event loop wakes up: when it is busy, its latencies include that."""
    while not run.over():
        began = time.monotonic()
        await asyncio.sleep(LAG_TICK_SECONDS)
        run.stats.lag.append(max(0.0, time.monotonic() - began - LAG_TICK_SECONDS))


async def drive(args: argparse.Namespace) -> Stats:
    """The whole run; returns what it measured."""
    run = Run(args.base.rstrip("/"), args.minutes * 60, args.refetch == WIDE)
    await load_boards(run)
    people = crowd(args.people)
    side: list[Callable[[], Any]] = [lambda: watch(run, args.project, args.min_free_gb), lambda: lag(run)]
    tasks = [asyncio.create_task(f()) for f in side]
    tasks += [asyncio.create_task(live(run, p, i * ARRIVAL_SECONDS)) for i, p in enumerate(people)]
    await asyncio.wait_for(asyncio.gather(*tasks), timeout=args.minutes * 60 + 120)
    return run.stats


def parse(argv: list[str]) -> argparse.Namespace:
    """The command line."""
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n", maxsplit=1)[0])
    parser.add_argument("base", help="the app's address, such as http://127.0.0.1:8013")
    parser.add_argument("--people", type=int, default=DEFAULT_PEOPLE, help="simulated people (default %(default)s)")
    parser.add_argument("--minutes", type=float, default=DEFAULT_MINUTES, help="how long (default %(default)s)")
    parser.add_argument("--project", help="the Compose project, to sample the app container's memory")
    parser.add_argument("--min-free-gb", type=float, default=MIN_FREE_GB, help="stop when free memory falls under this")
    parser.add_argument("--refetch", choices=(NARROW, WIDE), default=NARROW, help="the board page's reloads")
    parser.add_argument("--json", type=Path, help="also write the measurements to this JSON file")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    """Run the load test; 0 when every criterion passed."""
    args = parse(argv)
    print(f"Load test: {args.people} people for {args.minutes} min against {args.base}", flush=True)
    stats = asyncio.run(drive(args))
    ok, lines = report(stats, args.minutes * 60, args.people)
    print("\n".join(lines), flush=True)
    if args.json:
        save(stats, args.json)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
