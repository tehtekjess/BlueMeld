"""The tenancy walk: one id of each kind from Blue team 1, and a request for every route that
uses them, so a test can check another team, organization or role reaches none of it; and a
second organization to check from.

Used by test_tenancy.py, the executor checks in test_actions.py, and test_custom_types.py."""

from __future__ import annotations

import io
import re
from collections.abc import Callable, Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.actions.models import ActionRequest, AssistanceRequest
from bluemeld.boards.models import Event, Evidence, InvestigationLink, Remediation
from bluemeld.bulletins.models import Bulletin
from bluemeld.cop.models import CopRelease, CopSystem
from bluemeld.core.models import Membership, Organization, User, Workspace
from bluemeld.core.security import hash_password
from bluemeld.environment.models import EnvService, System
from bluemeld.linkchart.models import Campaign, Question
from bluemeld.observables.models import Observable, ObservableRelation
from bluemeld.reports.models import Review, ReviewGap, Version
from bluemeld.requirements.models import LIVE_STATUSES, Requirement
from bluemeld.seed.defaults import seed_org_defaults
from bluemeld.ttp.models import ActorBriefVersion, ThreatActor, TTPReport

from conftest import UserClient, inv_by_prefix

# Strings that exist only in Blue team 1's data (the advisory released to every workspace
# legitimately carries the C2 addresses, and INVOICE SPIDER is a curated actor every team sees,
# so those are not markers).
BLUE1_MARKERS = [
    "Finance workstation beaconing",
    "Suspicious scheduled task",
    "Password spraying against the VPN",
    "Kerberoasting from WKS-FIN-03",
    "j.moreno",
    "d.ortiz",
    "svc-backup",
    "upd.exe",
    "Invoice_4471",
    "192.0.2.200",
    "billing@invoices-portal.example",
    "VPN sprayer",
    "BLUE1-T",
    "Blue one hypothesis",
    "Blue one plan question",
    "Blue one reason",
    "Blue one technical question",
    "Blue one cited card",
]

SKIP = {
    ("POST", "/v1/auth/login"),
    ("POST", "/v1/auth/logout"),
    ("GET", "/v1/auth/oidc/start"),
    ("GET", "/v1/auth/oidc/callback"),
    ("GET", "/v1/stream"),  # SSE; topic authorization is tested directly below
    ("POST", "/v1/oauth/token"),
}
# Organization-wide and not workspace data: the template catalog and the curated actor list.
ORG_WIDE = {
    "/v1/ttp-templates",
    "/v1/ttp-templates/resolve",
    "/v1/threat-actors",
    "/v1/observable-taxonomy",
    "/v1/observable-types",
}


def _plan_ids(client_for: Callable[[str], UserClient], ws_id: str) -> dict[str, str]:
    """A fact Lee adds to Blue team 1's plan; a hypothesis and a question under it that Mara does, so they are on the
    plan and not waiting; a tactic she marks as not expected; and, of Lee's, an investigation linked to the question and
    a technical question under it that it works, with a query whose result cites a card there."""
    url = f"/v1/workspaces/{ws_id}/plan"
    fact = client_for("lee").ok("post", f"{url}/known", json={"kind": "fact", "text": "Blue one fact"})
    hypothesis = client_for("mara").ok(
        "post", f"{url}/hypotheses", json={"tactic": "initial-access", "text": "Blue one hypothesis"}
    )
    question = client_for("mara").ok(
        "post", f"{url}/questions", json={"text": "Blue one plan question?", "hypothesis_id": hypothesis["id"]}
    )
    board = client_for("lee").ok("get", f"/v1/workspaces/{ws_id}/investigations")[0]["id"]
    client_for("lee").ok("put", f"{url}/questions/{question['id']}/investigations", json={"add": [board]})
    tactic = "reconnaissance"
    client_for("mara").ok("put", f"{url}/tactics/{tactic}/not-expected", json={"reason": "Blue one reason"})
    row = client_for("lee").ok(
        "post",
        f"{url}/questions/{question['id']}/rows",
        json={"text": "Blue one technical question?", "sources": [{"name": "EDR", "steps": [{"what": "x"}]}]},
    )
    step = row["sources"][0]["steps"][0]
    client_for("lee").ok("put", f"{url}/rows/{row['id']}/investigation", json={"investigation_id": board})
    card = client_for("lee").ok("post", f"/v1/investigations/{board}/cards", json={"body": "Blue one cited card"})
    client_for("lee").ok("put", f"{url}/steps/{step['id']}/cards", json={"add": [card["id"]]})
    ids = {"known_id": fact["id"], "hyp_id": hypothesis["id"], "pq_id": question["id"], "tactic": tactic}
    return {**ids, "row_id": row["id"], "step_id": step["id"]}


def blue1_ids(demo, db, client_for) -> dict[str, Any]:
    """Collect one id of each kind from Blue team 1, creating the few that the seed lacks."""
    ws1 = demo["ws"]["blue-1"]
    b1 = inv_by_prefix(demo, "Finance workstation")
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    lee = client_for("lee")
    up = lee.post(
        f"/v1/workspaces/{ws1.id}/environment/uploads",
        files={"file": ("assets.csv", io.BytesIO(b"hostname,ip\nSECRET-HOST-1,10.4.3.99\n"), "text/csv")},
    )
    assert up.status_code == 201, up.text
    lee.ok("post", f"/v1/investigations/{b2.id}/links", json={"to_id": b1.id, "relation": "related"})
    ttp2 = db.scalar(select(TTPReport).where(TTPReport.investigation_id == b2.id))
    lee.ok("post", f"/v1/ttp-reports/{ttp2.id}/check")
    c2 = lee.ok("post", f"/v1/investigations/{b2.id}/observables", json={"type": "ip", "value": "203.0.113.80"})
    hr = db.scalar(select(Observable.id).where(Observable.workspace_id == ws1.id, Observable.value == "WKS-HR-02"))
    lee.ok("post", f"/v1/observables/{hr}/relations", json={"to_id": c2["id"], "verb": "related_to"})
    ivy = client_for("ivy")
    ttp1 = db.scalar(select(TTPReport).where(TTPReport.investigation_id == b1.id, TTPReport.attack_id == "T1048"))
    comment = ivy.ok("post", f"/v1/intel/ttp-reports/{ttp1.id}/comments", json={"body": "Blue one comment"})
    lee.ok("post", f"/v1/investigations/{b2.id}/remediations", json={"text": "Blue one remediation"})
    lee.ok(
        "post",
        f"/v1/workspaces/{ws1.id}/questions",
        json={"anchor_kind": "investigation", "anchor_id": b2.id, "text": "Blue one question?", "for_kind": "team"},
    )
    mara = client_for("mara")
    if not mara.ok("get", "/v1/requirements"):  # an older release seeded the demo before there were any
        mara.ok("post", "/v1/requirements", json={"text": "Blue one requirement"})
    db.expire_all()
    return {
        "ws_id": ws1.id,
        "inv_id": b2.id,
        "inv_accepted": b1.id,
        "other_id": b1.id,
        "card_id": comment["id"],
        "event_id": db.scalar(select(Event.id).where(Event.investigation_id == b2.id)),
        "ev_id": db.scalar(select(Evidence.id).where(Evidence.investigation_id == b2.id)),
        "obs_id": hr,
        "observable_id": c2["id"],
        "rel_id": db.scalar(select(ObservableRelation.id).where(ObservableRelation.workspace_id == ws1.id)),
        "system_id": db.scalar(select(System.id).where(System.workspace_id == ws1.id, System.label == "WKS-HR-02")),
        "ar_id": db.scalar(select(ActionRequest.id).where(ActionRequest.investigation_id == b2.id)),
        "ttp_id": ttp2.id,
        "ver_id": db.scalar(select(Version.id).where(Version.investigation_id == b1.id)),
        "actor_id": db.scalar(
            select(ThreatActor.id).where(
                ThreatActor.curation == "proposed", ThreatActor.proposed_workspace_id == ws1.id
            )
        ),
        "bv_id": db.scalar(select(ActorBriefVersion.id)),
        "upload_id": up.json()["id"],
        "asr_id": db.scalar(select(AssistanceRequest.id).where(AssistanceRequest.investigation_id == b2.id)),
        "rem_id": db.scalar(select(Remediation.id).where(Remediation.investigation_id == b2.id)),
        "link_id": db.scalar(select(InvestigationLink.id).where(InvestigationLink.from_id == b2.id)),
        "gap_id": db.scalar(select(ReviewGap.id).where(ReviewGap.ttp_report_id == ttp2.id)),
        # the demo's campaign of #1 and #2 (their boards can't be named again)
        "campaign_id": db.scalar(
            select(Campaign.id).where(Campaign.workspace_id == ws1.id, Campaign.name.startswith("Invoice lure"))
        ),
        "question_id": db.scalar(select(Question.id).where(Question.workspace_id == ws1.id)),
        "review_id": db.scalar(select(Review.id).where(Review.ttp_report_id == ttp1.id)),
        "obj_id": db.scalar(select(EnvService.id).where(EnvService.workspace_id == ws1.id)),
        "kind": "services",
        "user_id": demo["users"]["alice"].id,
        "attack_id": "T1059",
        # org-level objects: Blue 2's lead must still be refused on the Intel and admin routes
        "bul_id": db.scalar(select(Bulletin.id).where(Bulletin.org_id == demo["org"].id)),
        "release_id": db.scalar(select(CopRelease.id).where(CopRelease.org_id == demo["org"].id)),
        "cop_id": db.scalar(select(CopSystem.id).where(CopSystem.org_id == demo["org"].id)),
        "req_id": db.scalar(
            select(Requirement.id)
            .where(Requirement.org_id == demo["org"].id, Requirement.status.in_(LIVE_STATUSES))
            .order_by(Requirement.position)
        ),
        **_plan_ids(client_for, ws1.id),
        "key": "x_none",
        "org_id": demo["org"].id,
        "client_id": "cli_none",
        "hook_id": "whk_none",
    }


def fill_path(path: str, ids: Mapping[str, object]) -> str | None:
    """The path with its `{param}`s filled from `ids`; None when one has no id."""

    def rep(m: re.Match[str]) -> str:
        v = ids.get(m.group(1))
        return str(v) if v is not None else "__missing__"

    out = re.sub(r"\{(\w+)\}", rep, path)
    return None if "__missing__" in out else out


BODIES: dict[tuple[str, str], dict[str, object]] = {
    ("POST", "/v1/investigations/{inv_id}/cards"): {"body": "cross-workspace write"},
    ("PUT", "/v1/workspaces/{ws_id}/plan/theory"): {"text": "cross-workspace write"},
    ("POST", "/v1/workspaces/{ws_id}/plan/known"): {"kind": "fact", "text": "cross-workspace write"},
    ("PATCH", "/v1/workspaces/{ws_id}/plan/known/{known_id}"): {"text": "cross-workspace write"},
    ("POST", "/v1/workspaces/{ws_id}/plan/hypotheses"): {"tactic": "impact", "text": "cross-workspace write"},
    ("PATCH", "/v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}"): {"text": "cross-workspace write"},
    ("PUT", "/v1/workspaces/{ws_id}/plan/requirements/{req_id}/hypotheses"): {"hypothesis_ids": []},
    ("PUT", "/v1/workspaces/{ws_id}/plan/tactics/{tactic}/not-expected"): {"reason": "cross-workspace write"},
    ("POST", "/v1/workspaces/{ws_id}/plan/questions"): {"text": "cross-workspace write", "hypothesis_id": "phy_x"},
    ("PATCH", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}"): {"text": "cross-workspace write"},
    ("POST", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/move"): {"direction": "down"},
    ("PUT", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/level"): {"level": "low"},
    ("PUT", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/owner"): {"user_id": None},
    ("POST", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/answer"): {"text": "cross-workspace write"},
    ("POST", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/reopen"): {"why": "cross-workspace write"},
    ("POST", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/rows"): {"text": "cross-workspace write"},
    ("PUT", "/v1/workspaces/{ws_id}/plan/rows/{row_id}"): {"text": "cross-workspace write", "version": 1},
    ("PUT", "/v1/workspaces/{ws_id}/plan/rows/{row_id}/answer"): {"text": "cross-workspace write"},
    ("PATCH", "/v1/workspaces/{ws_id}/plan/steps/{step_id}"): {"note": "cross-workspace write"},
    ("PUT", "/v1/workspaces/{ws_id}/plan/rows/{row_id}/investigation"): {"investigation_id": None},
    ("PUT", "/v1/workspaces/{ws_id}/plan/steps/{step_id}/cards"): {"add": ["crd_x"]},
    ("PUT", "/v1/workspaces/{ws_id}/plan/questions/{pq_id}/investigations"): {"add": ["inv_x"]},
    ("PUT", "/v1/investigations/{inv_id}/plan"): {"add": ["pqn_x"]},
    ("POST", "/v1/workspaces/{ws_id}/plan/coach/ask"): {"question": "cross-workspace question"},
    ("POST", "/v1/investigations/{inv_id}/observables"): {"type": "ip", "value": "10.9.9.9"},
    ("PATCH", "/v1/investigations/{inv_id}/observables/{obs_id}"): {"note": "overwritten"},
    ("PATCH", "/v1/observables/{obs_id}"): {"common": True},
    ("POST", "/v1/observables/{obs_id}/ioc"): {"action": "flag"},
    ("POST", "/v1/observables/{obs_id}/relations"): {"to_id": "obs_x", "verb": "related_to"},
    ("PATCH", "/v1/systems/{system_id}"): {"role": "overwritten"},
    ("POST", "/v1/systems/{system_id}/identifiers"): {"type": "ip", "value": "10.9.9.9"},
    ("POST", "/v1/systems/{system_id}/merge"): {"system_ids": []},
    ("POST", "/v1/systems/{system_id}/split"): {"observable_ids": []},
    ("POST", "/v1/workspaces/{ws_id}/systems"): {"label": "X-1"},
    ("POST", "/v1/investigations/{inv_id}/events"): {"kind": "other", "description_analyst": "x"},
    ("POST", "/v1/investigations/{inv_id}/events/suggest"): {"text": "2026-01-01T00:00:00Z host=X-1 x"},
    ("POST", "/v1/investigations/{inv_id}/findings/preview"): {"text": "2026-01-01T00:00:00Z host=X-1 x"},
    ("POST", "/v1/investigations/{inv_id}/findings"): {"source": "Splunk", "text": "x"},
    ("POST", "/v1/investigations/{inv_id}/checks"): {"what": "x", "platform": "Splunk", "outcome": "nothing_found"},
    ("POST", "/v1/investigations/{inv_id}/hypotheses"): {"text": "x"},
    ("POST", "/v1/investigations/{inv_id}/links"): {"to_number": 1, "relation": "related"},
    ("POST", "/v1/investigations/{inv_id}/remediations"): {"text": "x"},
    ("POST", "/v1/investigations/{inv_id}/action-requests"): {"action_key": "block_ip_firewall", "target": "10.9.9.9"},
    ("POST", "/v1/investigations/{inv_id}/assistance-requests"): {"question": "x"},
    ("POST", "/v1/investigations/{inv_id}/ttp-reports"): {"attack_id": "T1059"},
    ("PATCH", "/v1/investigations/{inv_id}"): {"title": "overwritten"},
    ("PUT", "/v1/investigations/{inv_id}/legal-hold"): {"legal_hold": True},
    ("PATCH", "/v1/cards/{card_id}"): {"pinned": True},
    ("POST", "/v1/cards/{card_id}/suggestion"): {"action": "decline", "note": "x"},
    ("PATCH", "/v1/events/{event_id}"): {"description_analyst": "overwritten"},
    ("PATCH", "/v1/evidence/{ev_id}"): {"caption": "overwritten"},
    ("POST", "/v1/evidence/{ev_id}/tombstone"): {"reason": "x"},
    ("PATCH", "/v1/ttp-reports/{ttp_id}"): {"behavior": "overwritten"},
    ("PUT", "/v1/ttp-reports/{ttp_id}/systems"): {"systems": []},
    ("POST", "/v1/ttp-reports/{ttp_id}/observables"): {"type": "ip", "value": "10.9.9.9"},
    ("POST", "/v1/ttp-reports/{ttp_id}/evidence"): {"id": "ev_x"},
    ("POST", "/v1/ttp-reports/{ttp_id}/events"): {"id": "evt_x"},
    ("POST", "/v1/ttp-reports/{ttp_id}/gaps/{gap_id}/waive"): {"reason": "x"},
    ("POST", "/v1/ttp-reports/{ttp_id}/withdraw"): {"reason": "x"},
    ("PATCH", "/v1/action-requests/{ar_id}"): {"target": "x"},
    ("POST", "/v1/action-requests/{ar_id}/endorse"): {},
    ("POST", "/v1/action-requests/{ar_id}/approve"): {},
    ("POST", "/v1/action-requests/{ar_id}/deny"): {},
    ("POST", "/v1/action-requests/{ar_id}/return"): {"note": "x"},
    ("POST", "/v1/action-requests/{ar_id}/decline"): {},
    ("POST", "/v1/gold/tasks/{ar_id}/executed"): {"outcome": "x"},
    ("POST", "/v1/gold/assistance/{asr_id}/reply"): {"body": "x"},
    ("PUT", "/v1/workspaces/{ws_id}/map/positions"): {"positions": []},
    ("PUT", "/v1/workspaces/{ws_id}/chart/positions"): {"positions": []},
    ("POST", "/v1/workspaces/{ws_id}/chart/positions/reset"): {},
    ("POST", "/v1/workspaces/{ws_id}/chart/suggestions/accept"): {
        "investigation_id": "inv_x",
        "observable_id": "obs_x",
    },
    ("POST", "/v1/workspaces/{ws_id}/chart/suggestions/dismiss"): {
        "investigation_id": "inv_x",
        "observable_id": "obs_x",
    },
    ("POST", "/v1/workspaces/{ws_id}/campaigns"): {"name": "x", "board_ids": []},
    ("PATCH", "/v1/campaigns/{campaign_id}"): {"name": "overwritten"},
    ("POST", "/v1/campaigns/{campaign_id}/draft"): {},
    ("POST", "/v1/workspaces/{ws_id}/questions"): {"anchor_kind": "investigation", "anchor_id": "inv_x", "text": "x"},
    ("POST", "/v1/questions/{question_id}/answer"): {"status": "answered", "answer": "x"},
    ("POST", "/v1/questions/{question_id}/reopen"): {},
    ("POST", "/v1/workspaces/{ws_id}/environment/{kind}"): {"name": "X-1"},
    ("PATCH", "/v1/workspaces/{ws_id}/environment/{kind}/{obj_id}"): {"notes": "x"},
    ("POST", "/v1/workspaces/{ws_id}/investigations"): {"title": "x"},
    ("POST", "/v1/workspaces/{ws_id}/investigations/deconflict"): {"title": "Finance workstation beaconing"},
    ("POST", "/v1/workspaces/{ws_id}/intake"): {"payload": {"title": "x"}},
    ("POST", "/v1/investigations/{inv_id}/members"): {"user_id": "usr_x"},
    ("POST", "/v1/investigations/{inv_id}/merge"): {"into_id": "inv_x"},
    ("POST", "/v1/investigations/{inv_id}/coach"): {},
    ("POST", "/v1/investigations/{inv_id}/coach/rewrite"): {"target": "summary"},
    ("POST", "/v1/investigations/{inv_id}/presence"): {},
    ("POST", "/v1/investigations/{inv_id}/close"): {},
    ("POST", "/v1/cards/{card_id}/promote-evidence"): {},
    ("POST", "/v1/environment/uploads/{upload_id}/proposal/accept"): {},
    ("POST", "/v1/intel/ttp-reports/{ttp_id}/return"): {"feedback": "x"},
    ("POST", "/v1/intel/ttp-reports/{ttp_id}/hold"): {"held": True},
    ("POST", "/v1/intel/ttp-reports/{ttp_id}/comments"): {"body": "x"},
    ("PATCH", "/v1/intel/ttp-reports/{ttp_id}"): {"intel_assessment": "x"},
    ("PUT", "/v1/intel/ttp-reports/{ttp_id}/version-draft"): {"tlp": "GREEN"},
    ("POST", "/v1/intel/investigations/{inv_id}/cards"): {"body": "x"},
    ("POST", "/v1/intel/investigations/{inv_id}/merge"): {"into_id": "inv_x"},
    ("POST", "/v1/intel/versions/{ver_id}/recall"): {"reason": "x"},
    ("PATCH", "/v1/threat-actors/{actor_id}"): {"name": "x"},
    ("POST", "/v1/threat-actors/{actor_id}/merge"): {"into_id": "ta_x"},
    ("PUT", "/v1/intel/threat-actors/{actor_id}/brief"): {"brief_text": "x"},
    ("POST", "/v1/intel/threat-actors/{actor_id}/brief/publish"): {"change_note": "x"},
    ("POST", "/v1/management/versions/{ver_id}/return"): {"feedback": "x"},
    ("POST", "/v1/management/versions/{ver_id}/request-update"): {"feedback": "x"},
    ("POST", "/v1/management/investigations/{inv_id}/comments"): {"body": "x"},
    ("POST", "/v1/reviews/{review_id}/decision"): {"decision": "return", "feedback": "x"},
    ("POST", "/v1/bulletins/{bul_id}/start-investigation"): {"workspace_id": "__ws__"},
    ("PATCH", "/v1/remediations/{rem_id}"): {"text": "overwritten"},
}

MULTIPART = {
    ("POST", "/v1/investigations/{inv_id}/evidence"),
    ("POST", "/v1/workspaces/{ws_id}/environment/systems/import"),
    ("POST", "/v1/workspaces/{ws_id}/environment/uploads"),
    ("POST", "/v1/workspaces/{ws_id}/environment/import-organization-map"),
    ("POST", "/v1/workspaces/{ws_id}/observables/import"),
}


def leaks(text: str, ids: Mapping[str, Any]) -> list[str]:
    """The Blue team 1 markers and ids that appear in a response body."""
    found = [m for m in BLUE1_MARKERS if m in text]
    for k in (
        "inv_id",
        "inv_accepted",
        "card_id",
        "event_id",
        "ev_id",
        "ar_id",
        "ver_id",
        "obs_id",
        "system_id",
        "ttp_id",
        "actor_id",
        "hyp_id",
        "pq_id",
        "row_id",
        "step_id",
    ):
        if ids.get(k) and ids[k] in text:
            found.append(f"{k}={ids[k]}")
    return found


def operations(spec: Mapping[str, Any]) -> list[tuple[str, str]]:
    """Every (method, path) in the API description, but the ones the walk skips."""
    return [
        (method.upper(), path)
        for path, ops in spec["paths"].items()
        for method in ops
        if (method.upper(), path) not in SKIP
    ]


def request_options(m: str, path: str, ids: Mapping[str, Any]) -> dict[str, Any]:
    """The query parameters and body the walk sends to one route."""
    params: dict[str, Any] = {}
    if path == "/v1/replay":
        params = {"scope": "workspace", "workspace_id": ids["ws_id"]}
    if path in {"/v1/techniques", "/v1/techniques/{attack_id}"}:
        params = {"workspace_id": ids["ws_id"]}
    body = BODIES.get((m, path))
    if body and body.get("workspace_id") == "__ws__":
        body = {**body, "workspace_id": ids["ws_id"]}
    kwargs: dict[str, Any] = {"params": params}
    if (m, path) in MULTIPART:
        kwargs["files"] = {"file": ("x.csv", io.BytesIO(b"hostname,ip\nX-1,10.9.9.9\n"), "text/csv")}
    elif m in {"POST", "PUT", "PATCH"}:
        kwargs["json"] = body if body is not None else {}
    return kwargs


def second_org(db: Session) -> Organization:
    """Another organization with one team (code BLUE1, as the demo's) and four people:
    root@, inv@, intel@ and mgmt@other.test, all with the password pw-other."""
    org = Organization(name="Other Org", slug="other", coach_mode="operational", model_policy="off")
    db.add(org)
    db.flush()
    seed_org_defaults(db, org)
    ws = Workspace(org_id=org.id, name="Other WS", slug="other-ws", code="BLUE1")  # codes are unique per organization
    db.add(ws)
    admin = User(
        org_id=org.id,
        display_name="Other Admin",
        email="root@other.test",
        password_hash=hash_password("pw-other"),
        tlp_clearance="RED",
    )
    inv = User(
        org_id=org.id,
        display_name="Other Investigator",
        email="inv@other.test",
        password_hash=hash_password("pw-other"),
    )
    intel = User(
        org_id=org.id, display_name="Other Intel", email="intel@other.test", password_hash=hash_password("pw-other")
    )
    mgmt = User(
        org_id=org.id,
        display_name="Other Mgmt",
        email="mgmt@other.test",
        password_hash=hash_password("pw-other"),
        tlp_clearance="RED",
    )
    db.add_all([admin, inv, intel, mgmt])
    db.flush()
    db.add_all(
        [
            Membership(user_id=admin.id, org_id=org.id, role="admin"),
            Membership(user_id=inv.id, org_id=org.id, workspace_id=ws.id, role="lead"),
            Membership(user_id=intel.id, org_id=org.id, role="intel_lead"),
            Membership(user_id=mgmt.id, org_id=org.id, role="management"),
            Membership(user_id=mgmt.id, org_id=org.id, role="gold"),
        ]
    )
    db.commit()
    return org
