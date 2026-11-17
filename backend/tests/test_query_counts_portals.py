"""The Intel, Management, Gold and Admin pages run as many SQL statements however many rows their
lists show (`query_counts.assert_same_queries`; the investigator's pages are in
`test_query_counts_lists.py`)."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board, to_management
from query_counts import assert_same_queries, get

# The statuses the Intel console's report list shows once a report has left the team.
PAST_SUBMISSION = "accepted,with_management,external_review,intel_review,submitted"


def _submitted(lee: UserClient, ws: str, n: int, ip: str | None = None) -> Any:
    """A complete board whose TTP report the team has submitted to the Intel cell."""
    b = new_board(lee, ws, title=f"Submitted {n}", host=f"WKS-SB-{n:02d}", ip=ip or f"203.0.113.{100 + n}")
    lee.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/submit")
    return b


@pytest.mark.regression
def test_the_intel_report_lists_run_the_same_queries_for_more_reports(demo, client_for):
    """Regression: each report row read its technique with a query of its own."""
    lee, ivy = client_for("lee"), client_for("ivy")
    ws = demo["ws"]["blue-1"].id
    reads = {
        "queue": get(ivy, "/v1/intel/queue"),
        "reports": get(ivy, "/v1/intel/ttp-reports", status=PAST_SUBMISSION),
        "all reports": get(ivy, "/v1/intel/ttp-reports"),
    }
    assert_same_queries(reads, lambda n: _submitted(lee, ws, n))


@pytest.mark.regression
def test_the_intel_overlaps_run_the_same_queries_for_more_shared_values(demo, client_for):
    """Regression: each value seen in two workspaces read its boards with a query of its own."""
    lee, bob = client_for("lee"), client_for("bob")
    ws1, ws2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id

    def add(n: int) -> None:
        ip = f"203.0.113.{200 + n}"
        new_board(lee, ws1, title=f"Seen here {n}", host=f"WKS-OV-{n:02d}", ip=ip)
        new_board(bob, ws2, title=f"Seen there {n}", host=f"WKS-OW-{n:02d}", ip=ip)

    assert_same_queries({"overlaps": get(client_for("ivy"), "/v1/intel/overlaps")}, add)


@pytest.mark.regression
def test_the_cop_release_list_runs_the_same_queries_for_more_releases(demo, client_for):
    """Regression: each release read the workspaces it went to with a query of its own."""
    ivy, ian, mara = client_for("ivy"), client_for("ian"), client_for("mara")
    teams = [demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id]

    def add(n: int) -> None:
        release = {"title": f"Baseline {n}", "layers": ["baseline"], "workspace_ids": teams[: 1 + n % 2]}
        ian.ok("post", "/v1/intel/cop/releases", json=release)

    reads = {"Intel": get(ivy, "/v1/cop/releases"), "Management": get(mara, "/v1/cop/releases")}
    assert_same_queries(reads, add)


def test_the_intel_pages_run_the_same_queries_for_more_rows(demo, client_for):
    lee, bob, ivy, ian = client_for("lee"), client_for("bob"), client_for("ivy"), client_for("ian")
    ws1, ws2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id
    reads = {
        "boards": get(ivy, "/v1/intel/investigations"),
        "a team's boards": get(ivy, "/v1/intel/investigations", workspace_id=ws1),
        "IOCs": get(ivy, "/v1/intel/iocs", state="candidate,yes,no"),
        "actors": get(ivy, "/v1/threat-actors"),
        "COP systems": get(ivy, "/v1/cop/systems"),
        "COP map": get(ivy, "/v1/cop/map"),
        "COP link candidates": get(ivy, "/v1/cop/link-candidates"),
        "bulletins": get(ivy, "/v1/intel/bulletins"),
        "questions": get(ivy, "/v1/intel/questions"),
    }

    def add(n: int) -> None:
        b = _submitted(lee, ws1, n)
        # The same machine name in both teams: a COP promotion candidate.
        other = new_board(bob, ws2, title=f"Flagged {n}", host=f"WKS-SB-{n:02d}")
        flagged = bob.ok(
            "post", f"/v1/investigations/{other['id']}/observables", json={"type": "domain", "value": f"c2-{n}.example"}
        )
        bob.ok("post", f"/v1/observables/{flagged['observable_id']}/ioc", json={"action": "flag"})
        ivy.ok("post", "/v1/threat-actors", json={"name": f"GHOST FINCH {n}", "kind": "named"})
        ivy.ok("post", "/v1/cop/systems", json={"label": f"COP-QC-{n}"})
        ian.ok("post", "/v1/intel/bulletins", json={"title": f"Advisory {n}", "workspace_ids": [ws1]})
        question = {
            "anchor_kind": "investigation",
            "anchor_id": b["id"],
            "text": f"Seen before {n}?",
            "for_kind": "intel",
        }
        lee.ok("post", f"/v1/workspaces/{ws1}/questions", json=question)

    assert_same_queries(reads, add)


@pytest.mark.regression
def test_a_bulletin_runs_the_same_queries_for_more_source_reports(demo, client_for):
    """Regression: each TTP report a bulletin was composed from read its team and technique with
    queries of its own."""
    lee, ivy = client_for("lee"), client_for("ivy")
    ws = demo["ws"]["blue-1"].id
    sources: list[str] = []
    latest: dict[str, str] = {}

    def add(n: int) -> None:
        sources.append(_submitted(lee, ws, n)["ttp"]["id"])
        latest["id"] = ivy.ok("post", "/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": sources})["id"]

    assert_same_queries({"bulletin": lambda: ivy.ok("get", f"/v1/intel/bulletins/{latest['id']}")}, add)


def test_the_management_pages_run_the_same_queries_for_more_reports(demo, client_for):
    lee, ivy, ian, mara, casey = (client_for(who) for who in ("lee", "ivy", "ian", "mara", "casey"))
    ws = demo["ws"]["blue-1"].id
    spider = next(a for a in ivy.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    live = new_board(lee, ws, title="Live board")
    to_management(lee, ian, live["ttp"]["id"])
    brief: dict[str, str] = {}
    reads = {
        "dashboard": get(mara, "/v1/management/dashboard"),
        "reports": get(mara, "/v1/management/versions", state="all"),
        "an actor's reports (RED)": get(casey, "/v1/management/versions", state="all", actor_id=spider["id"]),
        "actors": get(mara, "/v1/threat-actors", view="management"),
        "an actor": get(mara, f"/v1/threat-actors/{spider['id']}", view="management"),
        "bulletins": get(mara, "/v1/management/bulletins"),
        "acknowledged": get(mara, "/v1/management/acknowledgements"),
        "live board": get(mara, f"/v1/management/investigations/{live['id']}"),
        "a brief": lambda: mara.ok("get", f"/v1/actor-brief-versions/{brief['id']}"),
        "Intel's versions": get(ivy, "/v1/versions"),
        "an actor's versions": get(ivy, "/v1/versions", actor_id=spider["id"]),
    }

    def add(n: int) -> None:
        b = new_board(lee, ws, title=f"Reported {n}", host=f"WKS-MG-{n:02d}", ip=f"192.0.2.{10 + n}")
        lee.ok("patch", f"/v1/ttp-reports/{b['ttp']['id']}", json={"threat_actor_id": spider["id"]})
        version = to_management(lee, ian, b["ttp"]["id"])
        mara.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
        mara.ok("post", f"/v1/management/versions/{version['id']}/acknowledge")
        bulletin = ian.ok("post", "/v1/intel/bulletins", json={"title": f"Brief {n}", "workspace_ids": [ws]})
        ian.ok("post", f"/v1/intel/bulletins/{bulletin['id']}/publish")
        lee.ok("post", f"/v1/investigations/{live['id']}/cards", json={"body": f"Contained WKS-MG-{n:02d}"})
        publish = {"change_note": f"Report {n} added"}
        brief["id"] = ian.ok("post", f"/v1/intel/threat-actors/{spider['id']}/brief/publish", json=publish)["id"]

    assert_same_queries(reads, add)


def test_the_gold_and_admin_lists_run_the_same_queries_for_more_rows(demo, client_for):
    lee, gus, admin = client_for("lee"), client_for("gus"), client_for("admin")
    ws = demo["ws"]["blue-1"].id
    reads = {
        "Gold's questions": get(gus, "/v1/gold/assistance", status="all"),
        "audit log": get(admin, "/v1/admin/audit"),
        "workspaces": get(admin, "/v1/admin/workspaces"),
        "API clients": get(admin, "/v1/admin/api-clients"),
    }

    def add(n: int) -> None:
        b = new_board(lee, ws, title=f"Ask Gold {n}", host=f"WKS-GD-{n:02d}", complete=False)
        ask = {"platform": "EDR", "question": f"Can you isolate WKS-GD-{n:02d}?"}
        lee.ok("post", f"/v1/investigations/{b['id']}/assistance-requests", json=ask)
        admin.ok("post", "/v1/admin/workspaces", json={"name": f"Team {n}", "code": f"TQ{n}"})
        admin.ok("post", "/v1/admin/api-clients", json={"name": f"SIEM {n}", "scopes": ["reports:read"]})

    assert_same_queries(reads, add)
