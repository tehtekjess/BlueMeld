"""Sign-in throttling (SPEC 6.3): failed sign-ins counted per account and per address, so that
passwords and client secrets can't be guessed at speed.

The counts live in this process's memory (BlueMeld runs as one process, DEV.md) and are lost on a
restart. An attempt is checked before any password: while one of its keys (the account, the address)
has `limit` failures within the window, it is refused, and the caller answers 429 with the seconds
until one more attempt is allowed. An attempt let through counts as a failure at once, so two
attempts at the same instant are counted one after the other; one that succeeds takes its count back.
Failures older than the window are forgotten.
"""

from __future__ import annotations

import math
import threading
import time
from collections import deque
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException, Request
from starlette.datastructures import State

from ..api_errors import error
from ..config import get_settings

# Where an app keeps its throttle (`app.state`): each app counts its own sign-ins.
STATE_ATTRIBUTE: Final = "sign_in_throttle"
_CREATING: Final = threading.Lock()


@dataclass(frozen=True)
class Limits:
    """How many failures a key may have within how many seconds before it is throttled."""

    failures: int
    window_seconds: float


@dataclass(frozen=True)
class Attempt:
    """An attempt the throttle let through: counted, under each of its keys, as a failure made at
    `at` until `FailureThrottle.succeeded` takes it back."""

    keys: tuple[str, ...]
    at: float


class ThrottledError(Exception):
    """Too many recent failures under one of an attempt's keys; it was not counted."""

    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__(f"throttled for {retry_after_seconds} s")
        self.retry_after_seconds = retry_after_seconds


class FailureThrottle:
    """Recent failures per key, safe to share between the threads that run requests."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._failures: dict[str, deque[float]] = {}
        self._swept_at = clock()

    def attempt(self, keys: Iterable[str], limits: Limits) -> Attempt:
        """Let an attempt through, counted as a failure under each key until it succeeds.

        Raises:
            ThrottledError: A key already has `limits.failures` failures within the window; the
                attempt is not counted.
        """
        unique = tuple(dict.fromkeys(keys))
        with self._lock:
            now = self._clock()
            self._sweep(now, limits.window_seconds)
            wait = max((self._wait(k, now, limits) for k in unique), default=0.0)
            if wait > 0:
                raise ThrottledError(max(1, math.ceil(wait)))
            for k in unique:
                self._failures.setdefault(k, deque()).append(now)
            return Attempt(unique, now)

    def succeeded(self, attempt: Attempt, *, forget: Iterable[str] = ()) -> None:
        """Take back a successful attempt's count, and forget every failure of the keys in `forget`
        (the account whose owner just proved who they are)."""
        with self._lock:
            for k in attempt.keys:
                failures = self._failures.get(k)
                if failures is not None and attempt.at in failures:
                    failures.remove(attempt.at)
            for k in forget:
                self._failures.pop(k, None)

    def _wait(self, key: str, now: float, limits: Limits) -> float:
        """Seconds until `key` may try again: until enough of its failures leave the window."""
        failures = self._failures.get(key)
        if failures is None:
            return 0.0
        while failures and failures[0] <= now - limits.window_seconds:
            failures.popleft()
        excess = len(failures) - limits.failures
        if excess < 0:
            return 0.0
        return failures[excess] + limits.window_seconds - now

    def _sweep(self, now: float, window_seconds: float) -> None:
        """Once a window, drop the keys whose failures have all left it, so memory holds only the
        recent ones however many accounts and addresses have been tried."""
        if now - self._swept_at < window_seconds:
            return
        self._swept_at = now
        cutoff = now - window_seconds
        for k in [k for k, failures in self._failures.items() if not failures or failures[-1] <= cutoff]:
            del self._failures[k]


def throttle_of(state: State) -> FailureThrottle:
    """The throttle an app keeps in its `state`, made on first use."""
    with _CREATING:
        throttle = getattr(state, STATE_ATTRIBUTE, None)
        if not isinstance(throttle, FailureThrottle):
            throttle = FailureThrottle()
            setattr(state, STATE_ATTRIBUTE, throttle)
        return throttle


# ---- for the sign-in routes -------------------------------------------------------------------

SECONDS_PER_MINUTE: Final = 60
THROTTLED_RESPONSE: Final[dict[int | str, dict[str, Any]]] = {
    HTTPStatus.TOO_MANY_REQUESTS.value: error("Too many failed attempts lately; Retry-After says when to try again")
}


def address_key(prefix: str, request: Request) -> list[str]:
    """The key for the address a request came from, as a list: empty when the address is unknown."""
    return [prefix + request.client.host] if request.client and request.client.host else []


def begin(request: Request, keys: Iterable[str], message: str) -> Attempt:
    """Count a sign-in attempt under its keys, before any password is checked, with the limits the
    deployment sets (BLUEMELD_SIGN_IN_*).

    Raises:
        HTTPException: 429 with `Retry-After` (seconds) while a key has had too many failures
            lately; `message` says when to try again (its `{wait}`, as minutes).
    """
    s = get_settings()
    limits = Limits(failures=s.sign_in_failure_limit, window_seconds=s.sign_in_window_minutes * SECONDS_PER_MINUTE)
    try:
        return throttle_of(request.app.state).attempt(keys, limits)
    except ThrottledError as exc:
        minutes = math.ceil(exc.retry_after_seconds / SECONDS_PER_MINUTE)
        wait = f"{minutes} minute{'' if minutes == 1 else 's'}"
        raise HTTPException(
            HTTPStatus.TOO_MANY_REQUESTS,
            message.format(wait=wait),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc


def succeeded(request: Request, attempt: Attempt, *, forget: Iterable[str] = ()) -> None:
    """A sign-in attempt worked: take its count back, and forget the failures of `forget`."""
    throttle_of(request.app.state).succeeded(attempt, forget=forget)
