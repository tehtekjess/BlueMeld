"""What the tests of a team's plan share (test_plan_*.py, test_races_plan*.py): asking its routes about a small
organization's team. The first functions are about its hypotheses; those about anything else say so."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from concurrent.futures import Future, ThreadPoolExecutor, wait
from datetime import timedelta
from http import HTTPStatus
from threading import Event
from typing import Any, Final

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.core.models import AuditLog, Workspace
from bluemeld.db import new_session, utcnow
from bluemeld.plan import service, suggested
from bluemeld.plan.models import PlanQuestionInvestigation
from bluemeld.requirements.models import Requirement

from conftest import UserClient
from helpers import outbox
from small_org import PASSWORD, SmallOrg, another_org

TACTIC: Final = "initial-access"
TEXT: Final = "The actor got in through a phishing attachment"
QUESTION: Final = "Did anyone else open the attachment?"
ROW: Final = "Which accounts opened it?"
ASSUMPTION: Final = "Only one mailbox was written to."
UNEXPECTED: Final = "Nothing points there."
RETENTION_DAYS: Final = 30
# How long a request under way waits for another one to get going, and then to finish, which it can't when it needs a
# row this one holds (`during`).
UNDER_WAY_SECONDS: Final = 30
MEANWHILE_SECONDS: Final = 1


def plan_url(org: SmallOrg, path: str = "") -> str:
    """The address of the team's plan, or of something on it."""
    return f"/v1/workspaces/{org.ws_id}/plan{path}"


def add(c: UserClient, org: SmallOrg, text: str = TEXT, **fields: Any) -> Any:
    """`c`'s request to add (or suggest) a hypothesis on the team's plan: its response."""
    return c.post(plan_url(org, "/hypotheses"), json={"tactic": TACTIC, "text": text, **fields})


def added(c: UserClient, org: SmallOrg, text: str = TEXT, **fields: Any) -> dict[str, Any]:
    """A hypothesis `c` added (or suggested), as the API returned it."""
    r = add(c, org, text, **fields)
    assert r.status_code == 201, r.text
    return dict(r.json())


def edit(c: UserClient, org: SmallOrg, hyp_id: str, **fields: Any) -> Any:
    """`c`'s request to change (or suggest a change to) a hypothesis: its response."""
    return c.patch(plan_url(org, f"/hypotheses/{hyp_id}"), json=fields)


def edited(c: UserClient, org: SmallOrg, hyp_id: str, **fields: Any) -> dict[str, Any]:
    """A hypothesis `c` changed (or suggested a change to), as the API returned it."""
    r = edit(c, org, hyp_id, **fields)
    assert r.status_code == 200, r.text
    return dict(r.json())


def decide(c: UserClient, org: SmallOrg, hyp_id: str, what: str) -> Any:
    """`c`'s request to `approve`, `decline` or `withdraw` a suggestion: its response."""
    return c.post(plan_url(org, f"/hypotheses/{hyp_id}/{what}"))


def decided(c: UserClient, org: SmallOrg, hyp_id: str, what: str) -> dict[str, Any]:
    """What the API returned for a suggestion `c` approved, declined or withdrew."""
    r = decide(c, org, hyp_id, what)
    assert r.status_code == 200, r.text
    return dict(r.json())


def remove(c: UserClient, org: SmallOrg, hyp_id: str) -> Any:
    """`c`'s request to take a hypothesis off the plan: its response."""
    return c.delete(plan_url(org, f"/hypotheses/{hyp_id}"))


def set_supporting(c: UserClient, org: SmallOrg, req_id: str, hyp_ids: list[str]) -> Any:
    """`c`'s request to choose the hypotheses that support a requirement: its response."""
    return c.put(plan_url(org, f"/requirements/{req_id}/hypotheses"), json={"hypothesis_ids": hyp_ids})


def plan_list(c: UserClient, org: SmallOrg) -> dict[str, Any]:
    """What the team's plan lists, as `c` reads it."""
    return dict(c.ok("get", plan_url(org, "/list")))


def listed(c: UserClient, org: SmallOrg, hyp_id: str) -> dict[str, Any]:
    """One hypothesis on the team's plan, as `c` reads it in the list."""
    (found,) = [h for h in plan_list(c, org)["hypotheses"] if h["id"] == hyp_id]
    return dict(found)


def requirement(org: SmallOrg, text: str = "How did they get in?") -> str:
    """A requirement Management added to the incident's list; its id."""
    return str(org.mgmt.ok("post", "/v1/requirements", json={"text": text})["id"])


def another_organizations_requirement(db: Session) -> str:
    """A requirement on another organization's list; its id."""
    r = Requirement(org_id=another_org(db, "elsewhere", "root@elsewhere.test", PASSWORD).id, text="Theirs?")
    db.add(r)
    db.commit()
    return r.id


def close_requirement(org: SmallOrg, req_id: str) -> None:
    """Management closes a requirement, which takes it off the list."""
    org.mgmt.ok("patch", f"/v1/requirements/{req_id}", json={"status": "closed"})


# ---- the tactics not expected --------------------------------------------------------------------------------


def mark(c: UserClient, org: SmallOrg, tactic: str = TACTIC, reason: str = UNEXPECTED) -> Any:
    """`c`'s request to mark a tactic as not expected, or to say why again: its response."""
    return c.put(plan_url(org, f"/tactics/{tactic}/not-expected"), json={"reason": reason})


def unmark(c: UserClient, org: SmallOrg, tactic: str = TACTIC) -> Any:
    """`c`'s request to take the mark off a tactic: its response."""
    return c.delete(plan_url(org, f"/tactics/{tactic}/not-expected"))


def marked(c: UserClient, org: SmallOrg) -> dict[str, dict[str, Any]]:
    """The tactics that are not expected, as `c` reads them in the list: each one's reason, who said so and when."""
    return {t["id"]: t["not_expected"] for t in plan_list(c, org)["tactics"] if t["not_expected"]}


# ---- what it knows -------------------------------------------------------------------------------------------


def known_url(org: SmallOrg, known_id: str) -> str:
    """The address of a fact or an assumption on the team's plan."""
    return plan_url(org, f"/known/{known_id}")


def assumed(c: UserClient, org: SmallOrg, text: str = ASSUMPTION) -> dict[str, Any]:
    """An assumption `c` added, as the API returned it."""
    return dict(c.ok("post", plan_url(org, "/known"), json={"kind": "assumption", "text": text}))


def rule_out(c: UserClient, org: SmallOrg, known_id: str, ruled_out: bool = True) -> Any:
    """`c`'s request to rule an assumption out, or to take that back: its response."""
    return c.patch(known_url(org, known_id), json={"ruled_out": ruled_out})


def assumptions(c: UserClient, org: SmallOrg) -> list[dict[str, Any]]:
    """The assumptions on the team's plan, as `c` reads them."""
    return list(c.ok("get", plan_url(org))["assumptions"])


# ---- its questions ----------------------------------------------------------------------------------------


def done(response: Any) -> dict[str, Any]:
    """What a request that has to succeed returned."""
    assert response.status_code < HTTPStatus.BAD_REQUEST, response.text
    return dict(response.json())


def question_url(org: SmallOrg, pq_id: str, what: str = "") -> str:
    """The address of a question on the team's plan, or of something done to it (`/move`)."""
    return plan_url(org, f"/questions/{pq_id}{what}")


def ask(c: UserClient, org: SmallOrg, text: str = QUESTION, **fields: Any) -> Any:
    """`c`'s request to add (or suggest) a question: its response. `fields` name what it sits under."""
    return c.post(plan_url(org, "/questions"), json={"text": text, **fields})


def another_question(org: SmallOrg, hyp_id: str, text: str = "What else did they read?", **fields: Any) -> str:
    """One more question on the team's plan, under a hypothesis; its id."""
    return str(done(ask(org.mgmt, org, text, hypothesis_id=hyp_id, **fields))["id"])


def edit_question(c: UserClient, org: SmallOrg, pq_id: str, **fields: Any) -> Any:
    """`c`'s request to change (or suggest a change to) a question: its response."""
    return c.patch(question_url(org, pq_id), json=fields)


def decide_question(c: UserClient, org: SmallOrg, pq_id: str, what: str) -> Any:
    """`c`'s request to `approve`, `decline` or `withdraw` a suggested question or change: its response."""
    return c.post(question_url(org, pq_id, f"/{what}"))


def remove_question(c: UserClient, org: SmallOrg, pq_id: str) -> Any:
    """`c`'s request to take a question off the plan: its response."""
    return c.delete(question_url(org, pq_id))


def move(c: UserClient, org: SmallOrg, pq_id: str, direction: str) -> Any:
    """`c`'s request to move a question one place `up` or `down`, or to the `top` or `bottom` of its priority: its
    response."""
    return c.post(question_url(org, pq_id, "/move"), json={"direction": direction})


def set_level(c: UserClient, org: SmallOrg, pq_id: str, level: str) -> Any:
    """`c`'s request to give a question a priority: its response."""
    return c.put(question_url(org, pq_id, "/level"), json={"level": level})


def set_owner(c: UserClient, org: SmallOrg, pq_id: str, user_id: str | None) -> Any:
    """`c`'s request to give a question an owner, or none: its response."""
    return c.put(question_url(org, pq_id, "/owner"), json={"user_id": user_id})


def answer(c: UserClient, org: SmallOrg, pq_id: str, text: str = "No, only j.moreno did.") -> Any:
    """`c`'s request to answer a question: its response."""
    return c.post(question_url(org, pq_id, "/answer"), json={"text": text})


def reopen(c: UserClient, org: SmallOrg, pq_id: str, why: str = "Only one mailbox was searched.") -> Any:
    """`c`'s request to say that a question is not actually answered: its response."""
    return c.post(question_url(org, pq_id, "/reopen"), json={"why": why})


def listed_question(c: UserClient, org: SmallOrg, pq_id: str) -> dict[str, Any]:
    """One question on the team's plan, as `c` reads it in the list."""
    (found,) = [q for q in plan_list(c, org)["questions"] if q["id"] == pq_id]
    return dict(found)


def order_of_work(c: UserClient, org: SmallOrg) -> list[tuple[str, str]]:
    """The questions on the team's plan as they are listed: each one's level and words."""
    return [(q["level"], q["text"]) for q in plan_list(c, org)["questions"] if q["state"] == "current"]


# ---- a question's investigation plan ----------------------------------------------------------------------


def investigation_plan(c: UserClient, org: SmallOrg, pq_id: str) -> dict[str, Any]:
    """A question's investigation plan, as `c` reads it."""
    return dict(c.ok("get", question_url(org, pq_id, "/rows")))


def add_row(c: UserClient, org: SmallOrg, pq_id: str, text: str = ROW, **fields: Any) -> Any:
    """`c`'s request to add a technical question to a question's investigation plan: its response."""
    return c.post(question_url(org, pq_id, "/rows"), json={"text": text, **fields})


def source(name: str, *steps: str | dict[str, Any], **fields: Any) -> dict[str, Any]:
    """A source to send, with these queries or actions (each its words, or whole)."""
    whole = [{"what": step} if isinstance(step, str) else step for step in steps]
    return {"name": name, "steps": whole, **fields}


def as_sent(row: dict[str, Any]) -> dict[str, Any]:
    """What saving a technical question sends, when nothing in it is changed."""
    kept = {name: row[name] for name in ("text", "why", "version")}
    sources = [
        {
            **{name: s[name] for name in ("id", "name", "gap")},
            "steps": [{name: k[name] for name in ("id", "what", "looking_for")} for k in s["steps"]],
        }
        for s in row["sources"]
    ]
    return {**kept, "ttps": [ttp["id"] for ttp in row["ttps"]], "sources": sources}


def save_row(c: UserClient, org: SmallOrg, row: dict[str, Any], **changes: Any) -> Any:
    """`c`'s request to save a technical question as it read it, but for `changes`: its response."""
    return c.put(plan_url(org, f"/rows/{row['id']}"), json={**as_sent(row), **changes})


def remove_row(c: UserClient, org: SmallOrg, row_id: str) -> Any:
    """`c`'s request to remove a technical question: its response."""
    return c.delete(plan_url(org, f"/rows/{row_id}"))


def answer_row(c: UserClient, org: SmallOrg, row_id: str, text: str = "Only j.moreno.") -> Any:
    """`c`'s request to answer a technical question: its response."""
    return c.put(plan_url(org, f"/rows/{row_id}/answer"), json={"text": text})


def record_step(c: UserClient, org: SmallOrg, step_id: str, **result: Any) -> Any:
    """`c`'s request to record what came of a query or an action: its response."""
    return c.patch(plan_url(org, f"/steps/{step_id}"), json=result)


def steps_of(row: dict[str, Any]) -> list[dict[str, Any]]:
    """The queries and actions of a technical question, whatever source they are on."""
    return [step for s in row["sources"] for step in s["steps"]]


# ---- its investigations --------------------------------------------------------------------------------------


def board(c: UserClient, org: SmallOrg, title: str = "Beacon from WKS-OPS-11", **fields: Any) -> str:
    """An investigation of the team's that `c` opened; its id."""
    opened = c.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title, **fields})
    return str(opened["investigation"]["id"])


def link(c: UserClient, org: SmallOrg, pq_id: str, add_ids: Sequence[str] = (), remove_ids: Sequence[str] = ()) -> Any:
    """`c`'s request to link a question to investigations, and to unlink it from others: its response."""
    body = {"add": list(add_ids), "remove": list(remove_ids)}
    return c.put(question_url(org, pq_id, "/investigations"), json=body)


def link_board(c: UserClient, inv_id: str, add_ids: Sequence[str] = (), remove_ids: Sequence[str] = ()) -> Any:
    """`c`'s request to link an investigation to questions, and to unlink it from others: its response."""
    return c.put(f"/v1/investigations/{inv_id}/plan", json={"add": list(add_ids), "remove": list(remove_ids)})


def board_plan(c: UserClient, inv_id: str) -> dict[str, Any]:
    """What an investigation shows of the plan, as `c` reads it."""
    return dict(c.ok("get", f"/v1/investigations/{inv_id}/plan"))


def served_by(c: UserClient, inv_id: str) -> list[str]:
    """The questions an investigation serves, as `c` reads them on it, by id."""
    return [q["id"] for q in board_plan(c, inv_id)["questions"]]


def worked_in(c: UserClient, org: SmallOrg, pq_id: str) -> list[str]:
    """The investigations that work a question, as `c` reads them on the plan, by id."""
    return [inv["id"] for inv in listed_question(c, org, pq_id)["investigations"]]


def unlinked(c: UserClient, org: SmallOrg) -> list[str]:
    """The investigations that serve no question, as `c` reads them on the plan, by id."""
    return [inv["id"] for inv in plan_list(c, org)["unlinked"]]


def merge(c: UserClient, inv_id: str, into: str) -> Any:
    """`c`'s request to merge an investigation into another: its response."""
    return c.post(f"/v1/investigations/{inv_id}/merge", json={"into_id": into})


def close(c: UserClient, inv_id: str, **fields: Any) -> Any:
    """`c`'s request to close an investigation: its response."""
    return c.post(f"/v1/investigations/{inv_id}/close", json={"reason": "", **fields})


def work_in(c: UserClient, org: SmallOrg, row_id: str, inv_id: str | None) -> Any:
    """`c`'s request to say which investigation works a technical question, or that none does: its response."""
    return c.put(plan_url(org, f"/rows/{row_id}/investigation"), json={"investigation_id": inv_id})


def worked_rows(c: UserClient, inv_id: str) -> list[str]:
    """The technical questions an investigation works, as `c` reads them on it, by id."""
    return [row["id"] for q in board_plan(c, inv_id)["questions"] for row in q["worked_rows"]]


def post_card(c: UserClient, inv_id: str, text: str = "Two people opened it.", **fields: Any) -> str:
    """A card `c` posted on an investigation; its id."""
    return str(c.ok("post", f"/v1/investigations/{inv_id}/cards", json={"body": text, **fields})["id"])


def delete_card(c: UserClient, card_id: str) -> Any:
    """`c`'s request to delete a card: its response."""
    return c.delete(f"/v1/cards/{card_id}")


def cite(
    c: UserClient, org: SmallOrg, step_id: str, add_ids: Sequence[str] = (), remove_ids: Sequence[str] = ()
) -> Any:
    """`c`'s request to cite cards as what came of a query, and to leave others out: its response."""
    body = {"add": list(add_ids), "remove": list(remove_ids)}
    return c.put(plan_url(org, f"/steps/{step_id}/cards"), json=body)


def cited(row: dict[str, Any]) -> list[list[str]]:
    """The cards each result on a technical question cites, by id."""
    return [[card["id"] for card in step["cards"]] for step in steps_of(row)]


def only_row(c: UserClient, org: SmallOrg, pq_id: str) -> dict[str, Any]:
    """The one technical question of a question, as `c` reads it."""
    (row,) = investigation_plan(c, org, pq_id)["rows"]
    return dict(row)


def read_elsewhere(c: UserClient, org: SmallOrg, db: Session, closed: str, survivor: str) -> list[Any]:
    """What anyone who can open two investigations reads of them, and what webhooks send, as the first, which is closed,
    is reopened and merged into the second: nothing of it is for the plan's readers alone."""
    reopened = org.lead.ok("post", f"/v1/investigations/{closed}/reopen")
    done(merge(org.lead, closed, survivor))
    return [
        reopened,
        c.ok("get", f"/v1/investigations/{survivor}"),
        *(c.ok("get", f"/v1/investigations/{each}/cards") for each in (closed, survivor)),
        c.ok("get", f"/v1/workspaces/{org.ws_id}/investigations"),
        [event.payload for event in outbox(db)],
    ]


def links_recorded(db: Session) -> list[tuple[str, str | None, Any]]:
    """The audit entries about the links, oldest first: each one's action, question and detail."""
    db.expire_all()
    rows = db.scalars(select(AuditLog).where(AuditLog.action.startswith("plan.investigation_")).order_by(AuditLog.id))
    return [(a.action, a.target_id, a.detail) for a in rows.all()]


def stored_links(db: Session) -> set[tuple[str, str]]:
    """Every link that is stored: its question and its investigation."""
    db.expire_all()
    return {(row.question_id, row.investigation_id) for row in db.scalars(select(PlanQuestionInvestigation)).all()}


def past_retention(org: SmallOrg, monkeypatch: pytest.MonkeyPatch) -> None:
    """Put every closed investigation past its retention."""
    org.admin.ok("put", "/v1/admin/organization", json={"retention_days": RETENTION_DAYS})
    monkeypatch.setattr(worker, "utcnow", lambda: utcnow() + timedelta(days=RETENTION_DAYS + 1))


# ---- either ------------------------------------------------------------------------------------------------


def just_before_the_lock(monkeypatch: pytest.MonkeyPatch, kind: type[Any], row_id: str, **fields: Any) -> None:
    """Make someone change a row after a route has read what it acts on, and before it takes the team's row."""
    hold = suggested.hold

    def changed_meanwhile(db: Session, ws: Workspace, *rows: suggested.SuggestedRow) -> None:
        with new_session() as other:
            for name, value in fields.items():
                setattr(other.get_one(kind, row_id), name, value)
            other.commit()
        hold(db, ws, *rows)

    monkeypatch.setattr(suggested, "hold", changed_meanwhile)


def during(
    monkeypatch: pytest.MonkeyPatch, send: Callable[[], Any], rival: Callable[[], Any], *, calls: tuple[Any, str]
) -> list[Any]:
    """The responses to `send` and to `rival`, which is sent once `send` has made its change and not yet committed it.
    `send` goes on once the rival has read what it acts on and called `calls` (a module and a function of it, where
    the route looks it up), and is done or has waited MEANWHILE_SECONDS for what `send` holds."""
    announce, called = service.announce, getattr(*calls)
    rivals: list[Future[Any]] = []
    under_way = Event()

    def called_by_rival(*args: Any, **kwargs: Any) -> Any:
        under_way.set()
        return called(*args, **kwargs)

    with ThreadPoolExecutor(max_workers=1) as pool, monkeypatch.context() as patch:

        def meanwhile(db: Session, ws_id: str) -> None:
            if not rivals:  # the rival's own announcement goes straight on
                rivals.append(pool.submit(rival))
                assert under_way.wait(UNDER_WAY_SECONDS)
                wait(rivals, timeout=MEANWHILE_SECONDS)
            announce(db, ws_id)

        patch.setattr(service, "announce", meanwhile)
        patch.setattr(*calls, called_by_rival)
        return [send(), rivals[0].result()]


def person(c: UserClient) -> dict[str, Any]:
    """Someone as the plan names them."""
    return {"id": c.me["user"]["id"], "name": c.me["user"]["name"]}


def live_updates(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str, Any]]:
    """The live updates the plan sends from now on, as they are sent: each one's topic, kind and data."""
    sent: list[tuple[str, str, Any]] = []
    monkeypatch.setattr(
        "bluemeld.plan.service.publish", lambda _db, topic, kind, **data: sent.append((topic, kind, data))
    )
    return sent


def told(org: SmallOrg) -> list[tuple[str, str, Any]]:
    """The live updates that tell the team, the Intel cell and Management that the team's plan changed."""
    team = {"workspace_id": org.ws_id}
    return [(f"ws:{org.ws_id}", "plan", {}), ("intel", "plan", team), ("mgmt", "plan", team)]
