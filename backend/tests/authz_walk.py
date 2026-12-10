"""The authorization matrix walk: the demo organization dressed so every role has something to
reach, the callers the matrix has columns for, and the request each route gets.

`authz_matrix.py` says what each caller should get from each route; `test_authz_matrix.py` asks.
Path parameters come from Blue team 1 (the tenancy walk's `blue1_ids`, plus the objects built
here); a route that needs a particular object or state names it in `authz_requests.REQUESTS`. The
matrix's row format (`Row`, `parse`) is here too, so authz_matrix.py holds only the table."""

from __future__ import annotations

import io
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.boards.models import Card, CardKind, Event, Evidence
from bluemeld.bulletins.models import Bulletin
from bluemeld.core.models import ApiScope
from bluemeld.environment.models import EnvSubnet, System
from bluemeld.observables.models import Observable
from bluemeld.reports.models import Review, Version, VersionState
from bluemeld.ttp.models import TTPReport, TTPStatus

from authz_requests import REQUESTS, Req, fill, route_of
from conftest import Demo, UserClient, inv_by_prefix
from helpers import client_token
from picture_kit import UPLOAD_PATH, image_bytes, upload
from tenancy_walk import blue1_ids

if TYPE_CHECKING:
    from httpx2 import Response

# ---- the callers --------------------------------------------------------------------------

# The demo people behind the person columns (see authz_matrix.py for what each column means).
PEOPLE: Final[Mapping[str, str]] = {
    "I": "alice",
    "L": "lee",
    "N": "ivy",
    "D": "ian",
    "M": "mara",
    "G": "gus",
    "A": "admin",
    "O": "bob",
}
# The executor-group member the walk adds, in column X: no role at all, only the `gold` executor
# group. A password set through the admin API must meet the password policy.
EXECUTOR_COLUMN: Final = "X"
EXECUTOR_PASSWORD: Final = "xena-runs-the-gold-tasks"
EXECUTOR: Final = {
    "display_name": "Xena Ortiz",
    "email": "xena@demo.test",
    "password": EXECUTOR_PASSWORD,
    "roles": [],
    "executor_groups": ["gold"],
}
ALL_SCOPES: Final = tuple(ApiScope)
SIGNED_OUT: Final = "U"


@dataclass(frozen=True)
class ClientSpec:
    """A service account the walk registers: its scopes, and the workspaces it is limited to."""

    scopes: tuple[str, ...]
    blue2_only: bool = False


CLIENTS: Final[Mapping[str, ClientSpec]] = {
    "S": ClientSpec(ALL_SCOPES),
    "Z": ClientSpec(()),
    "W": ClientSpec(ALL_SCOPES, blue2_only=True),
}


def without(scope: str) -> str:
    """The caller key of a service account holding every scope but `scope`."""
    return f"-{scope}"


class Caller:
    """Someone the walk sends requests as: a person, a service account, or nobody."""

    def __init__(self, http: TestClient | UserClient, headers: Mapping[str, str] | None = None) -> None:
        self.http = http
        self.headers = dict(headers or {})

    def request(self, method: str, url: str, **kw: Any) -> Response:
        """Send one request with this caller's credentials."""
        if self.headers:
            kw["headers"] = {**self.headers, **kw.get("headers", {})}
        return self.http.request(method, url, **kw)


# ---- the matrix's rows ---------------------------------------------------------------------

# The callers, in the order of the matrix's columns (see authz_matrix.py).
COLUMNS: Final = ("I", "L", "N", "D", "M", "G", "X", "A", "O", "S", "Z", "W", SIGNED_OUT)
ALLOWED: Final = "+"
FORBIDDEN: Final = "F"
NOT_FOUND: Final = "N"
# A cell written in the pending form, and what it means.
PENDING_FORMS: Final[Mapping[str, str]] = {"*": ALLOWED, "f": FORBIDDEN, "n": NOT_FOUND}
OUTCOMES: Final = frozenset({ALLOWED, FORBIDDEN, NOT_FOUND, SIGNED_OUT})
EITHER: Final = "|"
WITHOUT: Final = "="


@dataclass(frozen=True)
class Row:
    """One row: the cells as written, and the scopes a service account needs."""

    key: str
    cells: Mapping[str, str]
    needs: tuple[str, ...]

    def expected(self, column: str) -> str:
        """What the caller in `column` gets: `+`, `F`, `N` or `U`."""
        cell = self.cells[column]
        return PENDING_FORMS.get(cell, cell)

    def pending(self, column: str) -> bool:
        """Whether the cell is awaiting a product decision."""
        return self.cells[column] in PENDING_FORMS

    def expected_without(self, scope: str) -> str:
        """What a service account holding every scope but `scope` gets."""
        for need in self.needs:
            name, _, outcome = need.partition(WITHOUT)
            if name == scope:
                return outcome or self.expected("Z")
        return self.expected("S")

    def scopes(self) -> set[str]:
        """Every scope the row names."""
        return {s for need in self.needs for s in need.partition(WITHOUT)[0].split(EITHER)}


def parse(text: str) -> dict[str, Row]:
    """The rows of a matrix table, by key (`METHOD /path` or `METHOD /path #variant`)."""
    rows: dict[str, Row] = {}
    for line in text.splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        words = line.split()
        method, path, rest = words[0], words[1], words[2:]
        key = f"{method} {path}"
        if rest[0].startswith("#"):
            key, rest = f"{key} {rest[0]}", rest[1:]
        cells, needs = rest[: len(COLUMNS)], rest[len(COLUMNS) :]
        assert len(cells) == len(COLUMNS), line  # nosec B101  # a malformed row is a bug in authz_matrix.py
        rows[key] = Row(key=key, cells=dict(zip(COLUMNS, cells)), needs=tuple(needs))
    return rows


# ---- the world ----------------------------------------------------------------------------


@dataclass
class World:
    """The demo organization as the walk finds it: the ids its requests use, and its callers."""

    app: FastAPI
    ids: dict[str, Any]
    client_for: Callable[[str], UserClient]
    admin: UserClient
    callers: dict[str, Caller] = field(default_factory=dict)

    def caller(self, key: str) -> Caller:
        """The caller for a column key (or `without(scope)`), signed in on first use."""
        if key not in self.callers:
            self.callers[key] = self._make(key)
        return self.callers[key]

    def _make(self, key: str) -> Caller:
        if key == SIGNED_OUT:
            return Caller(TestClient(self.app))
        if key in PEOPLE:
            return Caller(self.client_for(PEOPLE[key]))
        if key == EXECUTOR_COLUMN:
            return Caller(executor_client(self.app))
        spec = CLIENTS.get(key) or ClientSpec(tuple(s for s in ALL_SCOPES if s != key.removeprefix("-")))
        body = {
            "name": f"authz {key}",
            "scopes": list(spec.scopes),
            "workspace_ids": [self.ids["ws2"]] if spec.blue2_only else [],
        }
        created = self.admin.ok("post", "/v1/admin/api-clients", json=body)
        anon = TestClient(self.app)
        return Caller(anon, {"Authorization": f"Bearer {client_token(anon, created)}"})


def executor_client(app: FastAPI) -> UserClient:
    """Xena, the executor the walk adds (`EXECUTOR`), signed in."""
    return UserClient(app, str(EXECUTOR["email"]), EXECUTOR_PASSWORD)


def _note_by(db: Session, inv_id: str, author_id: str) -> str:
    card_id = db.scalar(
        select(Card.id).where(
            Card.investigation_id == inv_id,
            Card.author_id == author_id,
            Card.kind == CardKind.NOTE,
            Card.deleted_at.is_(None),
        )
    )
    assert card_id is not None  # nosec B101  # the demo seeds a note by the board's author
    return card_id


def _action_requests(world_ids: dict[str, Any], client_for: Callable[[str], UserClient]) -> None:
    """Action requests on board #2 in each state a route acts on: raised (the demo's), endorsed,
    approved (routed to `gold`, so Gold and the executor read the board, and citing its evidence, so
    they and Management see that), and returned."""
    alice, ivy, mara = client_for("alice"), client_for("ivy"), client_for("mara")
    b2 = world_ids["inv_id"]

    def raise_one(target: str, evidence_ids: tuple[str, ...] = ()) -> str:
        body = {
            "action_key": "block_ip_firewall",
            "target": target,
            "justification": "C2 address",
            "evidence_ids": list(evidence_ids),
        }
        return str(alice.ok("post", f"/v1/investigations/{b2}/action-requests", json=body)["id"])

    endorsed = raise_one("203.0.113.81")
    ivy.ok("post", f"/v1/action-requests/{endorsed}/endorse", json={})
    approved = raise_one("203.0.113.82", (world_ids["ev_id"],))
    ivy.ok("post", f"/v1/action-requests/{approved}/endorse", json={})
    mara.ok("post", f"/v1/action-requests/{approved}/approve", json={})
    failed = raise_one("203.0.113.83")
    ivy.ok("post", f"/v1/action-requests/{failed}/endorse", json={})
    mara.ok("post", f"/v1/action-requests/{failed}/approve", json={})
    returned = raise_one("203.0.113.84")
    ivy.ok("post", f"/v1/action-requests/{returned}/return", json={"note": "Which firewall?"})
    world_ids.update(ar_endorsed=endorsed, ar_approved=approved, ar_failed=failed, ar_returned=returned)


def build_world(app: FastAPI, demo: Demo, db: Session, client_for: Callable[[str], UserClient]) -> World:
    """Blue team 1's objects, with what the matrix needs beyond the tenancy walk's ids."""
    ids = blue1_ids(demo, db, client_for)
    admin, alice, ivy, mara = client_for("admin"), client_for("alice"), client_for("ivy"), client_for("mara")
    ids["ws2"] = demo["ws"]["blue-2"].id
    ids["path"] = "intel/queue"  # the front end's catch-all
    admin.ok("post", "/v1/admin/users", json=EXECUTOR)
    b1, b2 = inv_by_prefix(demo, "Finance workstation"), inv_by_prefix(demo, "Suspicious scheduled task")
    b3, b5 = inv_by_prefix(demo, "Password spraying"), inv_by_prefix(demo, "RDP from")
    ids.update(b1=b1.id, b3=b3.id, b5=b5.id)
    _action_requests(ids, client_for)
    alice.ok("post", UPLOAD_PATH, **upload(image_bytes()))  # {user_id} is hers: a picture to read
    ids["card_note"] = _note_by(db, b2.id, demo["users"]["alice"].id)
    ids["card_edited"] = _note_by(db, b1.id, demo["users"]["alice"].id)
    ids["card_lead"] = client_for("lee").ok("post", f"/v1/investigations/{b2.id}/cards", json={"body": "Lee's note"})[
        "id"
    ]
    ids["card_intel"] = ivy.ok("post", f"/v1/investigations/{b2.id}/cards", json={"body": "Intel: seen before."})["id"]
    ids["card_promote"] = alice.ok("post", f"/v1/investigations/{b2.id}/cards", json={"body": "beacon every 60s"})["id"]
    ids["req_suggested"] = client_for("lee").ok("post", "/v1/requirements", json={"text": "Authz suggestion?"})["id"]
    ids["hyp_suggested"] = client_for("lee").ok(
        "post",
        f"/v1/workspaces/{ids['ws_id']}/plan/hypotheses",
        json={"tactic": "impact", "text": "Authz suggested hypothesis"},
    )["id"]
    ids["pq_suggested"] = client_for("lee").ok(
        "post",
        f"/v1/workspaces/{ids['ws_id']}/plan/questions",
        json={"text": "Authz suggested question?", "hypothesis_id": ids["hyp_id"]},
    )["id"]
    _reports(ids, db)
    _management_objects(ids, db, mara)
    for draft in ("bul_draft", "bul_draft2"):
        ids[draft] = ivy.ok("post", "/v1/intel/bulletins", json={"title": "Draft advisory", "body": "x"})["id"]
    ids["key"] = alice.ok("post", "/v1/observable-types", json={"label": "Ticket number"})["key"]
    ids["hook_id"] = admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "authz", "url": "https://hooks.example/authz", "event_types": ["version.created"]},
    )["id"]
    ids["client_id"] = admin.ok("post", "/v1/admin/api-clients", json={"name": "authz target", "scopes": []})["id"]
    ids["identifier_id"] = _identifier(db, ids["system_id"])
    ids["subnet_id"] = db.scalar(
        select(EnvSubnet.id).where(EnvSubnet.workspace_id == ids["ws_id"]).order_by(EnvSubnet.id)
    )
    ids["spider"] = next(a["id"] for a in ivy.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    for put in ("pipeline", "action-types"):
        ids[f"admin_{put.replace('-', '_')}"] = admin.ok("get", f"/v1/admin/{put}")
    for put in ("question-bank", "data-sources", "canned-questions"):
        ids[f"intel_{put.replace('-', '_')}"] = ivy.ok("get", f"/v1/intel/{put}")
    db.expire_all()
    return World(app=app, ids=ids, client_for=client_for, admin=admin)


def _reports(ids: dict[str, Any], db: Session) -> None:
    """TTP reports in the states their routes act on, and the versions behind them."""

    def ttp_in(status: str, inv_id: str | None = None) -> str:
        stmt = select(TTPReport.id).where(TTPReport.status == status)
        if inv_id:
            stmt = stmt.where(TTPReport.investigation_id == inv_id)
        found = db.scalar(stmt.order_by(TTPReport.number))
        assert found is not None, status  # nosec B101  # the demo has a report in every state used
        return found

    ids["ttp_submitted"] = ttp_in(TTPStatus.SUBMITTED)  # #3, waiting in the Fusion cell queue
    ids["ttp_intel_review"] = ttp_in(TTPStatus.INTEL_REVIEW)  # #1's T1048, claimed by the Intel lead
    ids["ttp_accepted"] = ttp_in(TTPStatus.ACCEPTED, ids["b1"])
    ids["ver_pending"] = db.scalar(
        select(Version.id).where(Version.state == VersionState.PENDING, Version.tlp == "AMBER")
    )
    ids["ver_accepted"] = db.scalar(
        select(Version.id).where(Version.state == VersionState.ACCEPTED, Version.investigation_id == ids["b1"])
    )
    ids["review_intel"] = db.scalar(select(Review.id).where(Review.ttp_report_id == ids["ttp_submitted"]))


def _management_objects(ids: dict[str, Any], db: Session, mara: UserClient) -> None:
    """A Management comment with a suggestion on board #1, which a version shows Management."""
    t = db.get(TTPReport, ids["ttp_accepted"])
    assert t is not None  # nosec B101  # found just above
    obs = db.scalar(select(Observable.id).where(Observable.workspace_id == t.workspace_id, Observable.type == "ip"))
    card = mara.ok(
        "post",
        f"/v1/management/investigations/{ids['b1']}/comments",
        json={
            "body": "Tie this address to the report?",
            "ttp_report_id": t.id,
            "suggestion": {"type": "tie_observable", "observable_id": obs},
        },
    )
    ids["card_suggestion"] = card["id"]
    ids["bul_published"] = db.scalar(select(Bulletin.id).where(Bulletin.status == "published"))


def _identifier(db: Session, system_id: str) -> str | None:
    s = db.get(System, system_id)
    assert s is not None  # nosec B101  # blue1_ids found it
    return db.scalar(
        select(Observable.id).where(Observable.workspace_id == s.workspace_id, Observable.value == s.label)
    )


# ---- helpers for the focused tests --------------------------------------------------------


def board_2_ids(demo: Demo, db: Session) -> dict[str, Any]:
    """Board #2 (open, with a draft TTP report and an open question for Gold) and what is on it."""
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    return {
        "inv": b2.id,
        "other": inv_by_prefix(demo, "Password spraying").id,
        "event": db.scalar(select(Event.id).where(Event.investigation_id == b2.id)),
        "ev": db.scalar(select(Evidence.id).where(Evidence.investigation_id == b2.id)),
        "obs": db.scalar(
            select(Observable.id).where(Observable.workspace_id == b2.workspace_id, Observable.value == "WKS-HR-02")
        ),
        "ttp": db.scalar(select(TTPReport.id).where(TTPReport.investigation_id == b2.id)),
        "ws": b2.workspace_id,
    }


def ask(c: UserClient, request: tuple[str, str, Any], ids: Mapping[str, Any]) -> Response:
    """Send `request`, a (method, path, JSON body or None), as `c`; `{name}`s in the path and
    "{name}" values in the body are filled from `ids`."""
    method, path, body = request
    return c.request(method.upper(), path.format(**ids), json=fill(body, ids) if body is not None else None)


def routes(app: FastAPI) -> list[tuple[str, str]]:
    """Every (method, path) the application serves, from its route table."""
    out: list[tuple[str, str]] = []
    for rc in iter_route_contexts(app.routes):
        if isinstance(rc.original_route, APIRoute) and rc.path is not None:
            out.extend((m, rc.path) for m in sorted(rc.methods or ()))
    return out


_PATH_PARAM = re.compile(r"\{(\w+)(?::\w+)?\}")


def send(world: World, caller: Caller, key: str) -> Response:
    """Send the row's request (see `REQUESTS`) as `caller`."""
    method, path = route_of(key).split(" ", 1)
    req = REQUESTS.get(key, Req())
    ids = world.ids
    url = _PATH_PARAM.sub(lambda m: str(ids[req.path.get(m.group(1), m.group(1))]), path)
    kw: dict[str, Any] = {"params": fill(dict(req.params), ids)}
    if req.file is not None:
        name, content, mime = req.file
        kw["files"] = {"file": (name, io.BytesIO(content), mime)}
    elif req.json is not None:
        kw["json"] = fill(req.json, ids)
    elif method in {"POST", "PUT", "PATCH"}:
        kw["json"] = {}
    return caller.request(method, url, **kw)
