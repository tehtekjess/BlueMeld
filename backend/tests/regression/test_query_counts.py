"""Lists without N+1 queries: each list runs as many SQL statements however many rows it returns.

Each test reads a list, adds rows to it through the API, and reads it again: the second read must
run exactly as many statements as the first (`helpers.count_queries`). Wave 2 of the bug hunt found
the lists below each ran a few queries per row."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.integrations import webhooks
from bluemeld.integrations.models import Outbox

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, count_queries, new_board

# How many rows each test adds before it reads the list again.
MORE: Final = 6


def _statements(read: Callable[[], Any]) -> int:
    """How many SQL statements `read` runs (it reads once before counting, to warm the caches)."""
    read()
    with count_queries() as q:
        read()
    return q.n


def test_a_boards_ttp_report_list_runs_the_same_queries_for_more_reports(demo, client_for):
    """Regression: each report row loaded its links, template, version, stage and actor (about ten
    queries a report) on the board, team and actor lists of up to 1,000 reports."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    url = f"/v1/investigations/{b['id']}/ttp-reports"
    before = _statements(lambda: lee.ok("get", url))
    body = {"attack_id": "T1071.001", "event_ids": [b["event"]["id"]], "card_ids": [b["card"]["id"]]}
    for _ in range(MORE):
        lee.ok("post", f"/v1/investigations/{b['id']}/ttp-reports", json=body)

    after = _statements(lambda: lee.ok("get", url))

    assert len(lee.ok("get", url)) == MORE + 1 and after == before


def _raise_on_new_board(lee: UserClient, ws_id: str) -> str:
    b = new_board(lee, ws_id, complete=False)
    ar = lee.ok("post", f"/v1/investigations/{b['id']}/action-requests", json=URGENT_BLOCK_REQUEST)
    return str(ar["id"])


def test_the_action_request_queues_run_the_same_queries_for_more_requests(demo, client_for):
    """Regression: each request read its target system and identifiers, and its evidence, on its own."""
    lee, ivy, mara, gus = client_for("lee"), client_for("ivy"), client_for("mara"), client_for("gus")
    ws = demo["ws"]["blue-1"].id
    reads: dict[str, Callable[[], Any]] = {
        "intel": lambda: ivy.ok("get", "/v1/intel/action-requests", params={"status": "all"}),
        "management": lambda: mara.ok("get", "/v1/management/action-requests", params={"status": "all"}),
        "gold": lambda: gus.ok("get", "/v1/gold/tasks", params={"status": "all"}),
    }
    before = {k: _statements(read) for k, read in reads.items()}
    for _ in range(MORE):
        ar = _raise_on_new_board(lee, ws)
        ivy.ok("post", f"/v1/action-requests/{ar}/endorse", json={})
        mara.ok("post", f"/v1/action-requests/{ar}/approve", json={})

    after = {k: _statements(read) for k, read in reads.items()}

    assert after == before


def test_a_boards_assistance_requests_run_the_same_queries_for_more_questions(demo, client_for):
    """Regression: each question looked up its people's names on its own."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    url = f"/v1/investigations/{b['id']}/assistance-requests"
    lee.ok("post", url, json={"platform": "EDR", "question": "How do we isolate it?"})
    before = _statements(lambda: lee.ok("get", url))
    for n in range(MORE):
        lee.ok("post", url, json={"platform": "EDR", "question": f"Question {n}?"})

    after = _statements(lambda: lee.ok("get", url))

    assert after == before


def test_the_admin_user_list_runs_the_same_queries_for_more_people(demo, client_for):
    """Regression: each person's roles were read on their own."""
    admin = client_for("admin")
    ws = demo["ws"]["blue-1"].id
    before = _statements(lambda: admin.ok("get", "/v1/admin/users"))
    for n in range(MORE):
        roles = [{"role": "investigator", "workspace_id": ws}]
        admin.ok(
            "post", "/v1/admin/users", json={"display_name": f"Hunter {n}", "email": f"h{n}@demo.test", "roles": roles}
        )

    after = _statements(lambda: admin.ok("get", "/v1/admin/users"))

    assert after == before


def test_the_webhook_list_runs_the_same_queries_for_more_hooks(demo, db: Session, client_for):
    """Regression: each webhook's recent deliveries were read on their own."""
    admin = client_for("admin")
    admin.ok("post", "/v1/admin/webhooks", json={"name": "first", "url": "https://hooks.example/0"})
    before = _statements(lambda: admin.ok("get", "/v1/admin/webhooks"))
    for n in range(MORE):
        admin.ok("post", "/v1/admin/webhooks", json={"name": f"hook {n}", "url": f"https://hooks.example/{n + 1}"})
    webhooks.fan_out(db)

    after = _statements(lambda: admin.ok("get", "/v1/admin/webhooks"))

    assert db.scalars(select(Outbox).where(Outbox.dispatched.is_(False))).first() is None
    assert after == before


def test_an_actor_page_runs_the_same_queries_for_more_published_briefs(demo, client_for):
    """Regression: each published brief worked out its moved reports with queries of its own."""
    ivy, ian = client_for("ivy"), client_for("ian")
    spider = next(a for a in ivy.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    url = f"/v1/threat-actors/{spider['id']}"
    before = _statements(lambda: ivy.ok("get", url))
    for n in range(MORE):
        ian.ok("post", f"/v1/intel/threat-actors/{spider['id']}/brief/publish", json={"change_note": f"Update {n}"})

    after = _statements(lambda: ivy.ok("get", url))

    assert len(ivy.ok("get", url)["brief_versions"]) > MORE and after == before
