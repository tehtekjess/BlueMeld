"""Property-based tests of the timestamps the extractor reads (boards/timestamps.py).

Hypothesis writes instants from 1900 to 2100 in every form SPEC.md §4 ("Event suggestions") names,
ISO 8601 (and RFC 3339), RFC 2822 mail dates, Apache access logs, month-first dates, syslog, bare
dates and epoch times under a time key, with every offset a clock can have, and checks that each
reads back as the instant it names, in UTC, with its precision. Dates the calendar doesn't have
are no time, and no text makes the parser fail. The defects these
properties found are pinned at the end as regression tests.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Final

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from bluemeld.boards.suggestions import suggest_events
from bluemeld.boards.timestamps import FoundTime, extract_times

FAST: Final = settings(deadline=None, max_examples=300, derandomize=True, database=None)
DEEP: Final = settings(deadline=None, max_examples=3000, derandomize=True, database=None)
UTC: Final = timezone.utc
MONTHS: Final = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
DAYS: Final = "Mon Tue Wed Thu Fri Sat Sun".split()
# RFC 2822 §4.3: the zone names a mail header may give, and their offsets in hours east of UTC.
MAIL_ZONES: Final = {
    "GMT": 0,
    "UTC": 0,
    "UT": 0,
    "EST": -5,
    "EDT": -4,
    "CST": -6,
    "CDT": -5,
    "MST": -7,
    "MDT": -6,
    "PST": -8,
    "PDT": -7,
}
MAX_OFFSET_MINUTES: Final = 23 * 60 + 59
INSTANTS: Final = st.datetimes(min_value=datetime(1900, 1, 2), max_value=datetime(2100, 12, 30)).map(
    lambda d: d.replace(microsecond=0, tzinfo=UTC)
)
# Text with timestamps in it, among characters that trip up text handling.
TEXT: Final = st.lists(
    st.one_of(
        st.sampled_from(
            [
                "2026-10-05T14:31:07Z",
                "2026-10-05 16:31:07+02",
                "9999-12-31T23:59:59-01:00",
                "0001-01-01T00:00+01:00",
                "Feb 29 10:00:00",
                "Sep 21 14:03:12",
                "Thu, 25 Sep 2026 08:41:12 EST",
                "1 Jan 0001 00:30 +0100",
                "2026-02-30",
                "24:00:00",
                "+14:00",
            ]
        ),
        st.text(st.sampled_from(" \t\n\r\x85\N{LINE SEPARATOR}:-/.,+TZtz0123456789"), max_size=8),
        st.text(max_size=8),
    ),
    max_size=12,
).map("".join)


def _offset_text(minutes: int, style: str) -> str:
    """An offset east of UTC written as `+hh:mm`, `+hhmm` or `+hh` (whole hours only)."""
    sign = "-" if minutes < 0 else "+"
    hh, mm = divmod(abs(minutes), 60)
    return {"+hh:mm": f"{sign}{hh:02d}:{mm:02d}", "+hhmm": f"{sign}{hh:02d}{mm:02d}", "+hh": f"{sign}{hh:02d}"}[style]


def _in_year(day: date, year: int) -> date | None:
    """The same day of the year in `year`; None for Feb 29 in a year that has none."""
    leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
    return day.replace(year=year) if (day.month, day.day) != (2, 29) or leap else None


@st.composite
def iso_times(draw: st.DrawFn) -> tuple[str, datetime, str]:
    """An ISO 8601 / RFC 3339 time in any form the extractor reads, the instant it names, and its
    precision."""
    at = draw(INSTANTS)
    has_seconds = draw(st.booleans())
    if not has_seconds:
        at = at.replace(second=0)
    zone = draw(st.sampled_from(["", "Z", "z", "UTC", "+hh:mm", "+hhmm", "+hh"]))
    if zone == "+hh":
        minutes = draw(st.integers(-23, 23)) * 60
    elif zone.startswith("+"):
        minutes = draw(st.integers(-MAX_OFFSET_MINUTES, MAX_OFFSET_MINUTES))
    else:
        minutes = 0
    local = at + timedelta(minutes=minutes)
    sep, t = draw(st.sampled_from(["-", "/"])), draw(st.sampled_from(["T", "t", " "]))
    text = f"{local.year:04d}{sep}{local.month:02d}{sep}{local.day:02d}{t}{local.hour:02d}:{local.minute:02d}"
    if has_seconds:
        text += f":{local.second:02d}" + draw(st.one_of(st.just(""), st.from_regex(r"[.,][0-9]{1,9}", fullmatch=True)))
    if zone:
        text += draw(st.sampled_from(["", " "])) + (_offset_text(minutes, zone) if zone.startswith("+") else zone)
    return text, at, "second" if has_seconds else "minute"


@st.composite
def mail_times(draw: st.DrawFn) -> tuple[str, int, datetime, str]:
    """An RFC 2822 date as a mail header writes it, where its time starts, the instant it names, and
    its precision."""
    at = draw(INSTANTS)
    has_seconds = draw(st.booleans())
    if not has_seconds:
        at = at.replace(second=0)
    zone = draw(st.sampled_from(["", "+hhmm", *MAIL_ZONES]))
    if zone == "+hhmm":
        minutes = draw(st.integers(-MAX_OFFSET_MINUTES, MAX_OFFSET_MINUTES))
        zone_text = _offset_text(minutes, zone)
    else:
        minutes, zone_text = MAIL_ZONES.get(zone, 0) * 60, zone
    local = at + timedelta(minutes=minutes)
    weekday = draw(st.sampled_from(["", f"{DAYS[local.weekday()]}, "]))
    day = draw(st.sampled_from([f"{local.day}", f"{local.day:02d}"]))
    text = f"{weekday}{day} {MONTHS[local.month - 1]} {local.year:04d} {local.hour:02d}:{local.minute:02d}"
    text += f":{local.second:02d}" if has_seconds else ""
    text += f" {zone_text}" if zone else ""
    return text, len(weekday), at, "second" if has_seconds else "minute"


@st.composite
def access_log_times(draw: st.DrawFn) -> tuple[str, datetime]:
    """An Apache or NCSA access-log time in its brackets ("[01/Oct/2026:10:00:00 +0000]"), and the
    instant it names."""
    at = draw(INSTANTS)
    minutes = draw(st.integers(-MAX_OFFSET_MINUTES, MAX_OFFSET_MINUTES))
    local = at + timedelta(minutes=minutes)
    stamp = f"{local.day:02d}/{MONTHS[local.month - 1]}/{local.year:04d}:{local:%H:%M:%S}"
    return f"[{stamp} {_offset_text(minutes, '+hhmm')}]", at


@st.composite
def month_first_times(draw: st.DrawFn) -> tuple[str, datetime, str]:
    """A month-first time with its year ("Oct 01 2026 10:00:00", "Oct 1, 2026 10:00 UTC"), the
    instant it names, and its precision."""
    at = draw(INSTANTS)
    has_seconds = draw(st.booleans())
    if not has_seconds:
        at = at.replace(second=0)
    zone = draw(st.sampled_from(["", "UTC", "GMT", "Z", "+hhmm", "+hh:mm"]))
    minutes = draw(st.integers(-MAX_OFFSET_MINUTES, MAX_OFFSET_MINUTES)) if zone.startswith("+") else 0
    local = at + timedelta(minutes=minutes)
    day = draw(st.sampled_from([f"{local.day}", f"{local.day:02d}"]))
    comma = draw(st.sampled_from(["", ","]))
    text = f"{MONTHS[local.month - 1]} {day}{comma} {local.year:04d} {local.hour:02d}:{local.minute:02d}"
    text += f":{local.second:02d}" if has_seconds else ""
    if zone:
        text += " " + (_offset_text(minutes, zone) if zone.startswith("+") else zone)
    return text, at, "second" if has_seconds else "minute"


# The instants a ten-digit epoch count of seconds names (from 2001-09-09).
EPOCH_INSTANTS: Final = st.datetimes(min_value=datetime(2002, 1, 1), max_value=datetime(2100, 12, 30)).map(
    lambda d: d.replace(microsecond=0, tzinfo=UTC)
)
TIME_KEYS: Final = ("timestamp", "@timestamp", "_time", "ts", "time")
# A fraction of a second, of any length: `.25` makes a count of seconds as long as one of milliseconds.
FRACTIONS: Final = st.text(alphabet="0123456789", min_size=1, max_size=20)


# ---- every form, read back -------------------------------------------------------------------


@pytest.mark.unit
@FAST
@given(iso_times())
def test_an_iso_time_reads_as_the_instant_it_names(case):
    text, at, precision = case

    got = extract_times(text)

    assert got == [FoundTime(at, precision, 0, len(text))]
    assert got[0].at.utcoffset() == timedelta(0)


@pytest.mark.unit
@FAST
@given(mail_times())
def test_a_mail_header_date_reads_as_the_instant_it_names(case):
    text, start, at, precision = case

    got = extract_times(text)

    assert got == [FoundTime(at, precision, start, len(text))]
    assert got[0].at.utcoffset() == timedelta(0)


@pytest.mark.unit
@FAST
@given(st.dates(min_value=date(2024, 1, 1), max_value=date(2024, 12, 31)), st.times(), st.integers(1970, 2100))
def test_a_syslog_time_is_in_the_default_year_or_is_no_time(day, clock, year):
    text = f"{MONTHS[day.month - 1]} {day.day:>2} {clock:%H:%M:%S}"
    in_year = _in_year(day, year)

    got = extract_times(text, default_year=year)

    expected = datetime.combine(in_year, clock.replace(microsecond=0), UTC) if in_year else None
    assert got == ([FoundTime(expected, "second", 0, len(text))] if expected else [])


@pytest.mark.unit
@FAST
@given(st.dates(min_value=date(1900, 1, 1), max_value=date(2100, 12, 31)))
def test_a_date_alone_reads_as_midnight_utc(day):
    text = f"{day:%Y-%m-%d}"

    assert extract_times(text) == [FoundTime(datetime(day.year, day.month, day.day, tzinfo=UTC), "day", 0, len(text))]


@pytest.mark.unit
@FAST
@given(access_log_times())
def test_an_access_log_time_reads_as_the_instant_it_names(case):
    text, at = case

    assert extract_times(text) == [FoundTime(at, "second", 1, len(text) - 1)]


@pytest.mark.unit
@FAST
@given(month_first_times())
def test_a_month_first_time_reads_as_the_instant_it_names(case):
    text, at, precision = case

    assert extract_times(text) == [FoundTime(at, precision, 0, len(text))]


@pytest.mark.unit
@FAST
@given(EPOCH_INSTANTS, st.sampled_from(TIME_KEYS), st.sampled_from(["s", "ms", "s.frac"]), FRACTIONS, st.booleans())
def test_an_epoch_time_under_a_time_key_reads_as_the_instant_it_names(at, key, unit, fraction, as_json):
    seconds = int(at.timestamp())
    number = {"s": f"{seconds}", "ms": f"{seconds}123", "s.frac": f"{seconds}.{fraction}"}[unit]
    text = f'{{"{key}": {number}}}' if as_json else f"{key}={number}"

    assert [(t.at, t.precision) for t in extract_times(text)] == [(at, "second")]


@pytest.mark.unit
@FAST
@given(EPOCH_INSTANTS, st.sampled_from(["", "bytes=", "pid ", "event_time=", "uptime="]))
def test_an_epoch_count_without_a_time_key_is_no_time(at, before):
    assert not extract_times(f"{before}{int(at.timestamp())}")


@pytest.mark.unit
@FAST
@given(TEXT, st.one_of(st.none(), st.integers(1, 9999)))
def test_times_in_any_text_are_utc_disjoint_and_in_order(text, year):
    got = extract_times(text, year)

    assert all(t.at.utcoffset() == timedelta(0) for t in got)
    assert all(0 <= t.start < t.end <= len(text) for t in got)
    assert all(a.end <= b.start for a, b in zip(got, got[1:]))


@pytest.mark.unit
@pytest.mark.slow
@DEEP
@given(st.one_of(iso_times(), mail_times()))
def test_iso_and_mail_times_read_back_for_many_instants(case):
    """The two round trips above, over ten times as many instants (about 10 s)."""
    text, at, precision = case[0], case[-2], case[-1]

    assert [(t.at, t.precision) for t in extract_times(text)] == [(at, precision)]


# ---- boundaries -------------------------------------------------------------------------------


@pytest.mark.unit
@pytest.mark.parametrize(
    ("text", "year", "expected"),
    [
        ("2024-02-29T10:00:00Z", None, "2024-02-29T10:00:00+00:00"),
        ("2026-02-29T10:00:00Z", None, None),
        ("2026-04-31T10:00:00Z", None, None),
        ("2026-04-30T23:59:59Z", None, "2026-04-30T23:59:59+00:00"),
        ("2026-10-05T24:00:00Z", None, None),
        ("2026-10-05T23:60:00Z", None, None),
        ("2026-10-05T23:59:60Z", None, None),
        ("2026-13-05T10:00:00Z", None, None),
        ("2026-00-05T10:00:00Z", None, None),
        ("2026-10-00", None, None),
        ("2026-02-29", None, None),
        ("29 Feb 2024 10:00:00 +0000", None, "2024-02-29T10:00:00+00:00"),
        ("29 Feb 2026 10:00:00 +0000", None, None),
        ("Feb 29 10:00:00", 2024, "2024-02-29T10:00:00+00:00"),
        ("Feb 29 10:00:00", 2026, None),
        ("Dec 31 23:59:59", 2026, "2026-12-31T23:59:59+00:00"),
        ("Jan  1 00:00:00", 2026, "2026-01-01T00:00:00+00:00"),
    ],
)
def test_a_time_at_the_edge_of_the_calendar(text, year, expected):
    got = extract_times(text, year)

    assert [t.at.isoformat() for t in got] == ([expected] if expected else [])


@pytest.mark.unit
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("2026-10-05T10:00:00+14:00", "2026-10-04T20:00:00+00:00"),
        ("2026-10-05T10:00:00-12:00", "2026-10-05T22:00:00+00:00"),
        ("2026-10-05T10:00:00+23:59", "2026-10-04T10:01:00+00:00"),
        ("2026-10-05T10:00:00-2359", "2026-10-06T09:59:00+00:00"),
        ("2026-10-05T10:00:00+00:00", "2026-10-05T10:00:00+00:00"),
        ("2026-10-05T10:00:00-00:30", "2026-10-05T10:30:00+00:00"),
        ("5 Oct 2026 10:00:00 +1400", "2026-10-04T20:00:00+00:00"),
        ("5 Oct 2026 10:00:00 -1200", "2026-10-05T22:00:00+00:00"),
    ],
)
def test_an_offset_at_its_limit_is_applied(text, expected):
    assert [t.at.isoformat() for t in extract_times(text)] == [expected]


# ---- regressions ---------------------------------------------------------------------------


@pytest.mark.regression
@pytest.mark.parametrize(
    "text",
    ["9999-12-31T23:59:59-01:00", "0001-01-01T00:00:00+01:00", "1 Jan 0001 00:30 +0100", "31 Dec 9999 23:30 -0100"],
)
def test_a_time_whose_utc_instant_is_past_the_calendar_is_no_time(text):
    """Regression: a time at the edge of the calendar whose offset moves it past year 1 or 9999
    raised OverflowError, so the event suggestions for such a line failed with a 500."""
    assert not extract_times(text)
    assert not suggest_events(f"{text} dst=203.0.113.44")


@pytest.mark.regression
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("2026-10-05 14:31:07+05", "2026-10-05T09:31:07+00:00"),
        ("2026-10-05T14:31:07.5-03", "2026-10-05T17:31:07+00:00"),
    ],
)
def test_an_offset_in_whole_hours_is_applied(text, expected):
    """Regression: an ISO offset written as hours only (`+05`, as PostgreSQL prints it) was ignored
    and the time read as UTC."""
    assert [t.at.isoformat() for t in extract_times(text)] == [expected]


@pytest.mark.regression
@pytest.mark.parametrize("text", ["2026-10-05t14:31:07z", "2026-10-05T14:31:07z"])
def test_a_lower_case_t_or_z_keeps_the_time_and_its_seconds(text):
    """Regression: RFC 3339 allows a lower-case `t` and `z`; `2026-10-05t14:31:07z` was read as a date
    alone, and `2026-10-05T14:31:07z` lost its seconds."""
    got = extract_times(text)

    assert [(t.at.isoformat(), t.precision, t.end) for t in got] == [("2026-10-05T14:31:07+00:00", "second", 20)]


@pytest.mark.regression
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Thu, 25 Sep 2026 08:41:12 EST", "2026-09-25T13:41:12+00:00"),
        ("Thu, 25 Sep 2026 08:41:12 PDT", "2026-09-25T15:41:12+00:00"),
        ("Thu, 25 Sep 2026 08:41:12 UT", "2026-09-25T08:41:12+00:00"),
    ],
)
def test_a_mail_header_zone_name_is_applied(text, expected):
    """Regression: an RFC 2822 zone name (EST, PDT, ...) was ignored and the time read as UTC."""
    assert [t.at.isoformat() for t in extract_times(text)] == [expected]


@pytest.mark.regression
@pytest.mark.parametrize("text", ["2026-10-05T14:31:07+99:99", "2026-10-05T14:31:07+24:00"])
def test_an_offset_no_clock_has_is_not_applied(text):
    """Regression: `+99:99` was applied as an offset of 100 hours and 39 minutes."""
    got = extract_times(text)

    assert [(t.at.isoformat(), t.end) for t in got] == [("2026-10-05T14:31:07+00:00", 19)]


@pytest.mark.regression
@pytest.mark.parametrize(
    "number",
    ["1790848800.25", "1790848800.250000", "1790848800.1234567890123"],
    ids=["as-long-as-milliseconds", "six-digit-fraction", "thirteen-digit-fraction"],
)
def test_epoch_seconds_with_a_fraction_read_as_seconds(number):
    """Regression: `"ts": 1790848800.25` is 13 characters, the length of epoch milliseconds, so it was
    parsed as milliseconds and raised ValueError, failing the extraction of the whole paste or card;
    a fraction of ten digits or more was not read at all."""
    got = extract_times(f'{{"ts": {number}, "uid": "C1"}}')

    assert [(t.at.isoformat(), t.precision) for t in got] == [("2026-10-01T10:00:00+00:00", "second")]
