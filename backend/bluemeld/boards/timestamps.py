"""Timestamps in pasted or typed text: ISO 8601, mail headers (RFC 2822), Apache access logs,
month-first dates (`Oct 01 2026 10:00:00`), syslog, bare dates, and epoch seconds or milliseconds
under a time key (`"ts": 1790848800`), each with how precisely it gives the time. All times are UTC.

A date written in numbers alone with the day or the month first (`01/10/2026`) is never read: it
could be either."""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Final

from .extractor import overlaps
from .models import Precision

# An offset from UTC that a clock can have: hours 00-23, then minutes 00-59 (with or without a
# colon). ISO 8601 may give the hours alone (`+05`, as PostgreSQL prints it); RFC 2822 never does.
_HOURS = r"[+-](?:[01]\d|2[0-3])"
_MINUTES = r"[0-5]\d"
_MONTHS: Final = {m: i for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(), 1)}
# A month's English abbreviation, in a group.
_MONTH = rf"({'|'.join(_MONTHS)})"
# ISO 8601 and RFC 3339, which also allows a lower-case `t` and `z`.
RE_ISO = re.compile(
    r"\b(\d{4})[-/](\d{2})[-/](\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?"
    rf"\s*([Zz]|UTC|{_HOURS}(?::?{_MINUTES})?)?\b"
)
RE_DATE_ONLY = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b(?![Tt ]\d)")
RE_SYSLOG = re.compile(rf"\b{_MONTH}\s{{1,2}}(\d{{1,2}})\s(\d{{2}}):(\d{{2}}):(\d{{2}})\b")
# RFC 2822, as in mail headers: "Thu, 25 Sep 2026 08:41:12 +0000"
RE_RFC2822 = re.compile(
    rf"\b(\d{{1,2}})\s+{_MONTH}\s+(\d{{4}})\s+(\d{{2}}):(\d{{2}})(?::(\d{{2}}))?"
    rf"(?:\s*({_HOURS}{_MINUTES}|UTC|UT|GMT|[ECMP][SD]T)\b)?"
)
# Apache and NCSA access logs: "[01/Oct/2026:10:00:00 +0000]"
RE_NCSA = re.compile(rf"\b(\d{{1,2}})/{_MONTH}/(\d{{4}}):(\d{{2}}):(\d{{2}}):(\d{{2}})(?:\s+({_HOURS}{_MINUTES}))?")
# Month first, with the year: "Oct 01 2026 10:00:00", "Oct 1, 2026 10:00 UTC"
RE_MONTH_FIRST = re.compile(
    rf"\b{_MONTH}\s{{1,2}}(\d{{1,2}}),?\s+(\d{{4}})\s+(\d{{2}}):(\d{{2}})(?::(\d{{2}}))?"
    rf"(?:\s*({_HOURS}:?{_MINUTES}|UTC|GMT|Z)\b)?"
)
# The keys whose value is a time (ECS, Splunk, Zeek), in the order a record's time is looked for.
TIME_KEYS: Final = ("@timestamp", "timestamp", "_time", "ts", "time")
# Epoch milliseconds (13 digits, group 1) or seconds (10 digits, group 2, with a fraction of any
# length or none), only as the value of a time key: a bare ten-digit number is as likely a byte
# count or an id. Which group matched says which it is, never the length of the whole value:
# `1790848800.25` is as long as a count of milliseconds.
RE_EPOCH = re.compile(
    rf"(?<![\w@.])[\"']?(?:{'|'.join(re.escape(k) for k in TIME_KEYS)})[\"']?\s*[=:]\s*[\"']?"
    r"(?:(\d{13})|(\d{10})(?:\.\d+)?)(?![\d.])"
)
MS_PER_SECOND: Final = 1000
# Zone names that are UTC already.
UTC_NAMES: Final = ("Z", "UTC", "GMT")
OFFSET_SIGNS: Final = ("+", "-")
# RFC 2822 §4.3: the zone names a mail header may give instead of an offset, in hours east of UTC.
MAIL_ZONE_HOURS: Final = {
    "UT": 0,
    "UTC": 0,
    "GMT": 0,
    "EST": -5,
    "EDT": -4,
    "CST": -6,
    "CDT": -5,
    "MST": -7,
    "MDT": -6,
    "PST": -8,
    "PDT": -7,
}

# A wall-clock time: year, month, day, hour, minute, second.
_Clock = tuple[int, int, int, int, int, int]
# A parsed time and its precision, or None when the match is not a real date.
_Parsed = tuple[datetime, str] | None


@dataclass
class FoundTime:
    """A timestamp in the text, in UTC, and its span."""

    at: datetime
    precision: str
    start: int
    end: int


def _utc_offset(tz: str) -> timedelta:
    """A `+hh:mm`, `+hhmm`, `-hhmm` or `+hh` offset, east of UTC."""
    digits = tz[1:].replace(":", "")
    offset = timedelta(hours=int(digits[:2]), minutes=int(digits[2:4] or 0))
    return -offset if tz.startswith("-") else offset


def _iso_offset(tz: str | None) -> timedelta:
    """An ISO zone, east of UTC: none, `Z` and `UTC` are UTC."""
    return _utc_offset(tz) if tz and tz.upper() not in UTC_NAMES else timedelta(0)


def _mail_offset(tz: str | None) -> timedelta:
    """An RFC 2822 zone, east of UTC: an offset or a zone name; none is UTC."""
    if tz and tz.startswith(OFFSET_SIGNS):
        return _utc_offset(tz)
    return timedelta(hours=MAIL_ZONE_HOURS[tz] if tz else 0)


def _in_utc(fields: _Clock, offset: timedelta, precision: str) -> _Parsed:
    """A wall-clock time (year, month, day, hour, minute, second) `offset` east of UTC, in UTC;
    None when it is no real date, or when its UTC instant is outside years 1 to 9999."""
    try:
        return datetime(*fields, tzinfo=timezone.utc) - offset, precision
    except (ValueError, OverflowError):
        return None


def _iso(m: re.Match[str], _default_year: int | None) -> _Parsed:
    y, mo, d, hh, mi, ss, _frac, tz = m.groups()
    fields = (int(y), int(mo), int(d), int(hh), int(mi), int(ss or 0))
    return _in_utc(fields, _iso_offset(tz), Precision.SECOND if ss else Precision.MINUTE)


def _rfc2822(m: re.Match[str], _default_year: int | None) -> _Parsed:
    d, mon, y, hh, mi, ss, tz = m.groups()
    fields = (int(y), _MONTHS[mon], int(d), int(hh), int(mi), int(ss or 0))
    return _in_utc(fields, _mail_offset(tz), Precision.SECOND if ss else Precision.MINUTE)


def _ncsa(m: re.Match[str], _default_year: int | None) -> _Parsed:
    d, mon, y, hh, mi, ss, tz = m.groups()
    fields = (int(y), _MONTHS[mon], int(d), int(hh), int(mi), int(ss))
    return _in_utc(fields, _utc_offset(tz) if tz else timedelta(0), Precision.SECOND)


def _month_first(m: re.Match[str], _default_year: int | None) -> _Parsed:
    mon, d, y, hh, mi, ss, tz = m.groups()
    fields = (int(y), _MONTHS[mon], int(d), int(hh), int(mi), int(ss or 0))
    offset = _utc_offset(tz) if tz and tz.upper() not in UTC_NAMES else timedelta(0)
    return _in_utc(fields, offset, Precision.SECOND if ss else Precision.MINUTE)


def _epoch(m: re.Match[str], _default_year: int | None) -> _Parsed:
    """Milliseconds since 1970, or seconds (a fraction is dropped, as other formats drop it); None
    when the instant is outside what a date can hold."""
    millis, whole_seconds = m.groups()
    seconds = int(millis) // MS_PER_SECOND if millis else int(whole_seconds)
    try:
        return datetime.fromtimestamp(seconds, tz=timezone.utc), Precision.SECOND
    except (ValueError, OverflowError, OSError):
        return None


def _syslog(m: re.Match[str], default_year: int | None) -> _Parsed:
    """Syslog gives no year: `default_year`, else this year."""
    mon, d, hh, mi, ss = m.groups()
    year = default_year or datetime.now(timezone.utc).year
    try:
        dt = datetime(year, _MONTHS[mon], int(d), int(hh), int(mi), int(ss), tzinfo=timezone.utc)
    except ValueError:
        return None
    return dt, Precision.SECOND


def _date_only(m: re.Match[str], _default_year: int | None) -> _Parsed:
    try:
        return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), tzinfo=timezone.utc), Precision.DAY
    except ValueError:
        return None


# In order: a span an earlier format took is not read again by a later one.
_FORMATS: Final[tuple[tuple[re.Pattern[str], Callable[[re.Match[str], int | None], _Parsed]], ...]] = (
    (RE_ISO, _iso),
    (RE_RFC2822, _rfc2822),
    (RE_NCSA, _ncsa),
    (RE_MONTH_FIRST, _month_first),
    (RE_SYSLOG, _syslog),
    (RE_DATE_ONLY, _date_only),
    (RE_EPOCH, _epoch),
)


def extract_times(text: str, default_year: int | None = None) -> list[FoundTime]:
    """The timestamps in the text, in text order. A syslog time, which has no year, is taken to
    be in `default_year` (this year when not given)."""
    res: list[FoundTime] = []
    spans: list[tuple[int, int]] = []
    for rx, parse in _FORMATS:
        for m in rx.finditer(text):
            parsed = None if overlaps(spans, m.start(), m.end()) else parse(m, default_year)
            if parsed is not None:
                res.append(FoundTime(parsed[0], parsed[1], m.start(), m.end()))
                spans.append(m.span())
    res.sort(key=lambda t: t.start)
    return res


def parse_timestamp(text: str, default_year: int | None = None) -> FoundTime | None:
    """A selected timestamp for the tag menu's "Make event at this time"."""
    got = extract_times(text.strip(), default_year)
    return got[0] if got else None
