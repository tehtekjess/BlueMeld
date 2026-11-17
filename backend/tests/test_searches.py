"""What a search covered (SPEC 4.24), below the API: a link to a search is an http or https address
with a host and no control characters, at most 2,000 characters once trimmed; a time span neither
ends in the future past the clock skew nor runs backwards."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Final

import pytest

from bluemeld.boards import searches
from bluemeld.boards.searches import Search, TimeSpan, checked_link, search_meta, span_meta
from bluemeld.core.request_errors import InputError

pytestmark = pytest.mark.unit

NOW: Final = datetime(2026, 10, 20, 12, 0, tzinfo=timezone.utc)
HOST: Final = "https://splunk.corp.example/"


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(searches, "utcnow", lambda: NOW)


@pytest.mark.parametrize(
    ("link", "kept"),
    [
        ("https://splunk.corp.example/en-US/app/search?sid=1", "https://splunk.corp.example/en-US/app/search?sid=1"),
        ("HTTP://kibana.corp.example:5601/app", "HTTP://kibana.corp.example:5601/app"),
        ("https://[2001:db8::1]/search", "https://[2001:db8::1]/search"),
        ("  https://falcon.example/x \n", "https://falcon.example/x"),
        ("   ", ""),
    ],
    ids=["https", "http-with-port", "ipv6-host", "padded", "blank"],
)
def test_an_http_or_https_link_with_a_host_is_kept_trimmed(link, kept):
    assert checked_link(link) == kept


@pytest.mark.parametrize(
    "link",
    [
        "javascript:alert(1)",
        "ftp://files.corp.example/x",
        "file:///c:/logs",
        "splunk.corp.example/search",
        "https://",
        "https://:80/x",
        "https://user@/x",
        "http://[::1",
        "https://splunk.corp.example/a\tb",
        "https://splunk.corp.example/a\nb",
        "https://splunk.corp.example/a\x7fb",
        "https://splunk.corp.example/a\x85b",
        "https://splunk.corp.example/a\x00b",
    ],
    ids=[
        "javascript",
        "ftp",
        "file",
        "no-scheme",
        "nothing-after-the-scheme",
        "port-without-host",
        "user-without-host",
        "bad-ipv6",
        "tab",
        "line-break",
        "delete",
        "next-line",
        "nul",
    ],
)
def test_any_other_link_is_refused_with_a_sentence(link):
    with pytest.raises(InputError, match=f"^{searches.BAD_LINK}$"):
        checked_link(link)


def test_a_link_may_be_2000_characters_long_once_trimmed_but_no_longer():
    at_limit = HOST + "q" * (searches.LINK_MAX_CHARS - len(HOST))

    assert checked_link(f"  {at_limit}  ") == at_limit
    with pytest.raises(InputError, match="^The link to the search can have at most 2,000 characters$"):
        checked_link(at_limit + "q")


@pytest.mark.parametrize(
    ("span", "detail"),
    [
        (TimeSpan(start=NOW + timedelta(minutes=5, seconds=1)), searches.START_IN_FUTURE),
        (TimeSpan(end=NOW + timedelta(minutes=5, seconds=1)), searches.END_IN_FUTURE),
        (TimeSpan(NOW - timedelta(hours=1), NOW - timedelta(hours=1, seconds=1)), searches.SPAN_BACKWARDS),
    ],
    ids=["start-in-the-future", "end-in-the-future", "backwards"],
)
def test_a_span_in_the_future_or_backwards_is_refused(span, detail):
    with pytest.raises(InputError, match=f"^{detail}$"):
        span_meta(span)


def test_a_span_is_kept_in_utc_and_reaches_the_clock_skew():
    start = datetime(2026, 10, 20, 14, 0, tzinfo=timezone(timedelta(hours=2)))

    assert span_meta(TimeSpan(start, NOW + timedelta(minutes=5))) == {
        "span_from": "2026-10-20T12:00:00Z",
        "span_to": "2026-10-20T12:05:00Z",
    }


def test_a_query_card_keeps_only_the_search_details_given():
    assert search_meta(Search(TimeSpan(end=NOW), " ")) == {"span_to": "2026-10-20T12:00:00Z"}
    assert search_meta(Search()) == {}
