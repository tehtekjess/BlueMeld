"""Checks and search details (SPEC 2.2, 4.23, 4.24). A check: what the team looked for and found
nothing, or couldn't look for; logging one with each outcome and reason, the time span searched, what
is refused and its sentence, who may log one, and what a check is not (evidence, the source of
events, or a TTP report's citation). A query card's search details: the time span it searched and a
link to the search, saved by Add findings with the query card and changed afterwards by the card's
author. The rules of a link and a span themselves are in test_searches.py."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Final

import pytest

from bluemeld import realtime
from bluemeld.boards import searches
from bluemeld.boards.checks import CHECK_HOLDS_NO_EVENTS, CHECK_NOT_CITED

from small_org import SmallOrg

# The time it is, as far as a time span is concerned.
NOW: Final = datetime(2026, 10, 20, 12, 0, tzinfo=timezone.utc)
CHECK: Final = {
    "what": "Looked for other hosts calling 198.51.100.140",
    "platform": "Splunk",
    "query": "index=proxy dest=198.51.100.140 | stats count by src",
    "span_from": "2026-10-01T00:00:00Z",
    "span_to": "2026-10-02T00:00:00Z",
    "data_source": "proxy logs",
    "outcome": "nothing_found",
}
# Each limit of a check (SPEC 6.1): exactly at it, and one past it.
LIMITS: Final = ["what", "platform", "query", "data_source", "reason_text"]
AT_THE_LIMITS: Final = [
    {"what": "w" * 2_000},
    {"platform": "p" * 120},
    {"query": "q" * 20_000},
    {"data_source": "d" * 120},
    {"outcome": "could_not_check", "reason": "other", "reason_text": "r" * 300},
]
ONE_PAST_THE_LIMITS: Final = [
    {"what": "w" * 2_001},
    {"platform": "p" * 121},
    {"query": "q" * 20_001},
    {"data_source": "d" * 121},
    {"outcome": "could_not_check", "reason": "other", "reason_text": "r" * 301},
]
LINK: Final = "https://splunk.corp.example/en-US/app/search/search?sid=1729.42"
SEARCH: Final = {"span_from": "2026-10-01T00:00:00Z", "span_to": "2026-10-02T00:00:00Z", "link": LINK}
FINDINGS: Final = {
    "source": "Splunk",
    "query": "index=proxy dest=198.51.100.140",
    "text": "2026-10-01T10:00:00Z proxy src=WKS-OPS-11 dst=198.51.100.140",
}
NO_QUERY: Final = "Give the search you ran: the time span and the link belong to its query card"


@pytest.fixture
def org(app, db, monkeypatch) -> SmallOrg:
    """The small organization, its clock frozen at `NOW` as far as a time span is concerned."""
    monkeypatch.setattr(searches, "utcnow", lambda: NOW)
    return SmallOrg(app, db)


@pytest.fixture
def board(org: SmallOrg) -> str:
    created = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Proxy hunt"})
    return str(created["investigation"]["id"])


@pytest.fixture
def query(org: SmallOrg, board: str) -> Any:
    """A query card the lead wrote in the composer."""
    body = {"body": FINDINGS["query"], "kind": "query", "meta": {"platform": "Splunk"}}
    return org.lead.ok("post", f"/v1/investigations/{board}/cards", json=body)


def _check(**changes: Any) -> dict[str, Any]:
    return {**CHECK, **changes}


def _checks(org: SmallOrg, board: str) -> list[Any]:
    return [c for c in org.lead.ok("get", f"/v1/investigations/{board}/cards") if c["kind"] == "check"]


def _log(org: SmallOrg, board: str, **changes: Any) -> Any:
    return org.lead.request("post", f"/v1/investigations/{board}/checks", json=_check(**changes))


def _searched(org: SmallOrg, board: str) -> list[Any]:
    """The board's query and excerpt cards."""
    return [c for c in org.lead.ok("get", f"/v1/investigations/{board}/cards") if c["kind"] in {"query", "excerpt"}]


def _at(delta: timedelta) -> str:
    return (NOW + delta).isoformat().replace("+00:00", "Z")


# ---- logging a check ----------------------------------------------------------------------


def test_a_check_that_found_nothing_is_a_card_with_its_search_and_outcome(org, board):
    logged = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)

    [card] = _checks(org, board)
    assert card["id"] == logged["id"]
    assert (card["body"], card["author_role"], card["evidence"]) == (CHECK["what"], "investigator", None)
    assert card["meta"] == {
        "platform": "Splunk",
        "query": CHECK["query"],
        "span_from": "2026-10-01T00:00:00Z",
        "span_to": "2026-10-02T00:00:00Z",
        "data_source": "proxy logs",
        "outcome": "nothing_found",
        "reason": None,
        "reason_text": "",
    }
    assert [c["value"] for c in card["chips"]] == ["198.51.100.140"]  # its text is read for values like any card


@pytest.mark.parametrize(
    ("reason", "reason_text"),
    [("no_data", ""), ("no_telemetry", "No sensor on the payroll servers"), ("no_access", ""), ("other", "Rolled")],
)
def test_a_check_that_couldnt_be_run_keeps_its_reason(org, board, reason, reason_text):
    changes = {"outcome": "could_not_check", "reason": reason, "reason_text": reason_text}

    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=_check(**changes))

    assert {k: card["meta"][k] for k in ("outcome", "reason", "reason_text")} == changes


def test_a_check_needs_only_what_where_and_its_outcome(org, board):
    body = {"what": "Looked for the loader on FS-02", "platform": "CrowdStrike", "outcome": "nothing_found"}

    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=body)

    assert card["meta"] == {
        "platform": "CrowdStrike",
        "query": "",
        "span_from": None,
        "span_to": None,
        "data_source": "",
        "outcome": "nothing_found",
        "reason": None,
        "reason_text": "",
    }


def test_a_time_span_without_an_offset_is_read_as_utc_and_either_end_may_be_missing(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=_check(span_from="2026-10-01T08:30"))
    only_end = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=_check(span_from=None))

    assert (card["meta"]["span_from"], card["meta"]["span_to"]) == ("2026-10-01T08:30:00Z", "2026-10-02T00:00:00Z")
    assert (only_end["meta"]["span_from"], only_end["meta"]["span_to"]) == (None, "2026-10-02T00:00:00Z")


@pytest.mark.parametrize(
    ("changes", "detail"),
    [
        ({"what": "  "}, "Say what you checked"),
        ({"platform": " "}, "Say where you checked"),
        ({"reason": "no_data"}, "Only a check that couldn't be run has a reason"),
        ({"reason_text": "Nothing at all"}, "Only a check that couldn't be run has a reason"),
        ({"outcome": "could_not_check"}, "Say why the check couldn't be run"),
        ({"outcome": "could_not_check", "reason": "other", "reason_text": " "}, "Say what stopped the check"),
        ({"span_from": "2026-10-02T00:00:00Z", "span_to": "2026-10-01T23:59:59Z"}, searches.SPAN_BACKWARDS),
    ],
    ids=[
        "no-what",
        "no-platform",
        "reason-found-nothing",
        "words-found-nothing",
        "no-reason",
        "other-no-words",
        "back",
    ],
)
def test_a_check_is_refused_with_a_sentence_and_nothing_is_saved(org, board, changes, detail):
    r = _log(org, board, **changes)

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert _checks(org, board) == []


@pytest.mark.parametrize(
    "changes", [{"outcome": "found_it"}, {"outcome": "could_not_check", "reason": "lazy"}], ids=["outcome", "reason"]
)
def test_an_unknown_outcome_or_reason_is_refused(org, board, changes):
    assert _log(org, board, **changes).status_code == 422
    assert _checks(org, board) == []


def test_a_span_may_start_and_end_at_the_same_instant(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=_check(span_to=CHECK["span_from"]))

    assert card["meta"]["span_to"] == card["meta"]["span_from"]


@pytest.mark.parametrize("end", ["span_from", "span_to"])
def test_a_span_may_reach_the_clock_skew_but_no_further(org, board, end):
    other = {"span_from": None} if end == "span_to" else {"span_to": None}
    skew = timedelta(minutes=5)

    at_skew = _log(org, board, **other, **{end: _at(skew)})
    past_skew = _log(org, board, **other, **{end: _at(skew + timedelta(seconds=1))})

    detail = searches.START_IN_FUTURE if end == "span_from" else searches.END_IN_FUTURE
    assert at_skew.status_code == 201
    assert (past_skew.status_code, past_skew.json()["detail"]) == (422, detail)


@pytest.mark.parametrize("changes", AT_THE_LIMITS, ids=LIMITS)
def test_a_check_takes_every_field_at_its_limit(org, board, changes):
    assert _log(org, board, **changes).status_code == 201


@pytest.mark.parametrize("changes", ONE_PAST_THE_LIMITS, ids=LIMITS)
def test_a_check_refuses_every_field_one_past_its_limit(org, board, changes):
    assert _log(org, board, **changes).status_code == 422
    assert _checks(org, board) == []


# ---- who logs one, and where --------------------------------------------------------------


def test_an_investigator_on_the_team_logs_a_check(org, board):
    hunter = org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])

    card = hunter.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)

    assert (card["author_name"], card["kind"]) == ("Hunter", "check")


def test_checks_are_the_teams(org, board):
    url = f"/v1/investigations/{board}/checks"

    assert org.intel_lead.request("post", url, json=CHECK).status_code == 403
    assert org.mgmt.request("post", url, json=CHECK).status_code == 404
    assert _checks(org, board) == []


def test_a_closed_board_refuses_a_check(org, board):
    org.lead.ok("post", f"/v1/investigations/{board}/close", json={"reason": "done"})

    r = _log(org, board)

    assert r.status_code == 409
    assert _checks(org, board) == []


def test_a_merged_board_refuses_a_check(org, board):
    survivor = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Proxy hunt, too"})
    org.lead.ok("post", f"/v1/investigations/{board}/merge", json={"into_id": survivor["investigation"]["id"]})

    r = _log(org, board)

    assert (r.status_code, r.json()["detail"]) == (409, "The board is closed")
    assert _checks(org, board) == []


def test_a_check_is_announced_on_the_board(org, board, monkeypatch):
    sent: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: sent.append((topic, dict(payload))))

    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)

    assert ("card", card["id"]) in {(p["type"], p.get("card_id")) for t, p in sent if t == f"inv:{board}"}


def test_posting_a_check_as_an_ordinary_card_posts_a_note(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/cards", json={"body": "x", "kind": "check"})

    assert card["kind"] == "note"


# ---- what a check is, and isn't -----------------------------------------------------------


def test_a_check_is_never_evidence(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)

    r = org.lead.request("post", f"/v1/cards/{card['id']}/promote-evidence", json={})

    detail = "A check records a search that found nothing, so it is never evidence"
    assert (r.status_code, r.json()["detail"]) == (409, detail)
    assert org.lead.ok("get", f"/v1/investigations/{board}/evidence") == []


def test_its_author_rewords_a_check_but_not_to_nothing(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)

    emptied = org.lead.request("patch", f"/v1/cards/{card['id']}", json={"body": " "})
    reworded = org.lead.ok("patch", f"/v1/cards/{card['id']}", json={"body": "Looked for 198.51.100.141 too"})

    assert (emptied.status_code, emptied.json()["detail"]) == (422, "Say what you checked")
    assert (reworded["body"], reworded["meta"]) == ("Looked for 198.51.100.141 too", card["meta"])


def test_no_events_are_suggested_from_a_check(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=_check(what="2026-10-01T10:00:00Z beacons"))

    r = org.lead.request("post", f"/v1/investigations/{board}/events/suggest", json={"card_id": card["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, CHECK_HOLDS_NO_EVENTS)


def test_no_event_is_made_from_a_check(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)
    event = {"kind": "other", "occurred_at": "2026-10-01T10:00:00Z", "description_analyst": "x", "card_id": card["id"]}

    r = org.lead.request("post", f"/v1/investigations/{board}/events", json=event)

    assert (r.status_code, r.json()["detail"]) == (422, CHECK_HOLDS_NO_EVENTS)
    assert org.lead.ok("get", f"/v1/investigations/{board}/events") == []


def test_a_ttp_report_cites_no_check(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)
    report = {"attack_id": "T1071.001", "card_ids": [card["id"]]}

    r = org.lead.request("post", f"/v1/investigations/{board}/ttp-reports", json=report)

    assert (r.status_code, r.json()["detail"]) == (422, CHECK_NOT_CITED)
    assert org.lead.ok("get", f"/v1/investigations/{board}/ttp-reports") == []


def test_a_lead_deletes_a_check_a_team_member_logged(org, board):
    hunter = org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    card = hunter.ok("post", f"/v1/investigations/{board}/checks", json=CHECK)

    org.lead.ok("delete", f"/v1/cards/{card['id']}")

    assert _checks(org, board) == []


# ---- a query card's search: Add findings --------------------------------------------------


def test_findings_put_the_span_and_the_link_on_the_query_card(org, board):
    saved = org.lead.ok("post", f"/v1/investigations/{board}/findings", json={**FINDINGS, **SEARCH})

    query = next(c for c in _searched(org, board) if c["id"] == saved["query_card_id"])
    assert query["meta"] == {"platform": "Splunk", **SEARCH}


def test_findings_without_a_span_or_link_keep_the_query_card_as_it_was(org, board):
    saved = org.lead.ok("post", f"/v1/investigations/{board}/findings", json={**FINDINGS, "span_from": None})

    query = next(c for c in _searched(org, board) if c["id"] == saved["query_card_id"])
    assert query["meta"] == {"platform": "Splunk"}


@pytest.mark.parametrize(
    ("changes", "detail"),
    [
        ({"query": None, "link": LINK}, NO_QUERY),
        ({"query": " ", "span_to": "2026-10-02T00:00:00Z"}, NO_QUERY),
        ({"link": "ftp://files.corp.example/search"}, searches.BAD_LINK),
        ({"span_from": "2026-10-03T00:00:00Z", "span_to": "2026-10-02T00:00:00Z"}, searches.SPAN_BACKWARDS),
        ({"span_to": "2026-10-21T00:00:00Z"}, searches.END_IN_FUTURE),
    ],
    ids=["link-no-query", "span-blank-query", "ftp-link", "backwards", "future"],
)
def test_findings_with_a_bad_search_save_nothing(org, board, changes, detail):
    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json={**FINDINGS, **changes})

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert _searched(org, board) == []


# ---- a query card's search: its author changes it -----------------------------------------


def test_the_author_sets_a_query_cards_span_and_link_and_its_platform_stays(org, board, query):
    card = org.lead.ok("patch", f"/v1/cards/{query['id']}", json={"search": SEARCH})

    assert card["meta"] == {"platform": "Splunk", **SEARCH}
    assert card["body"] == FINDINGS["query"]


def test_new_search_details_replace_the_old_and_empty_ones_clear_them(org, board, query):
    org.lead.ok("patch", f"/v1/cards/{query['id']}", json={"search": SEARCH})

    narrowed = org.lead.ok("patch", f"/v1/cards/{query['id']}", json={"search": {"span_to": "2026-10-01T12:00Z"}})
    cleared = org.lead.ok("patch", f"/v1/cards/{query['id']}", json={"search": {}})

    assert narrowed["meta"] == {"platform": "Splunk", "span_to": "2026-10-01T12:00:00Z"}
    assert cleared["meta"] == {"platform": "Splunk"}


def test_a_link_is_kept_trimmed(org, board, query):
    card = org.lead.ok("patch", f"/v1/cards/{query['id']}", json={"search": {"link": f"  {LINK}  "}})

    assert card["meta"]["link"] == LINK


@pytest.mark.parametrize(
    ("link", "detail"),
    [
        ("javascript:alert(1)", searches.BAD_LINK),
        ("https://:80/x", searches.BAD_LINK),
        ("https://splunk.corp.example/a\nb", searches.BAD_LINK),
        (f"  https://s.example/{'q' * 1_983}  ", searches.LONG_LINK),
    ],
    ids=["javascript", "no-host", "control-character", "2001-characters-once-trimmed"],
)
def test_any_other_link_is_refused_with_a_sentence(org, board, query, link, detail):
    r = org.lead.request("patch", f"/v1/cards/{query['id']}", json={"search": {"link": link}})

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert org.lead.ok("get", f"/v1/investigations/{board}/cards")[0]["meta"] == {"platform": "Splunk"}


def test_a_query_that_is_evidence_still_takes_its_search_details(org, board, query):
    org.lead.ok("post", f"/v1/cards/{query['id']}/promote-evidence", json={"caption": "the search"})

    card = org.lead.ok("patch", f"/v1/cards/{query['id']}", json={"search": SEARCH})

    assert card["meta"] == {"platform": "Splunk", **SEARCH}
    assert card["evidence"]["caption"] == "the search"


def test_a_closed_board_keeps_its_query_cards_search(org, board, query):
    org.lead.ok("post", f"/v1/investigations/{board}/close", json={"reason": "done"})

    r = org.lead.request("patch", f"/v1/cards/{query['id']}", json={"search": SEARCH})

    assert (r.status_code, r.json()["detail"]) == (409, "The board is closed")
    assert org.lead.ok("get", f"/v1/investigations/{board}/cards")[0]["meta"] == {"platform": "Splunk"}


def test_only_the_author_changes_a_query_cards_search(org, board, query):
    hunter = org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])

    r = hunter.request("patch", f"/v1/cards/{query['id']}", json={"search": SEARCH})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the author can edit this card")


def test_only_a_query_card_has_a_search(org, board):
    note = org.lead.ok("post", f"/v1/investigations/{board}/cards", json={"body": "Pulling proxy logs"})

    r = org.lead.request("patch", f"/v1/cards/{note['id']}", json={"search": SEARCH})

    detail = "Only a query card records the time span and the link of its search"
    assert (r.status_code, r.json()["detail"]) == (422, detail)
