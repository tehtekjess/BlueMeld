"""Requirements: what Management needs to know about the incident (SPEC 2.19). Management adds them (anyone
else suggests one: test_requirement_suggestions.py); Management and the Intel cell edit, order and close them,
and answer them, and every answer is kept; the list shows the teams what is asked and where it stands, never the
answers; questions are filed under them."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.requirements import service

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _add(c: UserClient, text: str = "Is data leaving the network?", why: str = "") -> dict[str, Any]:
    return dict(c.ok("post", "/v1/requirements", json={"text": text, "why": why}))


def _answer(c: UserClient, req_id: str, text: str = "Yes, to 203.0.113.7.", confidence: str = "medium") -> Any:
    return c.post(f"/v1/requirements/{req_id}/answer", json={"text": text, "confidence": confidence})


# ---- writing and ordering ------------------------------------------------------------------------


def test_management_adds_requirements_in_order(org):
    first = _add(org.mgmt, why="Whether to notify the regulator")
    second = _add(org.mgmt, "Is the actor still active?")

    listed = org.mgmt.ok("get", "/v1/requirements")

    assert [r["id"] for r in listed] == [first["id"], second["id"]]
    assert first["status"] == "open" and first["answer"] is None and first["why"] == "Whether to notify the regulator"
    assert first["created_by"]["name"] == org.mgmt.me["user"]["name"]


def test_a_team_member_changes_no_requirement(org):
    req = _add(org.mgmt)

    r = org.lead.patch(f"/v1/requirements/{req['id']}", json={"text": "How did they get in?"})

    assert r.status_code == 403
    assert r.json()["detail"] == "Only Management and the Intel cell change the requirements"


def test_a_requirement_needs_its_question(org):
    r = org.mgmt.post("/v1/requirements", json={"text": "  "})

    assert r.status_code == 422 and r.json()["detail"] == "Write what needs to be known"


def test_the_list_is_reordered_whole(org):
    a, b, c = (_add(org.mgmt, t)["id"] for t in ("A?", "B?", "C?"))

    org.intel_lead.ok("put", "/v1/requirements/order", json={"ids": [c, a, b]})

    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [c, a, b]
    partial = org.mgmt.put("/v1/requirements/order", json={"ids": [c, a]})
    assert partial.status_code == 422
    assert partial.json()["detail"] == "List every requirement that is not closed, once each"


def test_closing_puts_a_requirement_last_and_reopening_at_the_end_of_the_list(org):
    a, b = (_add(org.mgmt, t)["id"] for t in ("A?", "B?"))

    closed = org.mgmt.ok("patch", f"/v1/requirements/{a}", json={"status": "closed"})
    assert closed["status"] == "closed" and closed["closed_at"]
    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [b, a]
    org.mgmt.ok("put", "/v1/requirements/order", json={"ids": [b]})  # the closed one is not ordered

    org.intel_lead.ok("patch", f"/v1/requirements/{a}", json={"status": "open"})
    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [b, a]


def test_editing_a_requirement_changes_its_text_and_reason(org):
    req = _add(org.mgmt)

    edited = org.intel_lead.ok("patch", f"/v1/requirements/{req['id']}", json={"why": "Notification deadline"})

    assert edited["why"] == "Notification deadline" and edited["text"] == req["text"]


def test_the_list_holds_twenty_requirements_at_most(org):
    first = _add(org.mgmt, "Requirement 0?")
    org.mgmt.ok("patch", f"/v1/requirements/{first['id']}", json={"status": "closed"})
    for n in range(1, 21):
        _add(org.mgmt, f"Requirement {n}?")

    full = org.mgmt.post("/v1/requirements", json={"text": "One more?"})
    reopened = org.mgmt.patch(f"/v1/requirements/{first['id']}", json={"status": "open"})

    assert full.status_code == 409 and full.json()["detail"] == "Keep to 20 requirements: close one first"
    assert reopened.status_code == 409 and reopened.json()["detail"] == "Keep to 20 requirements: close one first"


def test_the_closed_requirements_come_last_the_most_recently_closed_first(org):
    a, b, c = (_add(org.mgmt, t)["id"] for t in ("A?", "B?", "C?"))
    for req_id in (a, b):
        org.mgmt.ok("patch", f"/v1/requirements/{req_id}", json={"status": "closed"})

    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [c, b, a]


@pytest.mark.parametrize(
    ("field", "size", "message"),
    [
        ("text", 501, "Keep the requirement to 500 characters"),
        ("why", 2001, "Keep why it matters to 2000 characters"),
    ],
)
def test_a_requirement_is_kept_short(org, field, size, message):
    body = {"text": "Is data leaving the network?", field: "x" * size}

    r = org.mgmt.post("/v1/requirements", json=body)

    assert r.status_code == 422 and r.json()["detail"] == message


# ---- answers ---------------------------------------------------------------------------------------


def test_the_intel_cell_answers_and_every_answer_is_kept(org):
    req = _add(org.mgmt)

    _answer(org.intel_lead, req["id"], "Not yet.", "low")
    latest = _answer(org.intel_lead, req["id"], "Yes, over DNS.", "high").json()
    detail = org.mgmt.ok("get", f"/v1/requirements/{req['id']}")

    assert latest["status"] == "answered"
    assert latest["answer"]["text"] == "Yes, over DNS." and latest["answer"]["confidence"] == "high"
    assert latest["answer"]["by"]["name"] == org.intel_lead.me["user"]["name"]
    assert [a["text"] for a in detail["answers"]] == ["Yes, over DNS.", "Not yet."]


def test_management_and_the_intel_cell_answer_and_a_team_member_does_not(org):
    req = _add(org.mgmt)

    answered = _answer(org.mgmt, req["id"])
    r = _answer(org.lead, req["id"])

    assert answered.status_code == 200 and answered.json()["answer"]["by"]["name"] == org.mgmt.me["user"]["name"]
    assert r.status_code == 403 and r.json()["detail"] == "Only Management and the Intel cell answer the requirements"


def test_an_answer_needs_text_and_a_known_confidence(org):
    req = _add(org.mgmt)

    assert _answer(org.intel_lead, req["id"], " ").json()["detail"] == "Write the answer"
    assert _answer(org.intel_lead, req["id"], "x" * 8001).json()["detail"] == "Keep the answer to 8000 characters"
    sure = _answer(org.intel_lead, req["id"], confidence="sure")
    assert sure.status_code == 422 and sure.json()["detail"] == "The confidence must be one of low, medium, high"


def test_a_closed_requirement_is_opened_again_before_it_is_answered(org):
    req = _add(org.mgmt)
    org.mgmt.ok("patch", f"/v1/requirements/{req['id']}", json={"status": "closed"})

    r = _answer(org.intel_lead, req["id"])

    assert r.status_code == 409 and r.json()["detail"] == "Open the requirement again before answering it"


def test_opening_an_answered_requirement_again_keeps_its_last_answer(org):
    req = _add(org.mgmt)
    _answer(org.intel_lead, req["id"])

    reopened = org.mgmt.ok("patch", f"/v1/requirements/{req['id']}", json={"status": "open"})

    assert reopened["status"] == "open" and reopened["answer"]["text"] == "Yes, to 203.0.113.7."


def test_answered_is_not_set_by_hand(org):
    req = _add(org.mgmt)

    r = org.mgmt.patch(f"/v1/requirements/{req['id']}", json={"status": "answered"})

    assert r.status_code == 422 and r.json()["detail"] == "Close the requirement, or open it again"


# ---- what the teams read ------------------------------------------------------------------------------


def test_a_team_reads_what_is_asked_and_where_it_stands_but_not_the_answer(org):
    req = _add(org.mgmt, why="Whether to notify the regulator")
    _answer(org.intel_lead, req["id"])

    listed = org.lead.ok("get", "/v1/requirements")

    assert listed == [{"id": req["id"], "text": req["text"], "status": "answered"}]
    detail = org.lead.get(f"/v1/requirements/{req['id']}")
    assert detail.status_code == 403
    assert detail.json()["detail"] == "Only Management and the Intel cell read a requirement's answers"


def test_another_organization_sees_none_of_them(demo, client_for, app, db):
    other = SmallOrg(app, db)
    req = _add(other.mgmt)
    demo_mgmt, demo_intel = client_for("mara"), client_for("ian")

    assert demo_mgmt.get(f"/v1/requirements/{req['id']}").status_code == 404
    assert req["id"] not in [r["id"] for r in demo_mgmt.ok("get", "/v1/requirements")]
    assert demo_mgmt.patch(f"/v1/requirements/{req['id']}", json={"status": "closed"}).status_code == 404
    assert _answer(demo_intel, req["id"]).status_code == 404
    reorder = demo_mgmt.put("/v1/requirements/order", json={"ids": [req["id"]]})
    assert reorder.status_code == 422  # the demo's own list, which this id is not on
    body = {"text": "Large uploads?", "all_teams": True, "requirement_id": req["id"]}
    assert demo_intel.post("/v1/intel/questions", json=body).json()["detail"] == "That requirement was not found"
    assert other.mgmt.ok("get", f"/v1/requirements/{req['id']}")["status"] == "open"


# ---- questions filed under a requirement ----------------------------------------------------------------


def test_questions_are_filed_under_a_requirement_and_it_lists_them(org):
    req = _add(org.mgmt)
    second = org.workspace("Second team")
    batch = org.intel_lead.ok(
        "post", "/v1/intel/questions", json={"text": "Large uploads?", "all_teams": True, "requirement_id": req["id"]}
    )
    mine = org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/questions",
        json={"anchor_kind": "workspace", "anchor_id": org.ws_id, "text": "Proxy logs?", "requirement_id": req["id"]},
    )
    org.lead.ok("post", f"/v1/questions/{mine['id']}/answer", json={"answer": "Nothing over 1 GB."})

    detail = org.intel_lead.ok("get", f"/v1/requirements/{req['id']}")
    listed = org.mgmt.ok("get", "/v1/requirements")[0]

    assert {q["requirement_id"] for q in batch} == {req["id"]} and mine["requirement_id"] == req["id"]
    assert {q["workspace"]["id"] for q in detail["filed"]} == {org.ws_id, second}
    assert listed["questions"] == {"open": 2, "total": 3}


def test_a_question_is_not_filed_under_a_closed_or_unknown_requirement(org):
    req = _add(org.mgmt)
    org.mgmt.ok("patch", f"/v1/requirements/{req['id']}", json={"status": "closed"})

    def ask(req_id: str) -> Any:
        body = {"text": "Large uploads?", "all_teams": True, "requirement_id": req_id}
        return org.intel_lead.post("/v1/intel/questions", json=body)

    assert ask(req["id"]).json()["detail"] == "That requirement is closed"
    assert ask("req_nowhere").json()["detail"] == "That requirement was not found"


# ---- audit and live updates -----------------------------------------------------------------------------


def test_each_change_is_audited(org, db):
    req = _add(org.mgmt)
    _answer(org.intel_lead, req["id"])
    org.mgmt.ok("patch", f"/v1/requirements/{req['id']}", json={"text": "Is data still leaving?", "status": "closed"})

    actions = db.scalars(select(AuditLog.action).where(AuditLog.target_id == req["id"])).all()

    assert sorted(actions) == [
        "requirement.answered",
        "requirement.closed",
        "requirement.created",
        "requirement.edited",
    ]


def test_a_filed_question_changing_reaches_management_and_the_intel_cell(org, monkeypatch):
    req = _add(org.mgmt)
    body = {"anchor_kind": "workspace", "anchor_id": org.ws_id, "text": "Proxy logs?", "requirement_id": req["id"]}
    q = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/questions", json=body)
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr("bluemeld.linkchart.questions.publish", lambda _db, topic, kind: sent.append((topic, kind)))

    org.lead.ok("post", f"/v1/questions/{q['id']}/answer", json={"answer": "Nothing over 1 GB."})

    assert {("mgmt", "requirements"), ("intel", "requirements")} <= set(sent)


def test_a_change_reaches_management_the_intel_cell_and_every_team(org, monkeypatch):
    sent: list[str] = []
    monkeypatch.setattr("bluemeld.requirements.service.publish", lambda _db, topic, _type: sent.append(topic))

    _add(org.mgmt)

    assert {"mgmt", "intel", f"ws:{org.ws_id}"} <= set(sent)


# ---- at the same instant (SPEC 4.22) ------------------------------------------------------------------------


def test_two_adds_at_once_never_overfill_the_list(app, org, monkeypatch):
    for n in range(19):
        _add(org.mgmt, f"Requirement {n}?")
    sends = [partial(tab(app, org.mgmt).post, "/v1/requirements", json={"text": f"Last one {n}?"}) for n in (1, 2)]

    with held_together(monkeypatch, [(service, "create")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [
        (HTTPStatus.CREATED, None),
        (HTTPStatus.CONFLICT, "Keep to 20 requirements: close one first"),
    ]
    assert len(org.mgmt.ok("get", "/v1/requirements")) == 20


def test_an_answer_and_a_close_at_once_leave_it_closed(app, org, monkeypatch):
    req = _add(org.mgmt)
    sends = [
        partial(
            tab(app, org.intel_lead).post,
            f"/v1/requirements/{req['id']}/answer",
            json={"text": "Yes.", "confidence": "low"},
        ),
        partial(tab(app, org.mgmt).patch, f"/v1/requirements/{req['id']}", json={"status": "closed"}),
    ]

    with held_together(monkeypatch, [(service, "answer"), (service, "set_status")], len(sends)):
        responses = at_once(sends)

    done = org.mgmt.ok("get", f"/v1/requirements/{req['id']}")
    assert (done["status"], bool(done["closed_at"])) == ("closed", True)
    assert outcomes(responses)[1] == (HTTPStatus.OK, None)
    assert outcomes(responses)[0] in {
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, "Open the requirement again before answering it"),
    }


def _reorder_meets(app: Any, org: SmallOrg, monkeypatch: pytest.MonkeyPatch, change: Any, name: str) -> list[Any]:
    """Three requirements, then a reorder that moves each of them and `change` (to the second) at the same instant;
    their responses."""
    a, b, c = (_add(org.mgmt, f"Question {n}?")["id"] for n in (1, 2, 3))
    sends = [partial(tab(app, org.mgmt).put, "/v1/requirements/order", json={"ids": [b, c, a]}), change(b)]
    with held_together(monkeypatch, [(service, "reorder"), (service, name)], len(sends)):
        return [*at_once(sends), (a, b, c)]


def test_a_reorder_and_an_answer_at_once_both_go_through(app, org, monkeypatch):
    """Regression: a reorder took the organization's row, then the requirements; an answer holds its requirement and
    reads the organization's row as it commits (core/principal.py), so on PostgreSQL one of the two was refused."""

    def answer(req_id: str) -> Any:
        return partial(
            tab(app, org.intel_lead).post,
            f"/v1/requirements/{req_id}/answer",
            json={"text": "Yes.", "confidence": "low"},
        )

    reordered, answered, (a, b, c) = _reorder_meets(app, org, monkeypatch, answer, "answer")

    assert outcomes([reordered, answered]) == [(HTTPStatus.OK, None), (HTTPStatus.OK, None)]
    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [b, c, a]
    assert org.mgmt.ok("get", f"/v1/requirements/{b}")["status"] == "answered"


def test_a_reorder_and_a_close_at_once_never_deadlock(app, org, monkeypatch):
    """Regression: the same with a close. The reorder is refused only when the close came first: it then names a
    requirement that is closed."""

    def close(req_id: str) -> Any:
        return partial(tab(app, org.mgmt).patch, f"/v1/requirements/{req_id}", json={"status": "closed"})

    reordered, closed, (_, b, _) = _reorder_meets(app, org, monkeypatch, close, "set_status")

    assert outcomes([closed]) == [(HTTPStatus.OK, None)]
    assert outcomes([reordered])[0] in {
        (HTTPStatus.OK, None),
        (HTTPStatus.UNPROCESSABLE_ENTITY, "List every requirement that is not closed, once each"),
    }
    assert org.mgmt.ok("get", f"/v1/requirements/{b}")["status"] == "closed"
