"""The load test's measurements and verdict: latency by route group, errors, live-update delivery,
stream ends, the server's memory and the driver's own lag, printed as tables with a pass or fail
for each criterion (load_test.py)."""

from __future__ import annotations

import json
import math
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Final

READ_P95_LIMIT: Final = 1.0
WRITE_P95_LIMIT: Final = 2.0
DELIVERY_P95_LIMIT: Final = 2.0
# Memory is flat when the last quarter of the run (after warm-up) averages at most this much above
# the first quarter: a leak grows without end, while caches fill and settle.
MEMORY_GROWTH_LIMIT: Final = 0.10
MEMORY_GROWTH_FLOOR_MB: Final = 25.0
MIN_MEMORY_SAMPLES: Final = 2
# A route group's own p95 is judged once it has this many samples; fewer is noise.
MIN_GROUP_SAMPLES: Final = 20
# Over this, the driver's own event loop was late and its latencies include its own queueing.
DRIVER_LAG_LIMIT: Final = 0.2
SERVER_ERROR: Final = 500
STREAM_FAILED: Final = "failed"
STREAM_ENDED: Final = "ended by the server"
READ_PREFIX: Final = "GET "
P50, P95, P99, MAX = 0.5, 0.95, 0.99, 1.0
MS: Final = 1000
LIMIT_COLUMN: Final = 30


def percentile(values: Sequence[float], q: float) -> float:
    """The `q` quantile (0 to 1) of `values` by the nearest-rank method; 0 for none."""
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, math.ceil(q * len(ordered)) - 1))]


@dataclass
class Live:
    """What the streams did: each post (its start, how many others had the board open with a
    stream connected, and who posted it, by card id), each card message a stream carried (card id,
    when, to whom), how streams ended, and what live messages made pages reload."""

    posts: dict[str, tuple[float, int, str]] = field(default_factory=dict)
    arrivals: list[tuple[str, float, str]] = field(default_factory=list)
    ends: Counter[str] = field(default_factory=Counter)
    refetches: Counter[str] = field(default_factory=Counter)

    def _to_others(self) -> dict[tuple[str, str], float]:
        """When each posted card first reached each person other than its poster (a card saved
        again after its creation arrives again)."""
        first: dict[tuple[str, str], float] = {}
        for card, at, to in self.arrivals:
            if card in self.posts and to != self.posts[card][2]:
                first[(card, to)] = min(at, first.get((card, to), at))
        return first

    def deliveries(self) -> list[float]:
        """Seconds from each post to each other person's stream carrying it."""
        return [at - self.posts[card][0] for (card, _), at in self._to_others().items()]

    def missed(self) -> int:
        """Deliveries owed (others on the board, stream connected, at the post) that never came."""
        got = Counter(card for card, _ in self._to_others())
        return sum(max(0, owed - got[card]) for card, (_, owed, _) in self.posts.items())


@dataclass
class Stats:
    """Everything the driver measured; times are seconds on the driver's monotonic clock."""

    warmup_until: float = 0.0
    # Answered requests by route group: after the warm-up (judged), and during it (shown).
    latencies: dict[str, list[float]] = field(default_factory=dict)
    warmup: dict[str, list[float]] = field(default_factory=dict)
    errors: Counter[tuple[str, str]] = field(default_factory=Counter)
    live: Live = field(default_factory=Live)
    memory: list[tuple[float, float]] = field(default_factory=list)  # (time, MB)
    lag: list[float] = field(default_factory=list)
    stopped: str = ""

    def took(self, group: str, seconds: float, now: float) -> None:
        """Record one request answered at `now` after `seconds`."""
        into = self.latencies if now >= self.warmup_until else self.warmup
        into.setdefault(group, []).append(seconds)

    def failed(self, group: str, status: str) -> None:
        """Record an error answer (its status) or a request that got none (the exception's name)."""
        self.errors[(group, status)] += 1

    def requests(self) -> int:
        """How many requests were answered."""
        return sum(len(s) for s in (*self.latencies.values(), *self.warmup.values()))


def memory_growth(stats: Stats) -> tuple[float, float]:
    """The server's memory in the first and the last quarter after warm-up, as average MB."""
    after = [mb for t, mb in stats.memory if t >= stats.warmup_until]
    if len(after) < MIN_MEMORY_SAMPLES:
        return 0.0, 0.0
    quarter = max(1, len(after) // 4)
    return sum(after[:quarter]) / quarter, sum(after[-quarter:]) / quarter


@dataclass(frozen=True)
class Criterion:
    """One pass criterion: what it judges, what was measured, the limit, and the verdict."""

    name: str
    measured: str
    limit: str
    ok: bool


def _latency(name: str, groups: dict[str, list[float]], limit: float) -> Criterion:
    """The p95 of every request together, and of each route with enough of them, under `limit`."""
    every = [s for samples in groups.values() for s in samples]
    worst = sorted(((percentile(s, P95), g) for g, s in groups.items() if len(s) >= MIN_GROUP_SAMPLES), reverse=True)
    over = [f"{g} {p:.2f} s" for p, g in worst if p >= limit]
    measured = f"{percentile(every, P95):.3f} s over {len(every)}" + (f"; over: {', '.join(over[:3])}" if over else "")
    return Criterion(
        name, measured, f"< {limit:.0f} s, all and each route", percentile(every, P95) < limit and not over
    )


def _server_errors(stats: Stats) -> Criterion:
    n = sum(count for (_, status), count in stats.errors.items() if status.isdigit() and int(status) >= SERVER_ERROR)
    return Criterion("no server errors", f"{n} 5xx", "0", n == 0)


def _reads(stats: Stats) -> Criterion:
    reads = {g: s for g, s in stats.latencies.items() if g.startswith(READ_PREFIX)}
    return _latency("read latency p95", reads, READ_P95_LIMIT)


def _writes(stats: Stats) -> Criterion:
    writes = {g: s for g, s in stats.latencies.items() if not g.startswith(READ_PREFIX)}
    return _latency("write latency p95", writes, WRITE_P95_LIMIT)


def _delivery(stats: Stats) -> Criterion:
    delivered, missed = stats.live.deliveries(), stats.live.missed()
    p95 = percentile(delivered, P95)
    return Criterion(
        "live-update delivery p95",
        f"{p95:.3f} s over {len(delivered)}, {missed} missed",
        f"< {DELIVERY_P95_LIMIT:.0f} s, none missed",
        bool(delivered) and p95 < DELIVERY_P95_LIMIT and missed == 0,
    )


def _streams(stats: Stats) -> Criterion:
    failed = stats.live.ends[STREAM_FAILED]
    measured = f"{failed} failed; {stats.live.ends[STREAM_ENDED]} ended by the server"
    return Criterion("streams dropped", measured, "0 failed", failed == 0)


def _memory(stats: Stats) -> Criterion:
    first, last = memory_growth(stats)
    flat = bool(stats.memory) and last - first <= max(MEMORY_GROWTH_FLOOR_MB, first * MEMORY_GROWTH_LIMIT)
    measured = f"{first:.0f} MB -> {last:.0f} MB" if stats.memory else "not measured"
    limit = f"+{MEMORY_GROWTH_LIMIT:.0%} (or {MEMORY_GROWTH_FLOOR_MB:.0f} MB)"
    return Criterion("server memory flat after warm-up", measured, limit, flat)


def _driver(stats: Stats) -> Criterion:
    lag = percentile(stats.lag, P95)
    return Criterion(
        "driver kept up (its own loop lag p95)", f"{lag:.3f} s", f"< {DRIVER_LAG_LIMIT} s", lag < DRIVER_LAG_LIMIT
    )


CRITERIA: Final[tuple[Callable[[Stats], Criterion], ...]] = (
    _server_errors,
    _reads,
    _writes,
    _delivery,
    _streams,
    _memory,
    _driver,
)


def criteria(stats: Stats) -> list[Criterion]:
    """The verdict on each pass criterion."""
    return [judge(stats) for judge in CRITERIA]


def _row(cells: Sequence[str], widths: Sequence[int]) -> str:
    return "  ".join(c.ljust(w) if i == 0 else c.rjust(w) for i, (c, w) in enumerate(zip(cells, widths)))


def latency_table(stats: Stats) -> list[str]:
    """One line per route group, busiest first: count, p50, p95, p99, max (ms) and errors."""
    errors: Counter[str] = Counter()
    for (group, _), n in stats.errors.items():
        errors[group] += n
    rows: list[tuple[str, ...]] = [("route", "n", "p50", "p95", "p99", "max", "errors")]
    for group, s in sorted(stats.latencies.items(), key=lambda kv: -len(kv[1])):
        ms = [f"{percentile(s, q) * MS:.0f}" for q in (P50, P95, P99, MAX)]
        rows.append((group, str(len(s)), *ms, str(errors[group] or "")))
    widths = [max(len(r[i]) for r in rows) for i in range(len(rows[0]))]
    return [_row(r, widths) for r in rows]


def _details(stats: Stats) -> list[str]:
    """The warm-up, errors, stream ends, reloads and memory, a line each."""
    lines = []
    during = [s for samples in stats.warmup.values() for s in samples]
    if during:
        lines.append(
            f"During the warm-up (everyone signing in and opening a page): {len(during)} requests, "
            f"p50 {percentile(during, P50) * MS:.0f} ms, p95 {percentile(during, P95) * MS:.0f} ms, "
            f"max {max(during) * MS:.0f} ms"
        )
    if stats.errors:
        lines.append("Errors: " + ", ".join(f"{g} {s} x{n}" for (g, s), n in stats.errors.most_common()))
    lines.append("Stream ends: " + (", ".join(f"{k} x{n}" for k, n in stats.live.ends.items()) or "none"))
    reloads = stats.live.refetches
    lines.append(f"Refetches after live messages: {sum(reloads.values())} ({dict(reloads)})")
    if stats.memory:
        lines.append("Server memory (MB): " + " ".join(f"{mb:.0f}" for _, mb in stats.memory))
    return lines


def report(stats: Stats, seconds: float, people: int) -> tuple[bool, list[str]]:
    """The printed result, and whether every criterion passed."""
    lines = [f"Load test: {people} people for {seconds / 60:.1f} min, {stats.requests()} requests"]
    if stats.stopped:
        lines.append(f"STOPPED EARLY: {stats.stopped}")
    lines += ["", "Latency by route after the warm-up (ms):", *latency_table(stats), "", *_details(stats)]
    verdicts = criteria(stats)
    widths = [max(len(c.name) for c in verdicts), max(len(c.measured) for c in verdicts), LIMIT_COLUMN]
    lines += ["", "Criteria:"]
    lines += [_row([c.name, c.measured, c.limit], widths) + f"  {'PASS' if c.ok else 'FAIL'}" for c in verdicts]
    ok = all(c.ok for c in verdicts) and not stats.stopped
    return ok, [*lines, "", "LOAD TEST PASSED" if ok else "LOAD TEST FAILED"]


def save(stats: Stats, path: Path) -> None:
    """Write the measurements as JSON, to compare runs."""
    delivered = stats.live.deliveries()
    body = {
        "routes": {
            g: {"n": len(s), "p50": percentile(s, P50), "p95": percentile(s, P95), "p99": percentile(s, P99)}
            for g, s in stats.latencies.items()
        },
        "errors": {f"{g} {s}": n for (g, s), n in stats.errors.items()},
        "delivery": {"p50": percentile(delivered, P50), "p95": percentile(delivered, P95)},
        "missed": stats.live.missed(),
        "stream_ends": dict(stats.live.ends),
        "refetches": dict(stats.live.refetches),
        "memory_mb": [mb for _, mb in stats.memory],
        "lag_p95": percentile(stats.lag, P95),
        "criteria": [asdict(c) for c in criteria(stats)],
    }
    path.write_text(json.dumps(body, indent=1), encoding="utf-8", newline="\n")
