"""Fill a running BlueMeld that has the demo organization with a load test's worth of data, through
the API, as its people would:

    backend/.venv/Scripts/python backend/scripts/load_data.py http://127.0.0.1:8013

- 2,000 systems (1,000 a team), through each team's asset-CSV import;
- 40 more people (fifteen on each demo team, and Intel, Management and Gold), through the admin API;
- 60 boards (30 a team) of about 80 cards each, with events, observables and a TTP report;
- 30 action requests on those boards, in mixed states (raised, endorsed, approved, executed, declined).

It can run again: each part counts what is already there and adds only what is missing, so a
second run adds nothing and a run cut short is finished by the next. The demo accounts' password is
`bluemeld`, the load accounts' `bluemeld-load-test` (load_kit.py). It exits with 1, naming the
request, when the API refuses something."""

from __future__ import annotations

import argparse
import sys
import threading
import time
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial
from typing import Any, Final

import httpx
from drill_kit import ERROR_PREVIEW_CHARS, DrillFailed, expect
from load_kit import (
    DEMO_PEOPLE,
    DOMAIN,
    KEEPALIVE_SECONDS,
    LEAD,
    LOAD_PASSWORD,
    LOAD_PEOPLE,
    TEAM_CODES,
    TEAMS,
    Person,
    board_titles,
    password_of,
)

SYSTEMS_PER_TEAM: Final = 1000
CARDS_PER_BOARD: Final = 80
EVENTS_PER_BOARD: Final = 4
OBSERVABLES_PER_BOARD: Final = 3
REQUESTS_PER_TEAM: Final = 15
REQUEST_MARKER: Final = "Load test request"
# The states the requests end in, in turn: each step is one decision after the one before.
REQUEST_STEPS: Final = ("raised", "endorsed", "approved", "executed", "declined")
DEFAULT_CONCURRENCY: Final = 8
TIMEOUT_SECONDS: Final = 120
ADMIN: Final = f"admin@{DOMAIN}"
INTEL_LEAD: Final = f"ian@{DOMAIN}"
MANAGEMENT: Final = f"mara@{DOMAIN}"
EXECUTORS: Final = (f"gus@{DOMAIN}", f"nora@{DOMAIN}")
TECHNIQUE: Final = "T1071.001"


@dataclass(frozen=True)
class Board:
    """A load board: its id, its team's workspace, and who works on it."""

    id: str
    title: str
    ws_id: str
    team: str


class Org:
    """Signed-in clients (one per person, made on first use) and the demo workspaces' ids."""

    def __init__(self, base: str) -> None:
        self.base = base
        self._clients: dict[str, httpx.Client] = {}
        self._lock = threading.Lock()
        self.ws: dict[str, str] = {}

    def as_(self, email: str) -> httpx.Client:
        """A client signed in as `email` (the same one each time, from any thread)."""
        with self._lock:
            if email not in self._clients:
                self._clients[email] = _sign_in(self.base, email)
            return self._clients[email]

    def close(self) -> None:
        """Close every client."""
        for c in self._clients.values():
            c.close()


def _sign_in(base: str, email: str) -> httpx.Client:
    """A client signed in as a demo or load account, sending its CSRF token on every request."""
    limits = httpx.Limits(keepalive_expiry=KEEPALIVE_SECONDS)
    c = httpx.Client(base_url=base, timeout=TIMEOUT_SECONDS, limits=limits)
    me = expect(c.post("/v1/auth/login", json={"email": email, "password": password_of(email)}))
    c.headers["x-csrf-token"] = me["csrf_token"]
    return c


def _team(team: str) -> list[Person]:
    return [p for p in DEMO_PEOPLE + LOAD_PEOPLE if p.team == team]


def _lead(team: str) -> Person:
    return next(p for p in _team(team) if p.role == LEAD)


def _parallel(work: Iterable[Callable[[], int]], concurrency: int) -> int:
    """Run each piece of `work` on a pool; returns the sum of what they return."""
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        return sum(pool.map(lambda w: w(), list(work)))


def _say(what: str, n: int, started: float) -> None:
    print(f"  {what}: {n} added ({time.monotonic() - started:.0f} s)", flush=True)


# ---- people ----------------------------------------------------------------------------------


def add_people(org: Org) -> int:
    """Create the forty load accounts that don't exist yet."""
    admin = org.as_(ADMIN)
    have = {u["email"].lower() for u in expect(admin.get("/v1/admin/users"))}
    added = 0
    for p in LOAD_PEOPLE:
        if p.email in have:
            continue
        roles = [{"role": p.role, "workspace_id": org.ws[p.team]}] if p.team else [{"role": p.role}]
        body = {
            "display_name": p.name,
            "email": p.email,
            "password": LOAD_PASSWORD,
            "roles": roles,
            "tlp_clearance": p.clearance,
            "executor_groups": list(p.groups),
        }
        expect(admin.post("/v1/admin/users", json=body), 201)
        added += 1
    return added


# ---- systems ---------------------------------------------------------------------------------


def asset_csv(team: str) -> str:
    """`SYSTEMS_PER_TEAM` machines for the team, in subnets of 250, as a CMDB export."""
    code = TEAM_CODES[team].upper()
    rows = ["hostname,ip,role,subnet,owner,criticality"]
    for n in range(SYSTEMS_PER_TEAM):
        net, host = divmod(n, 250)
        second = 100 + TEAMS.index(team) * 20 + net
        role = ("Workstation", "Server", "Firewall", "Database")[n % 4]
        rows.append(
            f"LD-{code}-{n:04d},10.{second}.0.{host + 1},{role},10.{second}.0.0/16,ops,{('low', 'high')[n % 2]}"
        )
    return "\n".join(rows) + "\n"


def add_systems(org: Org) -> int:
    """Import each team's asset list unless its machines are already there (the import updates
    machines it already has, so a second import adds none)."""
    added = 0
    for team in TEAMS:
        lead = org.as_(_lead(team).email)
        prefix = f"LD-{TEAM_CODES[team].upper()}-"
        systems = expect(lead.get(f"/v1/workspaces/{org.ws[team]}/systems", params={"q": prefix}))
        have = sum(1 for s in systems if str(s.get("label") or "").startswith(prefix))
        if have >= SYSTEMS_PER_TEAM:
            continue
        files = {"file": ("assets.csv", asset_csv(team).encode(), "text/csv")}
        expect(lead.post(f"/v1/workspaces/{org.ws[team]}/environment/systems/import", files=files))
        added += SYSTEMS_PER_TEAM - have
    return added


# ---- boards ----------------------------------------------------------------------------------


def boards(org: Org, create: bool) -> list[Board]:
    """The load boards, creating the missing ones when `create`."""
    out: list[Board] = []
    for team in TEAMS:
        people = _team(team)
        ws = org.ws[team]
        lead = org.as_(_lead(team).email)
        rows = expect(lead.get(f"/v1/workspaces/{ws}/investigations"))
        have = {r["title"]: r["id"] for r in rows}
        for i, title in enumerate(board_titles(team)):
            if title not in have and create:
                opener = org.as_(people[i % len(people)].email)
                made = expect(opener.post(f"/v1/workspaces/{ws}/investigations", json={"title": title}), 201)
                have[title] = made["investigation"]["id"]
            if title in have:
                out.append(Board(have[title], title, ws, team))
    return out


def _card_body(b: Board, n: int) -> str:
    """A card's text: notes, and every fifth an excerpt naming a machine and an address."""
    code = TEAM_CODES[b.team].upper()
    if n % 5 == 0:
        host = f"LD-{code}-{(n * 7) % SYSTEMS_PER_TEAM:04d}"
        return (
            f"2026-09-2{n % 9}T10:{n % 60:02d}:00Z proxy src={host} dst=198.51.100.{n % 250 + 1} method=POST uri=/b{n}"
        )
    return f"{b.title}, note {n}: checked the proxy logs and the EDR timeline; nothing new beyond the beacon."


def fill_cards(org: Org, b: Board) -> int:
    """Post the cards the board is missing, from its team in turn."""
    people = _team(b.team)
    have = len(expect(org.as_(people[0].email).get(f"/v1/investigations/{b.id}/cards")))
    for n in range(have, CARDS_PER_BOARD):
        poster = org.as_(people[n % len(people)].email)
        kind = "excerpt" if n % 5 == 0 else "note"
        expect(poster.post(f"/v1/investigations/{b.id}/cards", json={"body": _card_body(b, n), "kind": kind}), 201)
    return max(0, CARDS_PER_BOARD - have)


def fill_findings(org: Org, b: Board) -> int:
    """Add the events and observables the board is missing, and its TTP report if it has none."""
    c = org.as_(_team(b.team)[0].email)
    code = TEAM_CODES[b.team].upper()
    events = expect(c.get(f"/v1/investigations/{b.id}/events"))
    added = 0
    for n in range(len(events), EVENTS_PER_BOARD):
        host, ip = f"LD-{code}-{n:04d}", f"198.51.100.{n + 1}"
        body = {
            "occurred_at": f"2026-09-2{n}T10:00:00Z",
            "kind": "connection",
            "source": {"type": "host", "value": host},
            "target": {"type": "ip", "value": ip},
            "description_analyst": f"{host} beacons to {ip}",
        }
        events.append(expect(c.post(f"/v1/investigations/{b.id}/events", json=body), 201))
        added += 1
    observables = expect(c.get(f"/v1/investigations/{b.id}/observables"))
    for n in range(len(observables), OBSERVABLES_PER_BOARD):
        expect(c.post(f"/v1/investigations/{b.id}/observables", json={"type": "ip", "value": f"203.0.113.{n + 1}"}))
        added += 1
    if not expect(c.get(f"/v1/investigations/{b.id}/ttp-reports")):
        body = {"attack_id": TECHNIQUE, "event_ids": [events[0]["id"]], "confidence": "medium"}
        expect(c.post(f"/v1/investigations/{b.id}/ttp-reports", json=body), 201)
        added += 1
    return added


# ---- action requests -------------------------------------------------------------------------

EXECUTED: Final = "executed"
DECLINED: Final = "declined"
# Each decision a load request goes through: who takes it, where, and with what.
DECISIONS: Final = {
    "endorsed": (INTEL_LEAD, "/v1/action-requests/{ar}/endorse", {}),
    "approved": (MANAGEMENT, "/v1/action-requests/{ar}/approve", {}),
    DECLINED: (INTEL_LEAD, "/v1/action-requests/{ar}/decline", {"note": "Not needed"}),
}


def _decide(org: Org, ar_id: str, state: str) -> None:
    """Take a raised request on to `state` (one of `REQUEST_STEPS`), one decision at a time."""
    path = (state,) if state == DECLINED else REQUEST_STEPS[1 : REQUEST_STEPS.index(state) + 1]
    for step in path:
        if step == EXECUTED:
            _execute(org, ar_id)
            continue
        who, url, body = DECISIONS[step]
        expect(org.as_(who).post(url.format(ar=ar_id), json=body))


def _execute(org: Org, ar_id: str) -> None:
    """Mark the task executed, as whichever demo executor's group it went to."""
    refusals = []
    for email in EXECUTORS:
        r = org.as_(email).post(f"/v1/gold/tasks/{ar_id}/executed", json={"outcome": "Blocked at the firewall"})
        if r.is_success:
            return
        refusals.append(f"{email}: {r.status_code} {r.text[:ERROR_PREVIEW_CHARS]}")
    raise DrillFailed(f"no demo executor could mark {ar_id} executed: {'; '.join(refusals)}")


def _load_requests(org: Org) -> list[dict[str, Any]]:
    """The load requests already raised (their justification starts with `REQUEST_MARKER`)."""
    rows = expect(org.as_(INTEL_LEAD).get("/v1/intel/action-requests", params={"status": "all"}))
    return [r for r in rows if str(r.get("justification") or "").startswith(REQUEST_MARKER)]


def _raise_on_team(org: Org, team: str, on_team: Sequence[Board], have: int) -> int:
    """Raise the team's requests from number `have` on, each taken to its state; returns how many."""
    raiser = org.as_(_lead(team).email)
    for n in range(have, REQUESTS_PER_TEAM):
        body = {
            "action_key": "block_ip_firewall",
            "target": f"198.51.100.{200 + n}",
            "scope": "all egress",
            "justification": f"{REQUEST_MARKER} {team} {n + 1}",
            "urgency": "routine",
        }
        ar = expect(raiser.post(f"/v1/investigations/{on_team[n % len(on_team)].id}/action-requests", json=body), 201)
        _decide(org, ar["id"], REQUEST_STEPS[n % len(REQUEST_STEPS)])
    return max(0, REQUESTS_PER_TEAM - have)


def add_requests(org: Org, all_boards: Sequence[Board]) -> int:
    """Raise the load requests each team is missing on its load boards."""
    have = _load_requests(org)
    added = 0
    for team in TEAMS:
        on_team = [b for b in all_boards if b.team == team]
        ids = {b.id for b in on_team}
        mine = sum(1 for r in have if (r.get("investigation") or {}).get("id") in ids)
        added += _raise_on_team(org, team, on_team, mine)
    return added


# ---- the run ---------------------------------------------------------------------------------


def run(base: str, concurrency: int) -> None:
    """Every part in turn; each prints what it added."""
    org = Org(base)
    try:
        org.ws = {w["slug"]: w["id"] for w in expect(org.as_(ADMIN).get("/v1/admin/workspaces"))}
        missing = [t for t in TEAMS if t not in org.ws]
        if missing:
            raise DrillFailed(f"the demo workspaces {missing} are missing: is BLUEMELD_SEED_DEMO=true set?")
        started = time.monotonic()
        _say("people", add_people(org), started)
        _say("systems", add_systems(org), started)
        there = len(boards(org, create=False))
        all_boards = boards(org, create=True)
        _say("boards", len(all_boards) - there, started)
        cards = _parallel([partial(fill_cards, org, b) for b in all_boards], concurrency)
        _say("cards", cards, started)
        found = _parallel([partial(fill_findings, org, b) for b in all_boards], concurrency)
        _say("events, observables and TTP reports", found, started)
        _say("action requests", add_requests(org, all_boards), started)
    finally:
        org.close()


def parse(argv: list[str]) -> argparse.Namespace:
    """The command line."""
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n", maxsplit=1)[0])
    parser.add_argument("base", help="the app's address, such as http://127.0.0.1:8013")
    parser.add_argument("--concurrency", type=int, default=DEFAULT_CONCURRENCY, help="boards filled at once")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    """Fill the stack; 0 when everything is there, 1 when the API refused something."""
    args = parse(argv)
    print(f"Filling {args.base} with load data", flush=True)
    try:
        run(args.base.rstrip("/"), max(1, args.concurrency))
    except (DrillFailed, httpx.HTTPError) as e:
        print(f"LOAD DATA FAILED: {e}", file=sys.stderr)
        return 1
    print("Load data in place", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
