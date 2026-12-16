"""Action requests: every transition, urgency paging, containment events,
executor-group routing, and the board never blocked."""

from __future__ import annotations

from typing import Any

from bluemeld.core.models import User
from bluemeld.core.principal import load_user_principal
from bluemeld.core.security import hash_password
from bluemeld.integrations.topics import allowed_topics

from conftest import (
    UserClient,
    inv_by_prefix,
)
from helpers import URGENT_BLOCK_REQUEST, new_board, outbox
from tenancy_walk import blue1_ids, fill_path, leaks, operations, request_options


def _executor(app, db, org, email="nina@demo.test", groups=("netops",)) -> UserClient:
    """A person in an executor group who holds no role at all (not even Gold)."""
    db.add(
        User(
            org_id=org.id,
            display_name="Nina Netops",
            email=email,
            password_hash=hash_password("bluemeld"),
            executor_groups=list(groups),
        )
    )
    db.commit()
    return UserClient(app, email)


def _raise(c: UserClient, inv: str, **kw: object) -> Any:
    body: dict[str, object] = {**URGENT_BLOCK_REQUEST, **kw}
    return c.ok("post", f"/v1/investigations/{inv}/action-requests", json=body)


def _endorse_and_approve(ivy: UserClient, mara: UserClient, ar_id: str) -> None:
    ivy.ok("post", f"/v1/action-requests/{ar_id}/endorse", json={})
    mara.ok("post", f"/v1/action-requests/{ar_id}/approve", json={})


def _outbox_for(db, ar_id: str) -> list[Any]:
    """The outbox events that name this action request, oldest first."""
    return [o for o in outbox(db) if (o.payload.get("action_request") or {}).get("id") == ar_id]


def test_fast_lane_to_containment_event_and_blocked_address(demo, db, client_for):
    lee, ivy, mara, gus = client_for("lee"), client_for("ivy"), client_for("mara"), client_for("gus")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws)
    ar = _raise(lee, b["id"], evidence_ids=[b["evidence"]["id"]])
    assert ar["status"] == "raised" and ar["evidence"][0]["id"] == b["evidence"]["id"]
    # Management cannot approve before the Intel cell endorses
    assert mara.post(f"/v1/action-requests/{ar['id']}/approve", json={}).status_code == 409
    assert lee.post(f"/v1/action-requests/{ar['id']}/endorse", json={}).status_code == 403
    assert any(a["id"] == ar["id"] for a in ivy.ok("get", "/v1/intel/action-requests"))
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={"note": "clear evidence"})
    assert any(a["id"] == ar["id"] for a in mara.ok("get", "/v1/management/action-requests"))
    ap = mara.ok(
        "post",
        f"/v1/action-requests/{ar['id']}/approve",
        json={"approved_scope": "Perimeter only", "note": "narrow it"},
    )
    assert ap["status"] == "approved" and ap["approved_scope"] == "Perimeter only"
    # Gold reads the board while the task is open
    assert gus.get(f"/v1/investigations/{b['id']}").status_code == 200
    assert any(t["id"] == ar["id"] for t in gus.ok("get", "/v1/gold/tasks"))
    # the board keeps moving while the request is in flight
    lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "still hunting"})
    done = gus.ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "rule 12 added"})
    assert done["status"] == "executed" and done["containment_event_id"]
    _assert_blocked(lee, b["id"], ws, ar_id=ar["id"], done=done)
    # with the task done and no ticket, Gold no longer reads the board
    assert gus.get(f"/v1/investigations/{b['id']}").status_code == 404
    assert [o.event_type for o in _outbox_for(db, ar["id"])] == [
        "action_request.raised",
        "action_request.endorsed",
        "action_request.approved",
        "action_request.executed",
    ]
    assert all(o.urgent for o in _outbox_for(db, ar["id"]))


def _assert_blocked(lee: UserClient, inv_id: str, ws: str, *, ar_id: str, done: dict[str, Any]) -> None:
    """The executed request left a containment event on the address it blocked, which cuts no system off
    the network, and its history; the board stays open."""
    events = lee.ok("get", f"/v1/investigations/{inv_id}/events")
    cont = [e for e in events if e["kind"] == "containment"]
    assert len(cont) == 1 and cont[0]["action_request_id"] == ar_id and cont[0]["target"]["label"] == "198.51.100.99"
    assert done["target_system"]["label"] == "198.51.100.99"
    node = next(n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"] if n["label"] == "198.51.100.99")
    assert node["state"] == "touched" and cont[0]["contained_system_ids"] == []
    hist = lee.ok("get", f"/v1/investigations/{inv_id}/action-requests")[0]["history"]
    assert [h["action"] for h in hist][:3] == ["raised", "endorsed", "approved (narrowed)"] and hist[-1][
        "action"
    ] == "executed"
    assert lee.ok("get", f"/v1/investigations/{inv_id}")["investigation"]["raw_status"] == "open"


def test_return_resubmit_decline_deny(demo, client_for):
    lee, ivy, mara = client_for("lee"), client_for("ivy"), client_for("mara")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    ar = _raise(lee, b["id"], urgency="routine")
    assert ivy.post(f"/v1/action-requests/{ar['id']}/return", json={"note": ""}).status_code == 422
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/return", json={"note": "Show the beacon interval"})
    assert lee.ok("get", f"/v1/action-requests/{ar['id']}")["status"] == "returned"
    re = lee.ok(
        "patch",
        f"/v1/action-requests/{ar['id']}",
        json={"justification": "60s beacon in proxy log", "evidence_ids": [b["evidence"]["id"]]},
    )
    assert re["status"] == "raised"
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    assert (
        mara.ok("post", f"/v1/action-requests/{ar['id']}/deny", json={"note": "business-critical partner"})["status"]
        == "denied"
    )
    ar2 = _raise(lee, b["id"], target="198.51.100.98")
    assert (
        ivy.ok("post", f"/v1/action-requests/{ar2['id']}/decline", json={"note": "benign CDN"})["status"] == "declined"
    )
    assert client_for("gus").post(f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "x"}).status_code in {
        404,
        409,
    }


def test_executor_group_routing(demo, client_for):
    lee, ivy, mara, gus, nora = (client_for(x) for x in ("lee", "ivy", "mara", "gus", "nora"))
    b = new_board(lee, demo["ws"]["blue-1"].id)
    ar = _raise(lee, b["id"], action_key="isolate_subnet_router", target="10.4.3.0/24", urgency="routine")
    assert ar["executor_group"] == "netops"
    _endorse_and_approve(ivy, mara, ar["id"])
    assert any(t["id"] == ar["id"] for t in nora.ok("get", "/v1/gold/tasks"))
    assert not any(t["id"] == ar["id"] for t in gus.ok("get", "/v1/gold/tasks"))
    assert gus.post(f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "x"}).status_code in {403, 404}
    assert nora.post(f"/v1/gold/tasks/{ar['id']}/failed", json={"outcome": ""}).status_code == 422
    out = nora.ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "ACL applied on core-1"})
    assert out["status"] == "executed"


def test_raise_validation_and_team_only(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    url = f"/v1/investigations/{b['id']}/action-requests"
    assert lee.post(url, json={"action_key": "nope", "target": "x"}).status_code == 422
    assert lee.post(url, json={"action_key": "block_dns", "target": "  "}).status_code == 422
    assert (
        lee.post(url, json={"action_key": "block_dns", "target": "x.example", "urgency": "whenever"}).status_code == 422
    )
    assert ivy.post(url, json={"action_key": "block_dns", "target": "x.example"}).status_code == 403
    assert client_for("bob").post(url, json={"action_key": "block_dns", "target": "x.example"}).status_code == 404


def test_ask_gold_reply_resolve(demo, client_for):
    lee, gus = client_for("lee"), client_for("gus")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    asr = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/assistance-requests",
        json={"platform": "CrowdStrike", "question": "How do I pull the process tree?", "card_id": b["card"]["id"]},
    )
    assert any(a["id"] == asr["id"] for a in gus.ok("get", "/v1/gold/assistance"))
    card = gus.ok(
        "post",
        f"/v1/gold/assistance/{asr['id']}/reply",
        json={"body": "Use Investigate > Process explorer", "resolve": False},
    )
    assert card["kind"] == "gold" and card["author_role"] == "gold"
    cards = lee.ok("get", f"/v1/investigations/{b['id']}/cards")
    assert any(c["kind"] == "gold" for c in cards)
    lee.ok("post", f"/v1/gold/assistance/{asr['id']}/resolve")
    assert not any(a["id"] == asr["id"] for a in gus.ok("get", "/v1/gold/assistance"))


def test_executor_without_gold_role_records_outcomes_and_reads_the_task_board(app, demo, db, client_for):
    """Regression (defect 2): executors without the Gold role saw their tasks but got 404 on Mark
    executed / Mark failed and could not open the board."""
    lee, ivy, mara = (client_for(x) for x in ("lee", "ivy", "mara"))
    nina = _executor(app, db, demo["org"])
    assert nina.me["apps"] == ["gold"] and nina.me["org_roles"] == []
    b = new_board(lee, demo["ws"]["blue-1"].id)
    ar = _raise(lee, b["id"], action_key="isolate_subnet_router", target="10.4.3.0/24", urgency="routine")
    assert ar["executor_group"] == "netops"
    # nothing is visible before approval
    assert nina.get(f"/v1/action-requests/{ar['id']}").status_code == 404
    assert nina.get(f"/v1/investigations/{b['id']}").status_code == 404
    _endorse_and_approve(ivy, mara, ar["id"])
    assert [t["id"] for t in nina.ok("get", "/v1/gold/tasks")] == [ar["id"]]
    _assert_reads_the_task_board(db, nina, b["id"])
    _assert_no_gold_assistance(demo, nina, client_for("gus"))
    # a task routed to another group stays invisible, on its own board too
    other = new_board(lee, demo["ws"]["blue-1"].id, title="Second beacon", ip="198.51.100.77")
    gold_ar = _raise(lee, other["id"], target="198.51.100.77")
    _endorse_and_approve(ivy, mara, gold_ar["id"])
    assert gold_ar["executor_group"] != "netops"
    assert nina.post(f"/v1/gold/tasks/{gold_ar['id']}/executed", json={"outcome": "x"}).status_code == 404
    assert nina.get(f"/v1/investigations/{other['id']}").status_code == 404
    # recording the outcome
    assert nina.post(f"/v1/gold/tasks/{ar['id']}/failed", json={"outcome": ""}).status_code == 422
    done = nina.ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "ACL applied on core-1"})
    assert done["status"] == "executed" and done["executed_by_name"] == "Nina Netops" and done["containment_event_id"]
    assert nina.ok("get", f"/v1/action-requests/{ar['id']}")["status"] == "executed"
    # with the task done the board is closed to her again
    assert nina.get(f"/v1/investigations/{b['id']}").status_code == 404


def _assert_reads_the_task_board(db, nina: UserClient, inv_id: str) -> None:
    """The board behind the task is readable, read-only, and live."""
    assert nina.ok("get", f"/v1/investigations/{inv_id}")["investigation"]["id"] == inv_id
    assert nina.get(f"/v1/investigations/{inv_id}/cards").status_code == 200
    assert nina.get(f"/v1/investigations/{inv_id}/events").status_code == 200
    assert nina.post(f"/v1/investigations/{inv_id}/cards", json={"body": "hi"}).status_code == 403
    assert nina.get(f"/v1/investigations/{inv_id}/ttp-reports").status_code == 403
    p = load_user_principal(db, db.get(User, nina.me["user"]["id"]))
    assert allowed_topics(db, p, [f"inv:{inv_id}", "gold", "intel", "mgmt"]) == {f"inv:{inv_id}", "gold"}


def _assert_no_gold_assistance(demo, nina: UserClient, gus: UserClient) -> None:
    """Gold's assistance queue and the boards it opens stay with the Gold role."""
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")  # an open Ask-Gold question, no task
    asr = gus.ok("get", "/v1/gold/assistance")[0]
    assert nina.get("/v1/gold/assistance").status_code == 403
    assert nina.post(f"/v1/gold/assistance/{asr['id']}/reply", json={"body": "x"}).status_code == 403
    # the question's board is not hers to read, so the question is not found (SPEC 1.3, note 9)
    assert nina.post(f"/v1/gold/assistance/{asr['id']}/resolve").status_code == 404
    assert nina.get(f"/v1/investigations/{b2.id}").status_code == 404


def test_executor_without_gold_role_reaches_nothing_else(app, demo, db, client_for):
    """Tenancy walk (defect 2): with a live task of her own elsewhere, an executor without the Gold
    role still reaches no Blue team 1 data through any route."""
    ids = blue1_ids(demo, db, client_for)
    lee = client_for("lee")
    nina = _executor(app, db, demo["org"])
    mine = new_board(lee, demo["ws"]["blue-1"].id, title="Router ACL needed", ip="198.51.100.66")
    ar = _raise(lee, mine["id"], action_key="isolate_subnet_router", target="10.4.9.0/24", urgency="routine")
    _endorse_and_approve(client_for("ivy"), client_for("mara"), ar["id"])
    assert nina.get(f"/v1/investigations/{mine['id']}").status_code == 200
    problems: list[str] = []
    for m, path in operations(app.openapi()):
        problems += _walk_problems(nina, m, path, ids)
    assert not problems, "\n".join(problems)


def _walk_problems(nina: UserClient, m: str, path: str, ids: dict[str, Any]) -> list[str]:
    """What one route gives away to Nina: a success on a Blue team 1 path, or Blue team 1 ids."""
    url = fill_path(path, ids)
    if url is None:
        return []
    kwargs = request_options(m, path, ids)
    r = nina.request(m, url, **kwargs)
    problems = []
    blue1_param = ("{" in path and "{attack_id}" not in path) or kwargs["params"].get("workspace_id")
    if blue1_param and r.status_code < 400:
        problems.append(f"{m} {path} -> {r.status_code}")
    leaked = leaks(r.text, ids)
    if leaked:
        problems.append(f"{m} {path} leaked {leaked}")
    return problems


def test_management_denies_only_requests_the_intel_cell_endorsed(demo, client_for):
    """Regression (defect 72): Management could deny a request the Intel cell had not endorsed."""
    lee, ivy, mara = client_for("lee"), client_for("ivy"), client_for("mara")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    ar = _raise(lee, b["id"], urgency="routine")
    r = mara.post(f"/v1/action-requests/{ar['id']}/deny", json={"note": "not needed"})
    assert (
        r.status_code == 409 and r.json()["detail"] == "Only a request the Fusion cell has endorsed can be denied"
    )  # the demo's label
    assert lee.ok("get", f"/v1/action-requests/{ar['id']}")["status"] == "raised"
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    assert mara.ok("post", f"/v1/action-requests/{ar['id']}/deny", json={"note": "not needed"})["status"] == "denied"
    assert (
        mara.post(f"/v1/action-requests/{ar['id']}/deny", json={"note": "again"}).json()["detail"]
        == "This action request is denied, so that step is not open to it"
    )


def test_action_request_cards_use_the_intel_cell_label(demo, client_for):
    """Regression (defect 60): the endorse and decline cards said "Intel cell" whatever the label."""
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    ar = _raise(lee, b["id"], urgency="routine")
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    ar2 = _raise(lee, b["id"], target="198.51.100.98", urgency="routine")
    ivy.ok("post", f"/v1/action-requests/{ar2['id']}/decline", json={"note": "benign CDN"})
    bodies = [
        c["body"]
        for c in lee.ok("get", f"/v1/investigations/{b['id']}/cards")
        if (c.get("meta") or {}).get("type") == "action_request"
    ]
    assert any(x.endswith("endorsed by the Fusion cell, awaiting approval.") for x in bodies)
    assert any("declined by the Fusion cell." in x for x in bodies)
    assert not any("Intel cell" in x for x in bodies)
