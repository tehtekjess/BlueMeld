"""Add findings (SPEC 4.23; Part 9, "Add findings"): reading pasted output for its values and events
(`/findings/preview`), and saving it all in one transaction (`/findings`)."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Final

import pytest

from bluemeld import realtime

from small_org import SmallOrg

LOG = (
    "2026-10-01T10:00:00Z proxy src=WKS-OPS-11 dst=198.51.100.140 user=CORP\\r.lopez action=allowed\n"
    "2026-10-01T10:05:00Z proxy src=WKS-OPS-11 dst=198.51.100.140 user=CORP\\r.lopez action=allowed\n"
)
QUERY = "index=proxy dest=198.51.100.140 | table _time src dest user"
EMAIL = (
    "From: billing@invoices.example\n"
    "To: r.lopez@corp.example\n"
    "Subject: Overdue invoice 4471\n"
    "Date: Thu, 01 Oct 2026 09:41:12 +0000\n"
    "\n"
    "Please see hxxps://invoices[.]example/pay\n"
)
IP: Final = {"type": "ip", "value": "10.0.0.1"}
# Each limit of a save (SPEC 6.1), as a change to the save body: exactly at it, and one past it.
LIMITS: Final = ["text", "query", "source", "caption", "values", "events", "values-of-one-event"]
AT_THE_LIMITS: Final = [
    {"text": "x" * 500_000},
    {"query": "q" * 20_000},
    {"source": "s" * 120},
    {"caption": "c" * 2_000},
    {"observables": [IP] * 500},
    {"events": [{}] * 200},
    {"events": [{"observables": [IP] * 100}]},
]
ONE_PAST_THE_LIMITS: Final = [
    {"text": "x" * 500_001},
    {"query": "q" * 20_001},
    {"source": "s" * 121},
    {"caption": "c" * 2_001},
    {"observables": [IP] * 501},
    {"events": [{}] * 201},
    {"events": [{"observables": [IP] * 101}]},
]


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def board(org: SmallOrg) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Proxy beacon"})[
            "investigation"
        ]["id"]
    )


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    """Every message the bus broadcasts during the test: (topic, payload)."""
    out: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: out.append((topic, dict(payload))))
    return out


def _preview(org: SmallOrg, board: str, text: str, **extra: Any) -> Any:
    return org.lead.ok("post", f"/v1/investigations/{board}/findings/preview", json={"text": text, **extra})


def _value(preview: Any, value: str) -> Any:
    return next(o for o in preview["observables"] if o["value"] == value)


def _findings(**changes: Any) -> dict[str, Any]:
    """A save body: the log from Splunk with its search, one value flagged, and both events."""
    body: dict[str, Any] = {
        "source": "Splunk",
        "query": QUERY,
        "text": LOG,
        "caption": "Proxy hits from WKS-OPS-11",
        "observables": [
            {"type": "ip", "value": "198.51.100.140", "ioc": True},
            {"type": "host", "subtype": "hostname", "value": "WKS-OPS-11", "ioc": False},
        ],
        "events": [
            {
                "occurred_at": "2026-10-01T10:00:00Z",
                "precision": "second",
                "kind": "connection",
                "source": {"type": "host", "value": "WKS-OPS-11"},
                "target": {"type": "ip", "value": "198.51.100.140"},
                "description_analyst": "WKS-OPS-11 reached 198.51.100.140",
            },
            {
                "occurred_at": "2026-10-01T10:05:00Z",
                "precision": "second",
                "kind": "connection",
                "source": {"type": "host", "value": "WKS-OPS-11"},
                "target": {"type": "ip", "value": "198.51.100.140"},
                "description_analyst": "WKS-OPS-11 reached 198.51.100.140 again",
            },
        ],
    }
    return {**body, **changes}


def _board_contents(org: SmallOrg, board: str) -> tuple[list[Any], list[Any], list[Any], list[Any]]:
    """The board's team cards, evidence, observables and events."""
    cards = [c for c in org.lead.ok("get", f"/v1/investigations/{board}/cards") if c["kind"] in {"query", "excerpt"}]
    return (
        cards,
        org.lead.ok("get", f"/v1/investigations/{board}/evidence"),
        org.lead.ok("get", f"/v1/investigations/{board}/observables"),
        org.lead.ok("get", f"/v1/investigations/{board}/events"),
    )


def _stored_objects(tmp_env: Any) -> int:
    return sum(1 for f in Path(tmp_env["objects"]).rglob("*") if f.is_file())


# ---- the preview --------------------------------------------------------------------------


def test_preview_reads_the_values_and_suggests_one_event_per_timestamped_line(org, board):
    out = _preview(org, board, LOG, source="Splunk")

    assert {(o["type"], o["value"]) for o in out["observables"]} == {
        ("host", "WKS-OPS-11"),
        ("ip", "198.51.100.140"),
        ("user", "CORP\\r.lopez"),
    }
    assert [e["occurred_at"] for e in out["events"]] == ["2026-10-01T10:00:00Z", "2026-10-01T10:05:00Z"]
    assert out["events"][0]["source"] == {"type": "host", "value": "WKS-OPS-11"}
    assert out["events"][0]["target"] == {"type": "ip", "value": "198.51.100.140"}
    assert out["evidence_type"] == "log"
    assert out["caption"] == "Log excerpt from Splunk: 2 lines, 2026-10-01 10:00 to 10:05 UTC"


def test_preview_saves_nothing(org, board):
    _preview(org, board, LOG)

    assert _board_contents(org, board) == ([], [], [], [])


def test_preview_says_which_values_the_board_has_which_name_systems_and_which_are_common(org, board):
    org.lead.ok("post", f"/v1/investigations/{board}/observables", json={"type": "ip", "value": "198.51.100.140"})
    org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/systems", json={"identifiers": [{"type": "host", "value": "WKS-OPS-11"}]}
    )
    user = org.lead.ok(
        "post", f"/v1/investigations/{board}/observables", json={"type": "user", "value": "CORP\\r.lopez"}
    )
    org.lead.ok("patch", f"/v1/observables/{user['id']}", json={"common": True})

    out = _preview(org, board, LOG)

    flags = {o["value"]: (o["on_board"], o["known_system"], o["common"]) for o in out["observables"]}
    assert flags == {
        "198.51.100.140": (True, False, False),
        "WKS-OPS-11": (False, True, False),
        "CORP\\r.lopez": (True, False, True),
    }


def test_preview_hints_which_values_are_usually_iocs(org, board):
    out = _preview(org, board, LOG)

    assert _value(out, "198.51.100.140")["ioc_candidate"] is True
    assert _value(out, "WKS-OPS-11")["ioc_candidate"] is False


@pytest.mark.regression
def test_preview_calls_only_the_teams_own_systems_known(org, board):
    """Regression: the attacker's address read as a known system, because another board had named it."""
    org.lead.ok(
        "post",
        f"/v1/investigations/{board}/events",
        json={
            "occurred_at": "2026-10-01T10:00:00Z",
            "kind": "connection",
            "source": {"type": "host", "value": "WKS-OPS-11"},
            "target": {"type": "ip", "value": "198.51.100.140"},
            "description_analyst": "beacon",
        },
    )
    systems = {s["label"]: s["band"] for s in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems")}
    assert systems == {"WKS-OPS-11": "blue", "198.51.100.140": "grey"}

    out = _preview(org, board, LOG)

    assert _value(out, "WKS-OPS-11")["known_system"] is True
    assert _value(out, "198.51.100.140")["known_system"] is False


def test_preview_knows_a_merged_system_by_where_it_is_now(org, board):
    """An outside address is the team's own once its system is merged into one that a person put in blue space."""
    url = f"/v1/workspaces/{org.ws_id}/systems"
    host = org.lead.ok("post", url, json={"identifiers": [{"type": "host", "value": "VPN-GW"}]})
    address = org.lead.ok("post", url, json={"identifiers": [{"type": "ip", "value": "198.51.100.140"}]})
    org.lead.ok("post", f"/v1/systems/{host['id']}/merge", json={"system_ids": [address["id"]]})
    assert _value(_preview(org, board, LOG), "198.51.100.140")["known_system"] is False

    org.lead.ok("patch", f"/v1/systems/{host['id']}", json={"band": "blue"})

    assert _value(_preview(org, board, LOG), "198.51.100.140")["known_system"] is True


@pytest.mark.regression
def test_preview_does_not_hint_that_the_organizations_own_names_are_iocs(org, board):
    """Regression: the address of the person who got the mail read as "usually an IOC"."""
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"internal_domains": ["corp.example"]}})
    text = f"{EMAIL}Reply to it@help.corp.example or https://portal.corp.example/help, not pay@notcorp.example\n"

    out = _preview(org, board, text)

    hinted = {o["value"] for o in out["observables"] if o["ioc_candidate"]}
    own = {"r.lopez@corp.example", "it@help.corp.example", "https://portal.corp.example/help"}
    assert own <= {o["value"] for o in out["observables"]}
    assert not own & hinted
    assert {"billing@invoices.example", "https://invoices.example/pay", "pay@notcorp.example"} <= hinted


def test_preview_of_an_email_is_one_delivery_captioned_by_its_subject(org, board):
    out = _preview(org, board, EMAIL, source="Email")

    assert [e["kind"] for e in out["events"]] == ["delivery"]
    assert out["evidence_type"] == "email"
    assert out["caption"] == 'Email: "Overdue invoice 4471"'


def test_preview_of_empty_text_finds_nothing(org, board):
    out = _preview(org, board, "")

    assert out["observables"] == [] and out["events"] == []
    assert out["caption"] == "Pasted output: 0 lines"


def test_preview_is_for_the_team(org, board):
    url = f"/v1/investigations/{board}/findings/preview"

    assert org.intel_lead.request("post", url, json={"text": LOG}).status_code == 403
    assert org.mgmt.request("post", url, json={"text": LOG}).status_code == 404


# ---- saving -------------------------------------------------------------------------------


def test_save_makes_the_query_card_the_excerpt_its_evidence_the_tags_and_the_events(org, board):
    saved = org.lead.ok("post", f"/v1/investigations/{board}/findings", json=_findings())

    cards, evidence, observables, events = _board_contents(org, board)
    query, excerpt = (next(c for c in cards if c["id"] == saved[k]) for k in ("query_card_id", "card_id"))
    assert query["kind"] == "query" and query["body"] == QUERY and query["meta"] == {"platform": "Splunk"}
    assert excerpt["kind"] == "excerpt" and excerpt["reply_to_id"] == query["id"]
    assert excerpt["meta"] == {"source": "Splunk"} and excerpt["body"] == LOG
    assert [(e["id"], e["caption"]) for e in evidence] == [(saved["evidence_id"], "Proxy hits from WKS-OPS-11")]
    assert excerpt["evidence"]["id"] == saved["evidence_id"]
    tagged = {o["value"]: o for o in observables}
    assert saved["evidence_id"] in tagged["198.51.100.140"]["evidence_ids"]
    assert saved["evidence_id"] in tagged["WKS-OPS-11"]["evidence_ids"]
    assert [e["id"] for e in events] == saved["event_ids"]
    assert all(e["card_id"] == excerpt["id"] and e["evidence_ids"] == [saved["evidence_id"]] for e in events)


def test_save_without_a_query_posts_the_excerpt_alone_with_a_guessed_caption(org, board):
    saved = org.lead.ok(
        "post", f"/v1/investigations/{board}/findings", json=_findings(query=None, caption=None, events=[])
    )

    cards, evidence, _, events = _board_contents(org, board)
    assert saved["query_card_id"] is None and [c["id"] for c in cards] == [saved["card_id"]]
    assert cards[0]["reply_to_id"] is None
    assert evidence[0]["caption"] == "Log excerpt from Splunk: 2 lines"
    assert events == []


def test_save_tags_only_the_chosen_values(org, board):
    org.lead.ok("post", f"/v1/investigations/{board}/findings", json=_findings(observables=[], events=[]))

    _, _, observables, _ = _board_contents(org, board)
    assert observables == []


@pytest.mark.parametrize(
    ("mode", "state"),
    [("fusion_confirms", "candidate"), ("review_cell", "yes")],
    ids=["fusion-confirms", "review-cell"],
)
def test_a_flagged_value_follows_the_organizations_ioc_mode(org, board, mode, state):
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"ioc_mode": mode}})

    org.lead.ok("post", f"/v1/investigations/{board}/findings", json=_findings(events=[]))

    _, _, observables, _ = _board_contents(org, board)
    iocs = {o["value"]: o["ioc"] for o in observables}
    assert iocs == {"198.51.100.140": state, "WKS-OPS-11": "unassessed"}


def test_one_refused_event_saves_nothing_and_says_which_event(org, board, tmp_env):
    events = _findings()["events"]
    events[1]["target"] = {"type": "ip", "value": "198.51.100.0/24"}
    stored = _stored_objects(tmp_env)

    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(events=events))

    assert r.status_code == 422
    assert r.json()["detail"].startswith("Event 2: A range of addresses is a subnet, not a system")
    assert _board_contents(org, board) == ([], [], [], [])
    assert _stored_objects(tmp_env) == stored


def test_one_refused_value_saves_nothing(org, board):
    values = [*_findings()["observables"], {"type": "ip", "value": "999.1.1.1", "ioc": False}]

    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(observables=values))

    assert r.status_code == 422
    assert _board_contents(org, board) == ([], [], [], [])


@pytest.mark.parametrize(
    ("changes", "detail"),
    [({"text": "   "}, "Paste what you found"), ({"source": " "}, "Say where you found this")],
    ids=["blank-text", "blank-source"],
)
def test_save_refuses_a_blank_text_or_source_and_says_what_is_missing(org, board, changes, detail):
    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(**changes))

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert _board_contents(org, board) == ([], [], [], [])


@pytest.mark.parametrize("changes", AT_THE_LIMITS, ids=LIMITS)
def test_save_takes_every_field_at_its_limit(org, board, changes):
    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(**changes))

    assert r.status_code == 201


@pytest.mark.parametrize("changes", ONE_PAST_THE_LIMITS, ids=LIMITS)
def test_save_refuses_every_field_one_past_its_limit(org, board, changes):
    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(**changes))

    assert r.status_code == 422
    assert _board_contents(org, board) == ([], [], [], [])


def test_preview_takes_text_and_source_at_their_limits(org, board):
    body = {"text": "x" * 500_000, "source": "s" * 120}

    r = org.lead.request("post", f"/v1/investigations/{board}/findings/preview", json=body)

    assert r.status_code == 200


@pytest.mark.parametrize(("text", "source"), [("x" * 500_001, ""), ("x", "s" * 121)], ids=["text", "source"])
def test_preview_refuses_text_or_source_one_past_its_limit(org, board, text, source):
    r = org.lead.request("post", f"/v1/investigations/{board}/findings/preview", json={"text": text, "source": source})

    assert r.status_code == 422


@pytest.mark.regression
def test_a_guessed_caption_spans_the_events_times_in_utc(org, board):
    """The guessed caption cut the times as sent, so events at 12:00+02:00 were captioned 12:00 UTC."""
    events = _findings()["events"]
    events[0]["occurred_at"], events[1]["occurred_at"] = "2026-10-01T12:00:00+02:00", "2026-10-01T12:05:00+02:00"

    org.lead.ok("post", f"/v1/investigations/{board}/findings", json=_findings(caption=None, events=events))

    _, evidence, _, _ = _board_contents(org, board)
    assert evidence[0]["caption"] == "Log excerpt from Splunk: 2 lines, 2026-10-01 10:00 to 10:05 UTC"


@pytest.mark.regression
def test_a_caption_the_database_refuses_leaves_no_stored_bytes(org, board, tmp_env):
    """The evidence's bytes are stored before its row is written; a caption refused when the row was
    written (it held the NUL character) left the bytes behind, though nothing else was saved."""
    stored = _stored_objects(tmp_env)

    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(caption="Proxy\u0000hits"))

    assert r.status_code == 422
    assert _board_contents(org, board) == ([], [], [], [])
    assert _stored_objects(tmp_env) == stored


def test_save_is_for_the_team(org, board):
    url = f"/v1/investigations/{board}/findings"

    assert org.intel_lead.request("post", url, json=_findings()).status_code == 403
    assert org.mgmt.request("post", url, json=_findings()).status_code == 404
    assert _board_contents(org, board) == ([], [], [], [])


def test_a_closed_board_refuses_findings(org, board):
    org.lead.ok("post", f"/v1/investigations/{board}/close", json={"reason": "done"})

    r = org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings())

    assert r.status_code == 409
    assert _board_contents(org, board) == ([], [], [], [])


def test_live_updates_go_out_once_the_save_commits(org, board, sent):
    saved = org.lead.ok("post", f"/v1/investigations/{board}/findings", json=_findings())

    on_board = {
        (p["type"], p.get("event_id") or p.get("card_id") or p.get("evidence_id"))
        for t, p in sent
        if t == f"inv:{board}"
    }
    assert {
        ("card", saved["card_id"]),
        ("card", saved["query_card_id"]),
        ("evidence", saved["evidence_id"]),
    } <= on_board
    assert {("events", i) for i in saved["event_ids"]} <= on_board
    assert ("observables", None) in on_board


def test_a_refused_save_sends_no_live_updates(org, board, sent):
    events = _findings()["events"]
    events[0]["kind"] = "not-a-kind"

    org.lead.request("post", f"/v1/investigations/{board}/findings", json=_findings(events=events))

    assert not [t for t, _ in sent if t == f"inv:{board}"]
