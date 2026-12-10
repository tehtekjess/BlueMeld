"""What the tests of a team's plan share (test_plan_*.py): asking its routes about a small organization's team."""

from __future__ import annotations

from typing import Any, Final

from conftest import UserClient
from small_org import SmallOrg

TACTIC: Final = "initial-access"
TEXT: Final = "The actor got in through a phishing attachment"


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


def close_requirement(org: SmallOrg, req_id: str) -> None:
    """Management closes a requirement, which takes it off the list."""
    org.mgmt.ok("patch", f"/v1/requirements/{req_id}", json={"status": "closed"})
