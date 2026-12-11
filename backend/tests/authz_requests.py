"""The request the authorization walk sends to each matrix row: its body, its objects, and the
order the walk sends them in. `authz_walk.send` sends them; `authz_matrix.py` holds the answers."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Final

from picture_kit import image_bytes


@dataclass(frozen=True)
class Req:
    """What the walk sends to one route: path parameters beyond the defaults, query parameters,
    a JSON body (`{name}` strings are filled from the world's ids), or a file upload."""

    path: Mapping[str, str] = field(default_factory=dict)
    params: Mapping[str, Any] = field(default_factory=dict)
    json: Any = None
    file: tuple[str, bytes, str] | None = None


CSV_SYSTEMS: Final = ("systems.csv", b"hostname,ip\nAUTHZ-1,10.4.3.98\n", "text/csv")
_PLACEHOLDER = re.compile(r"^\{(\w+)\}$")


def fill(value: Any, ids: Mapping[str, Any]) -> Any:
    """`value` with every "{name}" string replaced by the world's id of that name."""
    if isinstance(value, str):
        m = _PLACEHOLDER.match(value)
        return ids[m.group(1)] if m else value
    if isinstance(value, list):
        return [fill(v, ids) for v in value]
    if isinstance(value, dict):
        return {k: fill(v, ids) for k, v in value.items()}
    return value


def _csv(name: str = "systems.csv", body: bytes = b"hostname,ip\nAUTHZ-1,10.4.3.98\n") -> tuple[str, bytes, str]:
    return (name, body, "text/csv")


# One entry per route that needs more than its defaults. Path parameters default to the ids of
# the same name (Blue team 1's, from `blue1_ids`); `path` names another id for one parameter.
REQUESTS: Final[Mapping[str, Req]] = {
    # sign-in and the shell
    "GET /v1/auth/oidc/callback": Req(params={"code": "x", "state": "x"}),
    "PATCH /v1/me": Req(json={"show_advanced_tools": True}),
    "POST /v1/me/picture": Req(file=("me.png", image_bytes(), "image/png")),
    "PUT /v1/me/coach": Req(json={"source": "bank"}),
    # boards
    "POST /v1/workspaces/{ws_id}/investigations/deconflict": Req(json={"title": "Scheduled task on WKS-HR-02"}),
    "POST /v1/workspaces/{ws_id}/investigations": Req(json={"title": "Authz board"}),
    "PATCH /v1/investigations/{inv_id}": Req(json={"summary": "A scheduled task persists upd.exe."}),
    "POST /v1/investigations/{inv_id}/close": Req(json={"reason": "Done"}),
    "PUT /v1/investigations/{inv_id}/legal-hold": Req(json={"legal_hold": False}),  # lifting none: no change
    "POST /v1/investigations/{inv_id}/cards": Req(json={"body": "Checked the task XML."}),
    "PATCH /v1/cards/{card_id}": Req(path={"card_id": "card_note"}, json={"body": "Next: pull the task XML."}),
    "PATCH /v1/cards/{card_id} #intel-card": Req(path={"card_id": "card_intel"}, json={"body": "Seen on #1 too."}),
    "POST /v1/cards/{card_id}/lock": Req(path={"card_id": "card_note"}),
    "DELETE /v1/cards/{card_id}/lock": Req(path={"card_id": "card_note"}),
    "GET /v1/cards/{card_id}/revisions": Req(path={"card_id": "card_note"}),
    # #1's first note, edited once, on a board a version shows Management
    "GET /v1/cards/{card_id}/revisions #live-view": Req(path={"card_id": "card_edited"}),
    "DELETE /v1/cards/{card_id}/revisions": Req(path={"card_id": "card_note"}),
    # the composer keeping the lock of the card it is still writing
    "POST /v1/cards/{card_id}/lock #writing": Req(path={"card_id": "card_note"}, json={"writing": True}),
    "DELETE /v1/cards/{card_id}": Req(path={"card_id": "card_note"}),
    "DELETE /v1/cards/{card_id} #lead-note": Req(path={"card_id": "card_lead"}),
    "POST /v1/cards/{card_id}/promote-evidence": Req(path={"card_id": "card_promote"}, json={"caption": "beacon"}),
    "POST /v1/investigations/{inv_id}/evidence": Req(file=("note.txt", b"proxy log line", "text/plain")),
    "PATCH /v1/evidence/{ev_id}": Req(json={"caption": "Task Scheduler event"}),
    "PATCH /v1/evidence/{ev_id} #type": Req(json={"evidence_type": "log"}),
    "PATCH /v1/evidence/{ev_id} #management-visible": Req(json={"management_visible": True}),
    "PATCH /v1/evidence/{ev_id} #no-change": Req(json={}),
    "DELETE /v1/cards/{card_id} #intel-card": Req(path={"card_id": "card_intel"}),
    "POST /v1/cards/{card_id}/lock #intel-card": Req(path={"card_id": "card_intel"}),
    "PATCH /v1/observables/{obs_id} #subtype": Req(json={"subtype": "hostname"}),
    "GET /v1/versions/{ver_id}/export #stix": Req(path={"ver_id": "ver_pending"}, params={"format": "stix"}),
    "POST /v1/evidence/{ev_id}/tombstone": Req(json={"reason": "Collected in error"}),
    "GET /v1/techniques": Req(params={"workspace_id": "{ws_id}"}),
    "GET /v1/techniques/{attack_id}": Req(params={"workspace_id": "{ws_id}"}),
    "POST /v1/investigations/{inv_id}/hypotheses": Req(json={"text": "A second persistence mechanism exists"}),
    "POST /v1/investigations/{inv_id}/events": Req(
        json={"kind": "other", "occurred_at": "2026-09-23T10:00:00Z", "description_analyst": "Task re-ran."}
    ),
    "PATCH /v1/events/{event_id}": Req(json={"description_management": "A task was set up to run a program."}),
    "POST /v1/investigations/{inv_id}/events/suggest": Req(json={"text": "2026-09-23T09:20:00Z host=WKS-HR-02 x"}),
    "POST /v1/investigations/{inv_id}/findings/preview": Req(
        json={"text": "2026-09-23T09:20:00Z host=WKS-HR-02 x", "source": "Splunk"}
    ),
    "POST /v1/investigations/{inv_id}/findings": Req(
        json={
            "source": "Splunk",
            "query": "index=wineventlog host=WKS-HR-02",
            "text": "2026-09-23T09:20:00Z host=WKS-HR-02 schtasks /create",
            "observables": [{"type": "host", "value": "WKS-HR-02"}],
            "events": [{"occurred_at": "2026-09-23T09:20:00Z", "kind": "persistence", "description_analyst": "x"}],
        }
    ),
    "POST /v1/investigations/{inv_id}/checks": Req(
        json={
            "what": "Looked for upd.exe on the other HR workstations",
            "platform": "CrowdStrike",
            "data_source": "EDR telemetry",
            "outcome": "nothing_found",
        }
    ),
    "POST /v1/investigations/{inv_id}/links": Req(json={"to_id": "{b3}", "relation": "related"}),
    "POST /v1/investigations/{inv_id}/links #duplicate": Req(json={"to_id": "{b3}", "relation": "duplicate_of"}),
    "POST /v1/investigations/{inv_id}/merge": Req(json={"into_id": "{b3}"}),
    "GET /v1/investigations/{inv_id}/adjacent/{other_id}/peek": Req(path={"other_id": "b5"}),
    "POST /v1/investigations/{inv_id}/remediations": Req(json={"text": "Remove the task"}),
    "PATCH /v1/remediations/{rem_id}": Req(json={"text": "Remove the task and the binary"}),
    "POST /v1/investigations/{inv_id}/members": Req(json={"user_id": "{user_id}"}),
    "POST /v1/investigations/{inv_id}/presence": Req(json={}),
    # observables
    "POST /v1/investigations/{inv_id}/observables": Req(json={"type": "ip", "value": "10.9.9.9"}),
    "PATCH /v1/investigations/{inv_id}/observables/{obs_id}": Req(json={"note": "The HR workstation"}),
    "DELETE /v1/investigations/{inv_id}/observables/{obs_id}": Req(path={"obs_id": "observable_id"}),
    "PATCH /v1/observables/{obs_id}": Req(json={"common": True}),
    "POST /v1/observables/{obs_id}/ioc": Req(json={"action": "flag"}),
    "POST /v1/observables/{obs_id}/ioc #decide": Req(path={"obs_id": "observable_id"}, json={"action": "yes"}),
    "POST /v1/observables/{obs_id}/relations": Req(json={"to_id": "{observable_id}", "verb": "related_to"}),
    "POST /v1/workspaces/{ws_id}/observables/import": Req(file=_csv("iocs.csv", b"type,value\nip,198.51.100.7\n")),
    "POST /v1/observable-classify": Req(json={"text": "198.51.100.7", "workspace_id": "{ws_id}"}),
    "POST /v1/observable-types": Req(json={"label": "Case number"}),
    "PATCH /v1/observable-types/{key}": Req(json={"label": "Ticket ID"}),
    # TTP reports
    "POST /v1/investigations/{inv_id}/ttp-reports": Req(json={"attack_id": "T1059"}),
    "PATCH /v1/ttp-reports/{ttp_id}": Req(json={"behavior": "A task runs upd.exe at logon."}),
    "PATCH /v1/ttp-reports/{ttp_id} #intel-zone": Req(path={"ttp_id": "ttp_submitted"}, json={"tlp": "GREEN"}),
    "PUT /v1/ttp-reports/{ttp_id}/systems": Req(json={"systems": []}),
    "POST /v1/ttp-reports/{ttp_id}/observables": Req(json={"observable_id": "{obs_id}"}),
    "POST /v1/ttp-reports/{ttp_id}/evidence": Req(json={"id": "{ev_id}"}),
    "POST /v1/ttp-reports/{ttp_id}/events": Req(json={"id": "{event_id}"}),
    "POST /v1/ttp-reports/{ttp_id}/gaps/{gap_id}/waive": Req(json={"reason": "Not collected"}),
    "POST /v1/ttp-reports/{ttp_id}/withdraw": Req(json={"reason": "Duplicate"}),
    "POST /v1/ttp-reports/{ttp_id}/reopen": Req(path={"ttp_id": "ttp_accepted"}),
    "GET /v1/ttp-reports/{ttp_id}/versions": Req(path={"ttp_id": "ttp_accepted"}),
    "GET /v1/ttp-templates/resolve": Req(params={"attack_id": "T1059"}),
    "PUT /v1/intel/ttp-templates/{attack_id}": Req(json={"fields": []}),
    # threat actors and briefs
    "POST /v1/threat-actors": Req(json={"name": "Authz actor", "workspace_id": "{ws_id}"}),
    "POST /v1/threat-actors #curated": Req(json={"name": "Curated authz actor"}),
    "PATCH /v1/threat-actors/{actor_id}": Req(json={"description": "Sprays from 192.0.2.0/24."}),
    "POST /v1/threat-actors/{actor_id}/merge": Req(json={"into_id": "{spider}"}),
    "GET /v1/threat-actors/{actor_id}/replay": Req(path={"actor_id": "spider"}),
    "PUT /v1/intel/threat-actors/{actor_id}/brief": Req(path={"actor_id": "spider"}, json={"brief_text": "Updated."}),
    "POST /v1/intel/threat-actors/{actor_id}/brief/publish": Req(
        path={"actor_id": "spider"}, json={"change_note": "Quarterly update"}
    ),
    # replays and the Intel console
    "GET /v1/replay": Req(params={"scope": "investigation", "investigation_id": "{inv_id}"}),
    "GET /v1/replay #workspace": Req(params={"scope": "workspace", "workspace_id": "{ws_id}"}),
    "POST /v1/intel/ttp-reports/{ttp_id}/claim": Req(path={"ttp_id": "ttp_submitted"}),
    "POST /v1/intel/ttp-reports/reattribute": Req(
        json={"ttp_report_ids": ["{ttp_submitted}"], "threat_actor_id": "{spider}", "rationale": "Same lure"}
    ),
    "POST /v1/intel/ttp-reports/{ttp_id}/return": Req(path={"ttp_id": "ttp_submitted"}, json={"feedback": "Add logs"}),
    "POST /v1/intel/ttp-reports/{ttp_id}/hold": Req(path={"ttp_id": "ttp_submitted"}, json={"held": True}),
    "POST /v1/intel/ttp-reports/{ttp_id}/forward": Req(path={"ttp_id": "ttp_intel_review"}),
    "PATCH /v1/intel/ttp-reports/{ttp_id}": Req(path={"ttp_id": "ttp_submitted"}, json={"intel_assessment": "Likely"}),
    "POST /v1/intel/ttp-reports/{ttp_id}/comments": Req(path={"ttp_id": "ttp_submitted"}, json={"body": "Logs?"}),
    "GET /v1/intel/ttp-reports/{ttp_id}/version-draft": Req(path={"ttp_id": "ttp_submitted"}),
    "PUT /v1/intel/ttp-reports/{ttp_id}/version-draft": Req(path={"ttp_id": "ttp_submitted"}, json={"tlp": "GREEN"}),
    "GET /v1/intel/ttp-reports/{ttp_id}/replay-preview": Req(path={"ttp_id": "ttp_submitted"}),
    "POST /v1/intel/versions/{ver_id}/recall": Req(path={"ver_id": "ver_pending"}, json={"reason": "Wrong host"}),
    "POST /v1/intel/investigations/{inv_id}/merge": Req(json={"into_id": "{b3}"}),
    "POST /v1/intel/investigations/{inv_id}/cards": Req(json={"body": "Seen elsewhere."}),
    # versions and Management
    "GET /v1/versions/{ver_id}": Req(path={"ver_id": "ver_pending"}),
    "GET /v1/versions/{ver_id}/replay": Req(path={"ver_id": "ver_pending"}),
    "GET /v1/versions/{ver_id}/export": Req(path={"ver_id": "ver_pending"}, params={"format": "pdf"}),
    "GET /v1/management/versions/{ver_id}": Req(path={"ver_id": "ver_pending"}),
    "GET /v1/management/versions/{ver_id}/replay": Req(path={"ver_id": "ver_pending"}),
    "POST /v1/management/versions/{ver_id}/accept": Req(path={"ver_id": "ver_pending"}),
    "POST /v1/management/versions/accept": Req(json={"version_ids": ["{ver_pending}"]}),
    "POST /v1/management/versions/{ver_id}/return": Req(path={"ver_id": "ver_pending"}, json={"feedback": "Why?"}),
    "POST /v1/management/versions/{ver_id}/request-update": Req(
        path={"ver_id": "ver_accepted"}, json={"feedback": "Any news?"}
    ),
    "GET /v1/management/investigations/{inv_id}": Req(path={"inv_id": "b1"}),
    "POST /v1/management/investigations/{inv_id}/comments": Req(path={"inv_id": "b1"}, json={"body": "Thanks."}),
    "POST /v1/cards/{card_id}/suggestion": Req(
        path={"card_id": "card_suggestion"}, json={"action": "decline", "note": "Not ours"}
    ),
    "POST /v1/management/versions/{ver_id}/acknowledge": Req(path={"ver_id": "ver_accepted"}, json={}),
    "POST /v1/management/bulletins/{bul_id}/acknowledge": Req(path={"bul_id": "bul_published"}, json={}),
    # action requests and Gold
    "POST /v1/investigations/{inv_id}/action-requests": Req(
        json={"action_key": "block_ip_firewall", "target": "203.0.113.90", "justification": "C2"}
    ),
    "PATCH /v1/action-requests/{ar_id}": Req(path={"ar_id": "ar_returned"}, json={"scope": "Perimeter firewall"}),
    "POST /v1/action-requests/{ar_id}/endorse": Req(json={}),
    "POST /v1/action-requests/{ar_id}/return": Req(json={"note": "Which host?"}),
    "POST /v1/action-requests/{ar_id}/decline": Req(json={}),
    "POST /v1/action-requests/{ar_id}/approve": Req(path={"ar_id": "ar_endorsed"}, json={}),
    "POST /v1/action-requests/{ar_id}/deny": Req(path={"ar_id": "ar_endorsed"}, json={}),
    "POST /v1/gold/tasks/{ar_id}/executed": Req(path={"ar_id": "ar_approved"}, json={"outcome": "Blocked"}),
    "POST /v1/gold/tasks/{ar_id}/failed": Req(path={"ar_id": "ar_failed"}, json={"outcome": "Rule rejected"}),
    "POST /v1/investigations/{inv_id}/assistance-requests": Req(json={"question": "How do I pull the task XML?"}),
    "POST /v1/gold/assistance/{asr_id}/reply": Req(json={"body": "Use schtasks /query /xml."}),
    # bulletins
    "POST /v1/bulletins/{bul_id}/start-investigation": Req(
        path={"bul_id": "bul_published"}, json={"workspace_id": "{ws_id}"}
    ),
    "POST /v1/intel/bulletins": Req(json={"title": "Authz advisory", "body": "x"}),
    "POST /v1/intel/bulletins/from-ttp-reports": Req(json={"ttp_report_ids": ["{ttp_submitted}"]}),
    "GET /v1/intel/bulletins/{bul_id}": Req(path={"bul_id": "bul_draft"}),
    "PATCH /v1/intel/bulletins/{bul_id}": Req(path={"bul_id": "bul_draft"}, json={"title": "Draft advisory v2"}),
    "DELETE /v1/intel/bulletins/{bul_id}": Req(path={"bul_id": "bul_draft2"}),
    "POST /v1/intel/bulletins/{bul_id}/publish": Req(path={"bul_id": "bul_draft"}, json={}),
    # environment
    "POST /v1/workspaces/{ws_id}/systems": Req(json={"label": "AUTHZ-2"}),
    "PATCH /v1/systems/{system_id}": Req(json={"role": "HR workstation"}),
    "POST /v1/systems/{system_id}/identifiers": Req(json={"type": "ip", "value": "10.4.3.97"}),
    "DELETE /v1/systems/{system_id}/identifiers/{observable_id}": Req(path={"observable_id": "identifier_id"}),
    "POST /v1/systems/{system_id}/merge": Req(json={"system_ids": []}),
    "POST /v1/systems/{system_id}/split": Req(json={"observable_ids": []}),
    "POST /v1/workspaces/{ws_id}/environment/systems/import": Req(file=_csv()),
    "POST /v1/workspaces/{ws_id}/environment/uploads": Req(file=_csv()),
    "POST /v1/workspaces/{ws_id}/environment/import-organization-map": Req(file=_csv()),
    "POST /v1/environment/uploads/{upload_id}/proposal/accept": Req(json={}),
    "PUT /v1/workspaces/{ws_id}/map/positions": Req(json={"positions": []}),
    "POST /v1/workspaces/{ws_id}/map/reset-positions #subnet": Req(json={"subnet_id": "{subnet_id}"}),
    "POST /v1/workspaces/{ws_id}/environment/{kind}": Req(json={"name": "ssh", "port": 22}),
    "PATCH /v1/workspaces/{ws_id}/environment/{kind}/{obj_id}": Req(json={"notes": "Checked"}),
    # the coach and the Intel libraries
    "POST /v1/investigations/{inv_id}/coach": Req(json={}),
    "POST /v1/investigations/{inv_id}/coach/rewrite": Req(json={"target": "summary"}),
    "PUT /v1/intel/question-bank": Req(json={"items": "{intel_question_bank}"}),
    "PUT /v1/intel/data-sources": Req(json={"items": "{intel_data_sources}"}),
    "PUT /v1/intel/canned-questions": Req(json={"items": "{intel_canned_questions}"}),
    "POST /v1/intel/coach-controls/pause": Req(json={"paused": False}),
    # integrations
    "POST /v1/reviews/{review_id}/decision": Req(
        path={"review_id": "review_intel"}, json={"decision": "return", "feedback": "x"}
    ),
    "GET /v1/reviews/{review_id}": Req(path={"review_id": "review_intel"}),
    "POST /v1/workspaces/{ws_id}/intake": Req(json={"payload": {"title": "SIEM alert"}}),
    "POST /v1/bulletins/import": Req(file=_csv("iocs.csv", b"type,value\nip,198.51.100.8\n")),
    "GET /v1/organizations/{org_id}/export": Req(params={"include_evidence": False}),
    # no demo version is CLEAR, so the package holds no report (and needs no replay player)
    "GET /v1/organizations/{org_id}/close-out": Req(params={"max_tlp": "CLEAR"}),
    # the COP
    "POST /v1/cop/systems": Req(json={"label": "COP-AUTHZ"}),
    "PATCH /v1/cop/systems/{cop_id}": Req(json={"role": "Core switch"}),
    "POST /v1/cop/build": Req(file=_csv()),
    "POST /v1/cop/links": Req(json={"system_id": "{system_id}"}),
    "POST /v1/intel/cop/releases": Req(json={"title": "Authz release"}),
    "POST /v1/workspaces/{ws_id}/cop/releases/{release_id}/import": Req(json={"mark_only": True}),
    "GET /v1/workspaces/{ws_id}/cop/lookup": Req(params={"value": "WKS-HR-02"}),
    # the link chart and questions
    "PUT /v1/workspaces/{ws_id}/chart/positions": Req(json={"positions": []}),
    "POST /v1/workspaces/{ws_id}/chart/suggestions/accept": Req(
        json={"investigation_id": "{inv_id}", "observable_id": "{obs_id}"}
    ),
    "POST /v1/workspaces/{ws_id}/chart/suggestions/dismiss": Req(
        json={"investigation_id": "{inv_id}", "observable_id": "{obs_id}"}
    ),
    "POST /v1/workspaces/{ws_id}/campaigns": Req(json={"name": "Authz campaign", "board_ids": ["{inv_id}", "{b3}"]}),
    "PATCH /v1/campaigns/{campaign_id}": Req(json={"name": "Authz campaign v2"}),
    "POST /v1/campaigns/{campaign_id}/draft": Req(json={}),
    "POST /v1/intel/questions": Req(json={"text": "Authz question for every team", "all_teams": True}),
    "POST /v1/workspaces/{ws_id}/questions": Req(
        json={"anchor_kind": "investigation", "anchor_id": "{inv_id}", "text": "Who ran it?", "for_kind": "team"}
    ),
    "POST /v1/questions/{question_id}/answer": Req(json={"status": "answered", "answer": "h.ali"}),
    "POST /v1/questions/{question_id}/reopen": Req(json={}),
    "POST /v1/requirements": Req(json={"text": "Authz requirement?"}),
    "PUT /v1/requirements/order": Req(json={"ids": []}),
    "PATCH /v1/requirements/{req_id}": Req(json={"why": "Authz reason"}),
    "POST /v1/requirements/{req_id}/answer": Req(json={"text": "Authz answer", "confidence": "low"}),
    # {req_id} is a requirement Mara added, so only she passes the checks of who withdraws it; these act on one
    # Lee suggested
    "POST /v1/requirements/{req_id}/withdraw #suggestion": Req(path={"req_id": "req_suggested"}),
    "POST /v1/requirements/{req_id}/approve #suggestion": Req(path={"req_id": "req_suggested"}),
    "POST /v1/requirements/{req_id}/decline #suggestion": Req(path={"req_id": "req_suggested"}),
    # a team's plan
    "PUT /v1/workspaces/{ws_id}/plan/theory": Req(json={"text": "Authz working theory"}),
    "POST /v1/workspaces/{ws_id}/plan/known": Req(json={"kind": "fact", "text": "Authz fact"}),
    "PATCH /v1/workspaces/{ws_id}/plan/known/{known_id}": Req(json={"text": "Authz fact, edited"}),
    "POST /v1/workspaces/{ws_id}/plan/hypotheses": Req(json={"tactic": "impact", "text": "Authz hypothesis"}),
    "PATCH /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id}": Req(json={"text": "Authz hypothesis, edited"}),
    "PATCH /v1/workspaces/{ws_id}/plan/hypotheses/{hyp_id} #verdict": Req(json={"verdict": "supported"}),
    # {hyp_id} is a hypothesis on the plan that Mara added; these act on one Lee suggested
    **{
        f"POST /v1/workspaces/{{ws_id}}/plan/hypotheses/{{hyp_id}}/{decision} #suggestion": Req(
            path={"hyp_id": "hyp_suggested"}
        )
        for decision in ("approve", "decline", "withdraw")
    },
    "PUT /v1/workspaces/{ws_id}/plan/requirements/{req_id}/hypotheses": Req(json={"hypothesis_ids": ["{hyp_id}"]}),
    "PUT /v1/workspaces/{ws_id}/plan/tactics/{tactic}/not-expected": Req(json={"reason": "Authz reason"}),
    "POST /v1/workspaces/{ws_id}/plan/questions": Req(json={"text": "Authz question?", "hypothesis_id": "{hyp_id}"}),
    "PATCH /v1/workspaces/{ws_id}/plan/questions/{pq_id}": Req(json={"text": "Authz question, edited?"}),
    "POST /v1/workspaces/{ws_id}/plan/questions/{pq_id}/move": Req(json={"direction": "up"}),
    "PUT /v1/workspaces/{ws_id}/plan/questions/{pq_id}/level": Req(json={"level": "low"}),
    "PUT /v1/workspaces/{ws_id}/plan/questions/{pq_id}/owner": Req(json={"user_id": "{user_id}"}),
    "POST /v1/workspaces/{ws_id}/plan/questions/{pq_id}/answer": Req(json={"text": "Authz answer"}),
    "POST /v1/workspaces/{ws_id}/plan/questions/{pq_id}/reopen": Req(json={"why": "Authz reason"}),
    "POST /v1/workspaces/{ws_id}/plan/questions/{pq_id}/rows": Req(json={"text": "Authz technical question?"}),
    # an older version, which is refused (409): saving it without its query would leave nothing for {step_id}
    "PUT /v1/workspaces/{ws_id}/plan/rows/{row_id}": Req(json={"text": "Authz, edited?", "version": 0}),
    "PUT /v1/workspaces/{ws_id}/plan/rows/{row_id}/answer": Req(json={"text": "Authz answer"}),
    "PATCH /v1/workspaces/{ws_id}/plan/steps/{step_id}": Req(json={"outcome": "found"}),
    "PUT /v1/workspaces/{ws_id}/plan/rows/{row_id}/investigation": Req(json={"investigation_id": None}),
    # a card that isn't cited, which is left out (200 or 409): citing one would need its investigation
    "PUT /v1/workspaces/{ws_id}/plan/steps/{step_id}/cards": Req(json={"remove": ["crd_x"]}),
    "PUT /v1/workspaces/{ws_id}/plan/questions/{pq_id}/investigations": Req(json={"add": ["{inv_id}"]}),
    "PUT /v1/investigations/{inv_id}/plan": Req(json={"add": ["{pq_id}"]}),
    "POST /v1/workspaces/{ws_id}/plan/coach/ask": Req(json={"question": "Authz question for the coach?"}),
    # {pq_id} is a question on the plan that Mara added; these act on one Lee suggested
    **{
        f"POST /v1/workspaces/{{ws_id}}/plan/questions/{{pq_id}}/{decision} #suggestion": Req(
            path={"pq_id": "pq_suggested"}
        )
        for decision in ("approve", "decline", "withdraw")
    },
    # administration
    "PUT /v1/admin/organization": Req(json={}),
    "PUT /v1/admin/pipeline": Req(json={"stages": "{admin_pipeline}"}),
    "POST /v1/admin/users": Req(json={"display_name": "New Person", "email": "new@demo.test"}),
    "PATCH /v1/admin/users/{user_id}": Req(json={"display_name": "Alice Hunter"}),
    "POST /v1/admin/import/users": Req(file=_csv("users.csv", b"email,name\n")),
    "POST /v1/admin/workspaces": Req(json={"name": "Blue team 3"}),
    "PATCH /v1/admin/workspaces/{ws_id}": Req(json={"name": "Blue team 1"}),
    "POST /v1/admin/import/workspaces": Req(file=_csv("workspaces.csv", b"name\n")),
    "POST /v1/admin/api-clients": Req(json={"name": "New integration", "scopes": []}),
    "PATCH /v1/admin/api-clients/{client_id}": Req(json={"name": "Renamed integration"}),
    "POST /v1/admin/webhooks": Req(json={"name": "New hook", "url": "https://hooks.example/new"}),
    "PATCH /v1/admin/webhooks/{hook_id}": Req(json={"name": "Renamed hook"}),
    "PUT /v1/admin/action-types": Req(json={"items": "{admin_action_types}"}),
    "POST /v1/admin/attack/import": Req(file=("attack.json", b"{}", "application/json")),
    "POST /v1/admin/kit": Req(file=("kit.json", b'{"kit_version": 1}', "application/json")),
}

# Routes whose effect would change what later routes see (a deletion, a status change that
# hides a board from Gold or the executor, a merge): the walk sends these last, in this order.
LAST: Final[tuple[str, ...]] = (
    "POST /v1/ttp-reports/{ttp_id}/submit",
    "POST /v1/ttp-reports/{ttp_id}/withdraw",
    "POST /v1/intel/ttp-reports/{ttp_id}/return",
    "POST /v1/intel/ttp-reports/{ttp_id}/forward",
    "POST /v1/intel/versions/{ver_id}/recall",
    "POST /v1/systems/{system_id}/merge",
    "POST /v1/systems/{system_id}/unmerge",
    "POST /v1/evidence/{ev_id}/tombstone",
    "POST /v1/threat-actors/{actor_id}/merge",
    "POST /v1/investigations/{inv_id}/close",
    "POST /v1/investigations/{inv_id}/reopen",
    "POST /v1/intel/investigations/{inv_id}/merge",
    "POST /v1/investigations/{inv_id}/merge",
    "POST /v1/investigations/{inv_id}/links #duplicate",
    "POST /v1/gold/assistance/{asr_id}/resolve",
    "POST /v1/gold/tasks/{ar_id}/executed",
    "POST /v1/gold/tasks/{ar_id}/failed",
    # archiving refuses every later change but signing out (SPEC 2.20)
    "POST /v1/admin/organization/archive",
    "POST /v1/auth/logout",
)
# Routes the walk does not call: signing in (the walk's callers are signed in already) and the
# live-update stream (it never ends). Each has its own test.
NOT_WALKED: Final = frozenset({"POST /v1/auth/login", "POST /v1/oauth/token", "GET /v1/stream"})


def walk_order(keys: list[str]) -> list[str]:
    """`keys` in the order the walk sends them: reads, then writes, then deletions, then `LAST`."""

    def rank(key: str) -> tuple[int, int]:
        if key in LAST:
            return (3, LAST.index(key))
        method = key.split(" ", 1)[0]
        return ({"GET": 0, "DELETE": 2}.get(method, 1), 0)

    return sorted(keys, key=rank)


def route_of(key: str) -> str:
    """The route a matrix row asks: its key without the "#variant" note."""
    return key.split(" #", 1)[0]
