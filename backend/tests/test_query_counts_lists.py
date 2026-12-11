"""The investigator's pages run as many SQL statements however many rows their lists show.

Each test adds rows of every kind a page shows and checks each of its lists with
`query_counts.assert_same_queries`: as many statements for one row of each kind as for seven. The
Intel, Management, Gold and Admin pages are in `test_query_counts_portals.py`; TTP report rows,
action requests and assistance are in `regression/test_query_counts.py`."""

from __future__ import annotations

from collections.abc import Callable
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.environment.models import System

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, new_board
from query_counts import assert_same_queries, get

HUB_HOST = "WKS-HUB-01"


def _log_line(lee: UserClient, inv: str, n: int) -> None:
    """A proxy log line on the board, made evidence, with its host and address as observables
    and a connection event, plus a remediation, a hypothesis and a note."""
    host, ip, at = f"WKS-QC-{n:02d}", f"198.51.100.{20 + n}", f"2026-09-21T1{n}:00:00Z"
    card = lee.ok(
        "post",
        f"/v1/investigations/{inv}/cards",
        json={"body": f"{at} proxy src={host} dst={ip} method=POST", "kind": "excerpt"},
    )
    ev = lee.ok("post", f"/v1/cards/{card['id']}/promote-evidence", json={"caption": f"proxy log {n}"})
    for kind, value in (("host", host), ("ip", ip)):
        lee.ok(
            "post",
            f"/v1/investigations/{inv}/observables",
            json={"type": kind, "value": value, "evidence_ids": [ev["id"]]},
        )
    lee.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={
            "occurred_at": at,
            "kind": "connection",
            "source": {"type": "host", "value": host},
            "target": {"type": "ip", "value": ip},
            "description_analyst": f"{host} reached {ip}",
            "evidence_ids": [ev["id"]],
        },
    )
    lee.ok("post", f"/v1/investigations/{inv}/remediations", json={"text": f"Reimage {host}"})
    lee.ok("post", f"/v1/investigations/{inv}/hypotheses", json={"text": f"{host} is a foothold"})
    lee.ok("post", f"/v1/investigations/{inv}/cards", json={"body": f"Checked {host}", "kind": "note"})


def test_a_boards_tabs_run_the_same_queries_for_more_rows(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    ws = demo["ws"]["blue-1"].id
    inv = new_board(lee, ws)["id"]
    url = f"/v1/investigations/{inv}"
    reads = {tab: get(lee, url + tab) for tab in ("", "/cards", "/events", "/evidence", "/observables")}
    reads |= {tab: get(lee, url + tab) for tab in ("/remediations", "/hypotheses", "/adjacent", "/action-requests")}
    reads |= {"/replay": get(lee, f"{url}/replay"), "Intel's cards": get(ivy, f"{url}/cards")}
    reads["Intel's events"] = get(ivy, f"{url}/events")

    def add(n: int) -> None:
        _log_line(lee, inv, n)
        other = new_board(lee, ws, title=f"Related {n}", host=f"WKS-QC-{n:02d}", complete=False)
        lee.ok("post", f"{url}/links", json={"to_id": other["id"], "relation": "related"})
        lee.ok("post", f"{url}/action-requests", json=URGENT_BLOCK_REQUEST)

    assert_same_queries(reads, add)


def test_a_cards_history_runs_the_same_queries_for_more_editing_sessions(demo, client_for):
    lee = client_for("lee")
    inv = new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"]
    card = lee.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Beacon"})["id"]
    lee.ok("delete", f"/v1/cards/{card}/lock")
    reads = {"/revisions": get(lee, f"/v1/cards/{card}/revisions")}

    def add(n: int) -> None:
        lee.ok("post", f"/v1/cards/{card}/lock")
        lee.ok("patch", f"/v1/cards/{card}", json={"body": f"Beacon, edit {n}"})
        lee.ok("delete", f"/v1/cards/{card}/lock")

    assert_same_queries(reads, add)


def test_a_workspaces_lists_run_the_same_queries_for_more_boards(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}"
    reads = {page: get(lee, url + page) for page in ("/investigations", "/observables", "/observables/index")}
    reads |= {page: get(lee, url + page) for page in ("/systems", "/map", "/questions", "/bulletins")}

    def add(n: int) -> None:
        b = new_board(lee, ws, title=f"Board {n}", host=f"WKS-WS-{n:02d}", ip=f"203.0.113.{10 + n}")
        question = {"anchor_kind": "investigation", "anchor_id": b["id"], "text": f"Who owns WKS-WS-{n:02d}?"}
        lee.ok("post", f"{url}/questions", json=question)
        bulletin = ian.ok("post", "/v1/intel/bulletins", json={"title": f"Advisory {n}", "workspace_ids": [ws]})
        ian.ok("post", f"/v1/intel/bulletins/{bulletin['id']}/publish")

    assert_same_queries(reads, add)


def test_a_teams_plan_runs_the_same_queries_for_more_hypotheses(demo, client_for):
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    readers = {"the team's": lee, "the Intel cell's": ian, "Management's": mara}
    reads = {who: get(c, f"{url}/list") for who, c in readers.items()}

    def add(n: int) -> None:
        req = mara.ok("post", "/v1/requirements", json={"text": f"What about {n}?"})["id"]
        body = {"tactic": "impact", "text": f"Hypothesis {n}", "requirement_ids": [req]}
        on_the_plan = ian.ok("post", f"{url}/hypotheses", json=body)
        lee.ok("post", f"{url}/hypotheses", json=body)
        lee.ok("patch", f"{url}/hypotheses/{on_the_plan['id']}", json={"why": "Because", "requirement_ids": []})
        new_board(lee, ws, title=f"Reported {n}", host=f"WKS-PL-{n:02d}", ip=f"203.0.113.{70 + n}")

    assert_same_queries(reads, add)


def test_a_teams_plan_runs_the_same_queries_for_more_tactics_not_expected(demo, client_for):
    ian, mara, bob = client_for("ian"), client_for("mara"), client_for("bob")
    url = f"/v1/workspaces/{demo['ws']['blue-2'].id}/plan"
    readers = {"the team's": bob, "the Intel cell's": ian, "Management's": mara}
    reads = {who: get(c, f"{url}/list") for who, c in readers.items()}
    tactics = [t["id"] for t in bob.ok("get", f"{url}/list")["tactics"]]

    def add(n: int) -> None:
        marker = ian if n % 2 else mara
        marker.ok("put", f"{url}/tactics/{tactics[n]}/not-expected", json={"reason": f"Reason {n}"})

    assert_same_queries(reads, add)


def test_the_coach_on_a_teams_plan_runs_the_same_queries_for_more_runs(demo, client_for):
    lee = client_for("lee")
    url = f"/v1/workspaces/{demo['ws']['blue-1'].id}/plan/coach"
    reads = {"the person's": get(lee, url)}

    def add(_n: int) -> None:
        lee.ok("post", f"{url}/review")  # with the demo's model policy off, each ends at once with its checks

    assert_same_queries(reads, add)


def test_the_top_of_a_teams_plan_runs_the_same_queries_for_more_assumptions_tested(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    reads = {who: get(c, url) for who, c in {"the team's": lee, "the Intel cell's": ian}.items()}
    hyp = ian.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Hypothesis"})["id"]

    def add(n: int) -> None:
        known = lee.ok("post", f"{url}/known", json={"kind": "assumption", "text": f"Assumption {n}"})["id"]
        question = {"text": f"Question {n}?", "hypothesis_id": hyp, "known_id": known}
        (ian if n else lee).ok("post", f"{url}/questions", json=question)

    assert_same_queries(reads, add)


def test_a_teams_plan_runs_the_same_queries_for_more_questions(demo, client_for):
    lee, ian, mara, admin = client_for("lee"), client_for("ian"), client_for("mara"), client_for("admin")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    readers = {"the team's": lee, "the Intel cell's": ian, "Management's": mara}
    reads = {who: get(c, f"{url}/list") for who, c in readers.items()}
    reads["who can own one"] = get(mara, f"{url}/people")
    hyp = ian.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Hypothesis"})["id"]

    def add(n: int) -> None:
        person = {"display_name": f"Owner {n}", "email": f"owner{n}@demo.test"}
        roles = [{"role": "investigator", "workspace_id": ws}]
        owner = admin.ok("post", "/v1/admin/users", json={**person, "roles": roles})["id"]
        req = mara.ok("post", "/v1/requirements", json={"text": f"What about {n}?"})["id"]
        asked = [
            ian.ok("post", f"{url}/questions", json={"text": f"Question {n}?", **under})["id"]
            for under in ({"hypothesis_id": hyp}, {"requirement_id": req})
        ]
        ian.ok("put", f"{url}/questions/{asked[0]}/owner", json={"user_id": owner})
        ian.ok("post", f"{url}/questions/{asked[0]}/answer", json={"text": "Yes"})
        lee.ok("post", f"{url}/questions/{asked[0]}/reopen", json={"why": "Not all of it was searched"})
        lee.ok("post", f"{url}/questions", json={"text": f"Suggested {n}?", "requirement_id": req})
        lee.ok("patch", f"{url}/questions/{asked[1]}", json={"hypothesis_id": hyp})
        lee.ok("post", f"{url}/questions/{asked[0]}/rows", json={"text": f"Technical question {n}?"})

    assert_same_queries(reads, add)


def test_an_investigation_plan_runs_the_same_queries_for_more_technical_questions(app, demo, client_for):
    lee, ian, mara, admin = client_for("lee"), client_for("ian"), client_for("mara"), client_for("admin")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    hyp = ian.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Hypothesis"})["id"]
    question = ian.ok("post", f"{url}/questions", json={"text": "Question?", "hypothesis_id": hyp})["id"]
    readers = {"the team's": lee, "the Intel cell's": ian, "Management's": mara}
    reads = {who: get(c, f"{url}/questions/{question}/rows") for who, c in readers.items()}

    def add(n: int) -> None:
        person = {"display_name": f"Hunter {n}", "email": f"hunter{n}@demo.test", "password": f"a-long-password-{n}"}
        roles = [{"role": "investigator", "workspace_id": ws}]
        admin.ok("post", "/v1/admin/users", json={**person, "roles": roles})
        steps = [{"what": f"Query {n}"}, {"what": f"Action {n}"}]
        sources = [{"name": f"Source {n}", "steps": steps}, {"name": f"Another {n}", "steps": steps}]
        body = {"text": f"Technical question {n}?", "ttps": [f"T{1000 + n}", "T1059"], "sources": sources}
        row = lee.ok("post", f"{url}/questions/{question}/rows", json=body)
        hunter = UserClient(app, person["email"], person["password"])
        hunter.ok("put", f"{url}/rows/{row['id']}/answer", json={"text": "Yes"})
        hunter.ok("patch", f"{url}/steps/{row['sources'][0]['steps'][0]['id']}", json={"outcome": "found"})

    assert_same_queries(reads, add)


@pytest.mark.parametrize("view", ["reviewed", "live"])
def test_an_investigation_plan_runs_the_same_queries_for_more_worked_in_investigations(demo, client_for, view):
    """Technical questions worked in an investigation of their own and in one that shows them all, each with a result
    that cites its cards; whoever reads them."""
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    client_for("admin").ok("put", "/v1/admin/organization", json={"settings": {"management_view": view}})
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    under = ian.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Hypothesis"})["id"]
    question = ian.ok("post", f"{url}/questions", json={"text": "Question?", "hypothesis_id": under})["id"]
    shared = new_board(lee, ws, complete=False)["id"]
    plan = f"{url}/questions/{question}/rows"
    reads = {
        "the team's": get(lee, plan),
        "the Intel cell's": get(ian, plan),
        "Management's": get(mara, plan),
        "the investigation's": get(lee, f"/v1/investigations/{shared}/plan"),
    }

    def add(n: int) -> None:
        own = new_board(lee, ws, title=f"Own {n}", host=f"WKS-OW-{n:02d}", ip=f"203.0.113.{160 + n}")["id"]
        lee.ok("put", f"{url}/questions/{question}/investigations", json={"add": [own, shared]})
        for inv in (own, shared):
            source = {"name": "EDR", "steps": [{"what": f"Query {n}"}]}
            row = lee.ok("post", plan, json={"text": f"Technical question {n}?", "sources": [source]})
            lee.ok("put", f"{url}/rows/{row['id']}/investigation", json={"investigation_id": inv})
            card = lee.ok("post", f"/v1/investigations/{inv}/cards", json={"body": f"Card {n}"})["id"]
            lee.ok("put", f"{url}/steps/{row['sources'][0]['steps'][0]['id']}/cards", json={"add": [card]})

    assert_same_queries(reads, add)


@pytest.mark.parametrize("view", ["reviewed", "live"])
def test_a_teams_plan_downloads_with_the_same_queries_for_more_questions_and_queries(demo, client_for, view):
    """Both CSV files, as each reader downloads them: questions under a hypothesis and straight under a requirement,
    owned and answered, each with a technical question worked in an investigation of its own, with two sources, TTPs
    and a result that cites a card."""
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    client_for("admin").ok("put", "/v1/admin/organization", json={"settings": {"management_view": view}})
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    hyp = ian.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Hypothesis"})["id"]
    readers = {"the team's": lee, "the Intel cell's": ian, "Management's": mara}
    reads = {
        f"{who} {file}": _download(c, f"{url}/export/{file}.csv")
        for who, c in readers.items()
        for file in ("questions", "queries")
    }

    def add(n: int) -> None:
        req = mara.ok("post", "/v1/requirements", json={"text": f"What about {n}?"})["id"]
        for under in ({"hypothesis_id": hyp}, {"requirement_id": req}):
            q = ian.ok("post", f"{url}/questions", json={"text": f"Question {n}?", **under})["id"]
            ian.ok("put", f"{url}/questions/{q}/owner", json={"user_id": lee.me["user"]["id"]})
            ian.ok("post", f"{url}/questions/{q}/answer", json={"text": "Yes"})
            inv = new_board(lee, ws, title=f"Board {n}", host=f"WKS-DL-{n:02d}", ip=f"203.0.113.{180 + n}")["id"]
            lee.ok("put", f"{url}/questions/{q}/investigations", json={"add": [inv]})
            sources = [{"name": "EDR", "steps": [{"what": f"Query {n}"}]}, {"name": "Proxy", "gap": "None kept"}]
            body = {"text": f"Technical question {n}?", "ttps": [f"T{1000 + n}", "T1059"], "sources": sources}
            row = lee.ok("post", f"{url}/questions/{q}/rows", json=body)
            lee.ok("put", f"{url}/rows/{row['id']}/investigation", json={"investigation_id": inv})
            card = lee.ok("post", f"/v1/investigations/{inv}/cards", json={"body": f"Card {n}"})["id"]
            lee.ok("put", f"{url}/steps/{row['sources'][0]['steps'][0]['id']}/cards", json={"add": [card]})

    assert_same_queries(reads, add)


def _download(c: UserClient, url: str) -> Callable[[], str]:
    """A read of a file: GET `url` as `c`, returning its text."""

    def read() -> str:
        r = c.get(url)
        assert r.status_code == HTTPStatus.OK, r.text
        return r.content.decode("utf-8-sig")

    return read


@pytest.mark.parametrize("view", ["reviewed", "live"])
def test_a_teams_plan_runs_the_same_queries_for_more_investigations(demo, client_for, view):
    """Each investigation linked to a question, and to several, and each that serves none; whoever reads the plan."""
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    client_for("admin").ok("put", "/v1/admin/organization", json={"settings": {"management_view": view}})
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}/plan"
    hyp = ian.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Hypothesis"})["id"]
    inv = new_board(lee, ws, complete=False)["id"]
    readers = {"the team's": lee, "the Intel cell's": ian, "Management's": mara}
    reads = {who: get(c, f"{url}/list") for who, c in readers.items()}
    reads["the ones to link"] = get(lee, f"{url}/investigations")
    reads["an investigation's questions"] = get(lee, f"/v1/investigations/{inv}/plan")

    def add(n: int) -> None:
        req = mara.ok("post", "/v1/requirements", json={"text": f"What about {n}?"})["id"]
        under_hypothesis, under_requirement = (
            ian.ok("post", f"{url}/questions", json={"text": f"Question {n}?", **under})["id"]
            for under in ({"hypothesis_id": hyp}, {"requirement_id": req})
        )
        linked = new_board(lee, ws, title=f"Linked {n}", host=f"WKS-LK-{n:02d}", ip=f"203.0.113.{120 + n}")["id"]
        new_board(lee, ws, title=f"Loose {n}", host=f"WKS-LO-{n:02d}", complete=False)
        both = {"add": [under_hypothesis, under_requirement]}
        for each in (linked, inv):
            lee.ok("put", f"/v1/investigations/{each}/plan", json=both)

    assert_same_queries(reads, add)


@pytest.mark.regression
def test_the_link_chart_runs_the_same_queries_for_more_reports(demo, client_for):
    """Regression: each TTP report on the chart read its technique with a query of its own."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id

    def add(n: int) -> None:
        new_board(lee, ws, title=f"Charted {n}", host=f"WKS-CH-{n:02d}", ip=f"203.0.113.{40 + n}")

    assert_same_queries({"chart": get(lee, f"/v1/workspaces/{ws}/chart")}, add)


def _system_id(db: Session, ws: str, label: str) -> str:
    db.expire_all()
    found = db.scalar(select(System.id).where(System.workspace_id == ws, System.label == label))
    assert found is not None, label
    return found


def _hub_event(n: int) -> dict[str, Any]:
    return {
        "occurred_at": f"2026-09-22T0{n}:00:00Z",
        "kind": "connection",
        "source": {"type": "host", "value": HUB_HOST},
        "target": {"type": "ip", "value": f"192.0.2.{210 + n}"},
        "description_analyst": "beacon",
    }


def test_the_environment_pages_run_the_same_queries_for_more_rows(demo, db, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}"
    hub_board = new_board(lee, ws, title="Hub", host=HUB_HOST, ip="192.0.2.200")["id"]
    hub = _system_id(db, ws, HUB_HOST)
    reads = {kind: get(lee, f"{url}/environment/{kind}") for kind in ("subnets", "services", "trusts", "baselines")}
    reads |= {"environment": get(lee, f"{url}/environment"), "merges": get(lee, f"{url}/systems/merge-suggestions")}
    reads["system events"] = get(lee, f"/v1/systems/{hub}/events")

    def add(n: int) -> None:
        short = lee.ok("post", f"{url}/systems", json={"label": f"SRV-QC-{n}"})
        lee.ok("post", f"/v1/systems/{short['id']}/identifiers", json={"type": "host", "value": f"srv-qc-{n}"})
        fqdn = f"srv-qc-{n}.corp.example"
        long = lee.ok("post", f"{url}/systems", json={"label": fqdn})
        lee.ok("post", f"/v1/systems/{long['id']}/identifiers", json={"type": "host", "value": fqdn})
        lee.ok("post", f"{url}/environment/subnets", json={"cidr": f"10.8{n}.0.0/24", "name": f"Lab {n}"})
        lee.ok(
            "post", f"{url}/environment/services", json={"name": f"web {n}", "system_id": short["id"], "port": "443"}
        )
        trust = {"from_system_id": short["id"], "to_system_id": hub, "label": "admin share"}
        lee.ok("post", f"{url}/environment/trusts", json=trust)
        lee.ok("post", f"{url}/environment/baselines", json={"system_id": short["id"], "text": f"Quiet at night {n}"})
        lee.ok("post", f"/v1/investigations/{hub_board}/events", json=_hub_event(n))

    assert_same_queries(reads, add)


def _report_on_hub(lee: UserClient, ws: str, n: int) -> Any:
    b = new_board(lee, ws, title=f"On the hub {n}", host=HUB_HOST, ip=f"192.0.2.{220 + n}")
    systems = {"systems": [{"type": "host", "value": HUB_HOST, "role": "source"}]}
    lee.ok("put", f"/v1/ttp-reports/{b['ttp']['id']}/systems", json=systems)
    return b


@pytest.mark.regression
def test_the_system_panel_runs_the_same_queries_for_more_reports(demo, db, client_for):
    """Regression: each TTP report naming the system read its team and technique with queries of its own."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    _report_on_hub(lee, ws, 9)
    hub = _system_id(db, ws, HUB_HOST)

    assert_same_queries({"system": get(lee, f"/v1/systems/{hub}")}, lambda n: _report_on_hub(lee, ws, n))


@pytest.mark.regression
def test_a_peek_at_another_board_runs_the_same_queries_for_more_reports(demo, client_for):
    """Regression: each of the other board's TTP reports read its systems, team and technique with
    queries of its own."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    here = _report_on_hub(lee, ws, 8)["id"]
    there = _report_on_hub(lee, ws, 9)
    techniques = ("T1059.001", "T1105", "T1021.002")

    def add(n: int) -> None:
        body = {"attack_id": techniques[n % len(techniques)], "event_ids": [there["event"]["id"]]}
        ttp = lee.ok("post", f"/v1/investigations/{there['id']}/ttp-reports", json=body)
        systems = {"systems": [{"type": "host", "value": HUB_HOST, "role": "target"}]}
        lee.ok("put", f"/v1/ttp-reports/{ttp['id']}/systems", json=systems)

    peek = get(lee, f"/v1/investigations/{here}/adjacent/{there['id']}/peek")
    assert_same_queries({"peek": peek}, add)


@pytest.mark.regression
def test_an_observables_panel_runs_the_same_queries_for_more_reports(demo, client_for):
    """Regression: each TTP report filing the value read its team and technique with queries of its own."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    first = new_board(lee, ws, title="Shared address 0", host="WKS-OB-00", ip="192.0.2.250")
    ip = next(o for o in lee.ok("get", f"/v1/investigations/{first['id']}/observables") if o["value"] == "192.0.2.250")

    def add(n: int) -> None:
        new_board(lee, ws, title=f"Shared address {n + 1}", host=f"WKS-OB-{n + 1:02d}", ip="192.0.2.250")

    assert_same_queries({"observable": get(lee, f"/v1/observables/{ip['observable_id']}")}, add)


def test_the_cop_import_runs_the_same_queries_for_more_releases(demo, client_for):
    lee, ivy, ian = client_for("lee"), client_for("ivy"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    latest: dict[str, str] = {}

    def add(n: int) -> None:
        ivy.ok("post", "/v1/cop/systems", json={"label": f"COP-QC-{n}"})
        release = {"title": f"Baseline {n}", "layers": ["baseline"], "workspace_ids": [ws]}
        latest["id"] = ian.ok("post", "/v1/intel/cop/releases", json=release)["id"]

    reads = {
        "releases": get(lee, f"/v1/workspaces/{ws}/cop/releases"),
        "diff": lambda: lee.ok("get", f"/v1/workspaces/{ws}/cop/releases/{latest['id']}/diff"),
    }
    assert_same_queries(reads, add)


def test_a_workspaces_questions_run_the_same_queries_for_more_questions(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    url = f"/v1/workspaces/{ws}"
    reads = {"questions": get(lee, f"{url}/questions"), "returned": get(lee, f"{url}/questions/returned")}

    def add(n: int) -> None:
        b = new_board(lee, ws, title=f"Returned {n}", host=f"WKS-RT-{n:02d}", ip=f"203.0.113.{60 + n}")
        lee.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/submit")
        back = {"feedback": "Two things first.", "questions": [f"Which process on WKS-RT-{n:02d}?", "Is it new?"]}
        ian.ok("post", f"/v1/intel/ttp-reports/{b['ttp']['id']}/return", json=back)
        question = {"anchor_kind": "investigation", "anchor_id": b["id"], "text": f"Who saw WKS-RT-{n:02d} first?"}
        lee.ok("post", f"{url}/questions", json=question)

    assert_same_queries(reads, add)
