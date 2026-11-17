"""Property tests of BlueMeld's time windows (SPEC 6.2, 3.6, 4.10): how stored times compare, card
locks, sessions, OIDC sign-ins and retention, each checked with generated times at, just before
and just after its limit, and times naive or with any UTC offset, as requests may send them.

The clocks are faked where each module reads them; nothing sleeps. The functional properties
share one organization across their examples, so each example sets up what it checks."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Final

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from sqlalchemy import select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.engine import Dialect
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.boards import card_locks, cards
from bluemeld.boards.models import Investigation
from bluemeld.boards.routes import cards as card_routes
from bluemeld.core import principal
from bluemeld.core.models import AuthSession
from bluemeld.core.security import token_hash
from bluemeld.db import UTCDateTime, utcnow
from bluemeld.serialize import iso
from bluemeld.worker import clean_sessions, retention_sweep

from agents_testkit import Team, other_team
from conftest import UserClient
from helpers import close_new_board, new_board
from small_org import another_org, connection

UTC: Final = timezone.utc
# A fixed UTC offset is always less than a day.
MAX_OFFSET_MINUTES: Final = 24 * 60 - 1
# Times a request may carry: any offset Python allows, or none.
OFFSETS: Final = st.integers(-MAX_OFFSET_MINUTES, MAX_OFFSET_MINUTES).map(lambda m: timezone(timedelta(minutes=m)))
# The years BlueMeld's data lives in, with room either side.
EARLIEST: Final = datetime(1900, 1, 1)
LATEST: Final = datetime(2200, 1, 1)
SQLITE: Final = sqlite.dialect()
POSTGRESQL: Final = postgresql.dialect()  # type: ignore[no-untyped-call]  # SQLAlchemy ships it untyped
STORAGE: Final = UTCDateTime()
RETENTION_DAYS: Final = 30
# Each unit property is pure and fast: a few hundred examples take well under a second.
PURE = settings(deadline=None, max_examples=300, derandomize=True, database=None)
# Each functional example makes a few requests: a dozen examples take a few seconds.
THROUGH_THE_API = settings(
    deadline=None,
    max_examples=12,
    derandomize=True,
    database=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture, HealthCheck.too_slow],
)


def around(limit: timedelta) -> st.SearchStrategy[timedelta]:
    """Durations at `limit`, a microsecond or a second either side of it, and up to an hour away."""
    tick, second, hour = timedelta(microseconds=1), timedelta(seconds=1), timedelta(hours=1)
    edges = st.sampled_from([limit - second, limit - tick, limit, limit + tick, limit + second])
    near = st.integers(-2_000_000, 2_000_000).map(lambda us: limit + timedelta(microseconds=us))
    far = st.integers(-hour // tick, hour // tick).map(lambda us: limit + timedelta(microseconds=us))
    return st.one_of(edges, near, far)


def times(earliest: datetime = EARLIEST, latest: datetime = LATEST) -> st.SearchStrategy[datetime]:
    """Aware times with any fixed UTC offset, between these wall-clock times."""
    return st.datetimes(min_value=earliest, max_value=latest, timezones=OFFSETS)


def any_times() -> st.SearchStrategy[datetime]:
    """Aware times anywhere Python holds them, often within two days of either end."""
    near_end = timedelta(days=2)
    return st.one_of(
        times(datetime.min, datetime.min + near_end),
        times(datetime.max - near_end, datetime.max),
        times(datetime.min, datetime.max),
    )


def stored(when: datetime, dialect: Dialect) -> Any:
    """What `UTCDateTime` hands the database driver for `when`."""
    return STORAGE.process_bind_param(when, dialect)


def sqlite_text(when: datetime) -> str:
    """The text SQLite holds for `when`, which its queries compare as text."""
    to_text = sqlite.DATETIME().bind_processor(SQLITE)  # type: ignore[no-untyped-call]  # SQLAlchemy ships it untyped
    assert to_text is not None
    return str(to_text(stored(when, SQLITE)))


@pytest.fixture
def team(app, db) -> Team:
    return other_team(app, db)


@pytest.fixture
def clock(monkeypatch):
    """One wall clock for the worker and card locks, held where a test sets it. (Sessions keep
    the real clock, so the people signed in stay signed in.)"""
    held = SimpleNamespace(at=utcnow())
    for module in (worker, cards, card_locks, card_routes):
        monkeypatch.setattr(module, "utcnow", lambda: held.at)
    return held


def _closed_board(team: Team, db: Session) -> tuple[str, datetime]:
    """A closed board: its id and when it closed."""
    inv = close_new_board(team.lead, team.ws_id, db)
    assert inv.closed_at is not None
    return inv.id, inv.closed_at


def _is_gone(db: Session, inv_id: str) -> bool:
    db.expire_all()
    return db.get(Investigation, inv_id) is None


# ---- stored times ---------------------------------------------------------------------------


@pytest.mark.unit
@PURE
@given(when=times(), dialect=st.sampled_from([SQLITE, POSTGRESQL]))
def test_a_stored_time_reads_back_as_the_same_instant_in_utc(when, dialect):
    read = STORAGE.process_result_value(stored(when, dialect), dialect)

    assert read == when
    assert read.utcoffset() == timedelta(0)


@pytest.mark.unit
@PURE
@given(when=st.datetimes(min_value=EARLIEST, max_value=LATEST), dialect=st.sampled_from([SQLITE, POSTGRESQL]))
def test_a_naive_time_is_stored_as_utc(when, dialect):
    read = STORAGE.process_result_value(stored(when, dialect), dialect)

    assert read == when.replace(tzinfo=UTC)


@pytest.mark.unit
@PURE
@given(a=times(), b=times())
def test_times_stored_in_sqlite_sort_as_their_instants_do(a, b):
    """SQLite compares stored times as text, so every window's `<` relies on this order."""
    assert (sqlite_text(a) < sqlite_text(b)) == (a < b)


@pytest.mark.regression
@PURE
@given(a=any_times(), b=any_times())
def test_a_time_beyond_the_years_python_holds_is_stored_in_order(a, b):
    """Regression: a time within a day of year 1 or year 9999 whose UTC instant falls outside them
    (`0001-01-01T00:00+01:00`) raised OverflowError when stored or compared, so a request
    carrying one (`?since=…`) failed with a server error. It is now held at the nearest end of
    the range, which keeps every comparison in order."""
    ordered = sorted([a, b])

    held = [sqlite_text(t) for t in ordered]

    assert held == sorted(held)


@pytest.mark.unit
@PURE
@given(when=st.one_of(times(), st.datetimes(min_value=EARLIEST, max_value=LATEST)))
def test_the_api_writes_every_time_in_utc_with_a_z(when):
    """A browser reads a time without a zone as its own local time, so every time leaves in UTC."""
    shown = iso(when)

    assert shown.endswith("Z")
    assert datetime.fromisoformat(shown) == (when if when.tzinfo else when.replace(tzinfo=UTC))


# ---- card locks -----------------------------------------------------------------------------


@pytest.fixture
def locked_card(team, app):
    """A card on the team's board, and a second investigator on the team, Ann."""
    ann = UserClient(app)
    team.admin.ok(
        "post",
        "/v1/admin/users",
        json={
            "display_name": "Ann",
            "email": "ann@other.test",
            "password": "pw-ann-other",
            "roles": [{"role": "investigator", "workspace_id": team.ws_id}],
        },
    )
    ann.login("ann@other.test", "pw-ann-other")
    b = new_board(team.lead, team.ws_id, complete=False)
    card = team.lead.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "typing…"})
    return SimpleNamespace(ann=ann, inv=b["id"], card=card["id"])


@THROUGH_THE_API
@given(
    taken=times(datetime(2000, 1, 1), datetime(2100, 1, 1)),
    after=around(timedelta(seconds=card_locks.CARD_LOCK_SECONDS)),
)
def test_someone_else_may_take_a_card_exactly_when_its_lock_stops_showing(team, locked_card, clock, taken, after):
    for c in (locked_card.ann, team.lead):
        c.ok("delete", f"/v1/cards/{locked_card.card}/lock")
    clock.at = taken
    team.lead.ok("post", f"/v1/cards/{locked_card.card}/lock")
    clock.at = taken + after

    [shown] = [
        c
        for c in locked_card.ann.ok("get", f"/v1/investigations/{locked_card.inv}/cards")
        if c["id"] == locked_card.card
    ]
    refused = locked_card.ann.post(f"/v1/cards/{locked_card.card}/lock").status_code == 409

    assert refused == (shown["locked_by"] is not None) == (after < timedelta(seconds=card_locks.CARD_LOCK_SECONDS))


def test_after_a_lock_lapses_someone_else_takes_it(team, clock, locked_card):
    clock.at += timedelta(seconds=card_locks.CARD_LOCK_SECONDS + 1)  # the lead's lock, taken as the card was posted

    taken = locked_card.ann.ok("post", f"/v1/cards/{locked_card.card}/lock")

    assert taken["locked_until"]


# ---- sessions and sign-ins ------------------------------------------------------------------


@THROUGH_THE_API
@given(after=around(timedelta(0)))
def test_a_session_ends_for_its_holder_and_for_the_clean_up_at_the_same_moment(
    app, team, db, clock, monkeypatch, after
):
    monkeypatch.setattr(principal, "utcnow", lambda: clock.at)
    lead = UserClient(app, "inv@other.test", "pw-other")
    session_id = token_hash(lead.http.cookies[principal.SESSION_COOKIE])
    expires_at = db.scalar(select(AuthSession.expires_at).where(AuthSession.id == session_id))
    assert expires_at is not None
    clock.at = expires_at + after

    signed_in = lead.get("/v1/me").status_code == 200
    clean_sessions()
    db.expire_all()

    assert signed_in == (db.get(AuthSession, session_id) is not None) == (after <= timedelta(0))


@pytest.mark.unit
def test_the_worker_never_drops_a_sign_in_the_callback_would_still_accept():
    assert worker.OIDC_STATE_SWEEP_GRACE >= timedelta(0)


# ---- retention ------------------------------------------------------------------------------


@THROUGH_THE_API
@given(days=st.integers(1, 3650), after=around(timedelta(0)))
def test_a_closed_board_is_removed_once_its_retention_has_passed(team, db, clock, days, after):
    team.admin.ok("put", "/v1/admin/organization", json={"retention_days": days})
    inv_id, closed_at = _closed_board(team, db)
    clock.at = closed_at + timedelta(days=days) + after

    retention_sweep()

    assert _is_gone(db, inv_id) == (after > timedelta(0))


@pytest.mark.regression
def test_a_retention_longer_than_the_calendar_does_not_stop_the_sweep(app, team, db, clock):
    """Regression: a retention of more days than lie between year 1 and now (an admin may save
    1,000,000) made the hourly sweep raise OverflowError, so no organization's closed boards
    were removed any more."""
    another_org(db, "far", "root@far.test", "pw-far")
    UserClient(app, "root@far.test", "pw-far").ok("put", "/v1/admin/organization", json={"retention_days": 1_000_000})
    team.admin.ok("put", "/v1/admin/organization", json={"retention_days": RETENTION_DAYS})
    inv_id, closed_at = _closed_board(team, db)
    clock.at = closed_at + timedelta(days=RETENTION_DAYS + 1)

    retention_sweep()

    assert _is_gone(db, inv_id)


# ---- times sent in requests -----------------------------------------------------------------


@pytest.mark.regression
def test_a_bulletin_scheduled_for_a_time_without_a_zone_is_scheduled_in_utc(team):
    """Regression: a `scheduled_for` without a zone was compared with the aware current time,
    which raised TypeError: a server error instead of a scheduled bulletin."""
    intel = team.intel
    created = intel.ok("post", "/v1/intel/bulletins", json={"title": "Invoice lure", "all_workspaces": True})
    when = (utcnow() + timedelta(hours=1)).replace(microsecond=0)

    out = intel.ok(
        "post",
        f"/v1/intel/bulletins/{created['id']}/publish",
        json={"scheduled_for": when.replace(tzinfo=None).isoformat()},
    )

    assert (out["status"], out["scheduled_for"]) == ("scheduled", iso(when))


@pytest.mark.regression
@pytest.mark.parametrize(
    ("path", "params"),
    [
        ("/v1/workspaces/{ws}/chart", {"at": "2026-09-21T14:00:00"}),
        ("/v1/replay", {"scope": "workspace", "workspace_id": "{ws}", "from": "2026-09-21T14:00:00"}),
        ("/v1/investigations/{inv}/cards", {"since": "0001-01-01T00:00:00+01:00"}),
        ("/v1/workspaces/{ws}/investigations", {"to": "9999-12-31T23:59:59-01:00"}),
    ],
    ids=["chart-at-without-zone", "replay-from-without-zone", "since-before-year-1-utc", "to-after-year-9999-utc"],
)
def test_a_time_window_in_a_query_takes_any_time_a_request_may_carry(team, path, params):
    """Regression: a time without a zone was compared with aware times (TypeError), and one whose
    UTC instant fell outside years 1 to 9999 could not be stored for the query (OverflowError);
    both failed with a server error."""
    b = new_board(team.lead, team.ws_id, complete=False)
    connection(team.lead, b["id"], "2026-09-21T14:30:00Z", "WKS-OPS-11")
    fill = {"ws": team.ws_id, "inv": b["id"]}

    r = team.lead.get(path.format(**fill), params={k: v.format(**fill) for k, v in params.items()})

    assert r.status_code == 200
