"""Recorded API responses for the frontend's component tests.

`python scripts/record_api_samples.py` (run from backend/) seeds the demo organization into a throwaway
database and writes each response in SAMPLES to frontend/src/test/fixtures/api/<name>.json.
Frontend tests render pages from these recordings instead of hand-written guesses. Before that, on a
database of its own with no organization, it records the first-run setup (SETUP_SAMPLES, `record_setup`):
its answers, refusals included, through to the admin it signs in.

tests/test_api_samples.py replays the same requests and checks that every field a recording has
still comes back from the live API (`missing_fields`). So when the API drops or renames a field a
page relies on, the backend suite fails and points at the recording to refresh.

To add a sample: add a line to SAMPLES, then run the script. The path is a format string filled
from `discover()`.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

from fastapi import FastAPI
from fastapi.testclient import TestClient

from bluemeld.config import get_settings

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2, not httpx

    from conftest import UserClient

FIXTURES = Path(__file__).resolve().parents[2] / "frontend" / "src" / "test" / "fixtures" / "api"

# (name, demo user, path). Placeholders are keys of discover().
SAMPLES: list[tuple[str, str, str]] = [
    ("me-investigator", "lee", "/v1/me"),
    ("me-intel-lead", "ian", "/v1/me"),
    ("me-management", "mara", "/v1/me"),
    ("me-gold", "gus", "/v1/me"),
    ("me-admin", "admin", "/v1/me"),
    ("admin-organization", "admin", "/v1/admin/organization"),
    ("admin-pipeline", "admin", "/v1/admin/pipeline"),
    ("admin-users", "admin", "/v1/admin/users"),
    ("admin-workspaces", "admin", "/v1/admin/workspaces"),
    ("admin-api-clients", "admin", "/v1/admin/api-clients"),
    ("admin-action-types", "admin", "/v1/admin/action-types"),
    ("workspace-investigations", "lee", "/v1/workspaces/{ws}/investigations"),
    ("workspace-map", "lee", "/v1/workspaces/{ws}/map?layers=ttp,events"),
    ("workspace-chart", "lee", "/v1/workspaces/{ws}/chart"),
    ("workspace-questions", "lee", "/v1/workspaces/{ws}/questions"),
    ("team-requirements", "lee", "/v1/requirements"),
    ("workspace-plan-requirements", "lee", "/v1/workspaces/{ws}/plan/requirements"),
    ("management-workspace-plan-requirements", "mara", "/v1/workspaces/{ws}/plan/requirements"),
    ("workspace-plan", "lee", "/v1/workspaces/{ws}/plan"),
    ("workspace-plan-versions", "lee", "/v1/workspaces/{ws}/plan/theory/versions"),
    ("management-workspace-plan", "mara", "/v1/workspaces/{ws}/plan"),
    ("intel-workspace-plan", "ian", "/v1/workspaces/{ws}/plan"),
    ("plans-waiting", "mara", "/v1/plans/waiting"),
    ("workspace-plan-list", "lee", "/v1/workspaces/{ws}/plan/list"),
    ("management-workspace-plan-list", "mara", "/v1/workspaces/{ws}/plan/list"),
    ("intel-workspace-plan-list", "ian", "/v1/workspaces/{ws}/plan/list"),
    ("workspace-plan-people", "mara", "/v1/workspaces/{ws}/plan/people"),
    ("workspace-plan-rows", "lee", "/v1/workspaces/{ws}/plan/questions/{plan_question}/rows"),
    ("management-workspace-plan-rows", "mara", "/v1/workspaces/{ws}/plan/questions/{plan_question}/rows"),
    ("intel-workspace-plan-rows", "ian", "/v1/workspaces/{ws}/plan/questions/{plan_question}/rows"),
    ("workspace-plan-investigations", "lee", "/v1/workspaces/{ws}/plan/investigations"),
    ("workspace-plan-coach", "lee", "/v1/workspaces/{ws}/plan/coach"),
    ("intel-workspace-plan-requirements", "ian", "/v1/workspaces/{ws}/plan/requirements"),
    ("workspace-environment", "lee", "/v1/workspaces/{ws}/environment"),
    ("workspace-cop-releases", "lee", "/v1/workspaces/{ws}/cop/releases"),
    ("workspace-bulletins", "lee", "/v1/workspaces/{ws}/bulletins"),
    ("workspace-cop-diff", "lee", "/v1/workspaces/{ws}/cop/releases/{cop_release}/diff"),
    ("workspace-replay", "lee", "/v1/replay?scope=workspace&workspace_id={ws}"),
    ("techniques", "lee", "/v1/techniques?workspace_id={ws}"),
    ("system-hub", "lee", "/v1/systems/{system}"),
    ("investigation", "lee", "/v1/investigations/{inv}"),
    ("investigation-plan", "lee", "/v1/investigations/{inv}/plan"),
    ("investigation-cards", "lee", "/v1/investigations/{inv}/cards"),
    ("card-revisions", "lee", "/v1/cards/{card_edited}/revisions"),
    ("investigation-events", "lee", "/v1/investigations/{inv}/events"),
    ("investigation-ttp-reports", "lee", "/v1/investigations/{inv}/ttp-reports"),
    ("ttp-report", "lee", "/v1/ttp-reports/{ttp_with_management}"),
    ("intel-queue", "ian", "/v1/intel/queue"),
    ("intel-overview", "ian", "/v1/intel/overview"),
    ("intel-ttp-report", "ian", "/v1/ttp-reports/{ttp_with_management}"),
    ("intel-versions", "ian", "/v1/versions"),
    ("intel-version", "ian", "/v1/versions/{version_pending}"),
    ("intel-version-accepted", "ian", "/v1/versions/{version_accepted}"),
    ("intel-ttp-report-review", "ian", "/v1/ttp-reports/{ttp_in_review}"),
    ("intel-version-draft", "ian", "/v1/intel/ttp-reports/{ttp_in_review}/version-draft"),
    ("intel-overlaps", "ian", "/v1/intel/overlaps"),
    ("intel-cop-link-candidates", "ian", "/v1/cop/link-candidates"),
    ("intel-action-requests-endorsed", "ian", "/v1/intel/action-requests?status=endorsed"),
    ("intel-action-requests-all", "ian", "/v1/intel/action-requests?status=all"),
    ("intel-observable", "ian", "/v1/observables/{obs_intel_ioc}"),
    ("intel-canned-questions", "ian", "/v1/intel/canned-questions"),
    ("intel-question-bank", "ian", "/v1/intel/question-bank"),
    ("workspaces", "ian", "/v1/workspaces"),
    ("management-dashboard", "mara", "/v1/management/dashboard"),
    ("management-versions", "mara", "/v1/management/versions"),
    ("management-version", "mara", "/v1/management/versions/{version_pending}"),
    ("threat-actors", "ian", "/v1/threat-actors"),
    ("gold-tasks", "gus", "/v1/gold/tasks"),
    ("gold-assistance", "gus", "/v1/gold/assistance"),
    ("management-action-requests", "mara", "/v1/management/action-requests?status=all"),
    ("management-actor", "mara", "/v1/threat-actors/{actor_spider}?view=management"),
    ("gold-tasks-all", "gus", "/v1/gold/tasks?status=all"),
    ("gold-assistance-all", "gus", "/v1/gold/assistance?status=all"),
    ("admin-webhooks", "admin", "/v1/admin/webhooks"),
    ("admin-agent-log", "admin", "/v1/admin/agent-log"),
    ("admin-audit", "admin", "/v1/admin/audit"),
    ("action-types", "lee", "/v1/action-types"),
    ("observable-types", "lee", "/v1/observable-types"),
    ("tactics", "lee", "/v1/tactics"),
    ("technique", "lee", "/v1/techniques/T1566.001?workspace_id={ws}"),
    ("teams", "ian", "/v1/teams"),
    ("workspace-systems", "lee", "/v1/workspaces/{ws}/systems"),
    ("workspace-subnets", "lee", "/v1/workspaces/{ws}/environment/subnets"),
    ("workspace-merge-suggestions", "lee", "/v1/workspaces/{ws}/systems/merge-suggestions"),
    ("workspace-question-people", "lee", "/v1/workspaces/{ws}/questions/people"),
    ("workspace-questions-returned", "lee", "/v1/workspaces/{ws}/questions/returned"),
    ("workspace-ttp-reports", "lee", "/v1/workspaces/{ws}/ttp-reports"),
    ("workspace-observable-index", "lee", "/v1/workspaces/{ws}/observables/index"),
    ("system-events", "lee", "/v1/systems/{system}/events"),
    ("investigation-observables", "lee", "/v1/investigations/{inv}/observables"),
    ("investigation-evidence", "lee", "/v1/investigations/{inv}/evidence"),
    ("investigation-hypotheses", "lee", "/v1/investigations/{inv}/hypotheses"),
    ("investigation-remediations", "lee", "/v1/investigations/{inv}/remediations"),
    ("investigation-action-requests", "lee", "/v1/investigations/{inv}/action-requests"),
    ("investigation-assistance-requests", "lee", "/v1/investigations/{inv}/assistance-requests"),
    ("investigation-adjacent", "lee", "/v1/investigations/{inv}/adjacent"),
    ("investigation-peek", "lee", "/v1/investigations/{inv}/adjacent/{inv_adjacent}/peek"),
    ("investigation-replay", "lee", "/v1/investigations/{inv}/replay"),
    ("campaign-replay", "lee", "/v1/campaigns/{campaign}/replay"),
    ("ttp-report-versions", "lee", "/v1/ttp-reports/{ttp_with_management}/versions"),
    ("ttp-report-replay", "lee", "/v1/ttp-reports/{ttp_with_management}/replay"),
    ("intel-bulletins", "ian", "/v1/intel/bulletins"),
    ("intel-bulletin", "ian", "/v1/intel/bulletins/{bulletin}"),
    ("intel-coach-controls", "ian", "/v1/intel/coach-controls"),
    ("intel-questions", "ian", "/v1/intel/questions"),
    ("intel-requirement", "ian", "/v1/requirements/{requirement}"),
    ("intel-investigations", "ian", "/v1/intel/investigations"),
    ("intel-iocs", "ian", "/v1/intel/iocs?state=candidate,yes,no"),
    ("intel-ttp-reports-accepted", "ian", "/v1/intel/ttp-reports?status=accepted"),
    ("intel-replay-preview", "ian", "/v1/intel/ttp-reports/{ttp_in_review}/replay-preview"),
    ("intel-version-replay", "ian", "/v1/versions/{version_accepted}/replay"),
    ("intel-actor", "ian", "/v1/threat-actors/{actor_spider}"),
    ("intel-actor-replay", "ian", "/v1/threat-actors/{actor_spider}/replay"),
    ("intel-brief-version", "ian", "/v1/actor-brief-versions/{brief_version}"),
    ("intel-ttp-templates", "ian", "/v1/ttp-templates"),
    ("intel-ttp-template-resolved", "ian", "/v1/ttp-templates/resolve?attack_id=T1566.001"),
    ("intel-cop-releases", "ian", "/v1/cop/releases"),
    ("intel-cop-release", "ian", "/v1/cop/releases/{cop_release}"),
    ("intel-cop-systems", "ian", "/v1/cop/systems"),
    ("intel-cop-map", "ian", "/v1/cop/map"),
    ("management-bulletins", "mara", "/v1/management/bulletins"),
    ("management-requirements", "mara", "/v1/requirements"),
    ("management-requirement-suggestions", "mara", "/v1/requirements/suggestions"),
    ("management-acknowledgements", "mara", "/v1/management/acknowledgements"),
    ("management-investigations", "mara", "/v1/management/investigations"),
    ("management-investigation", "mara", "/v1/management/investigations/{inv}"),
    ("management-version-replay", "mara", "/v1/management/versions/{version_pending}/replay"),
    ("management-brief-version-replay", "mara", "/v1/actor-brief-versions/{brief_version}/replay"),
]


# The first-run setup's samples, each the body of one answer `record_setup` gets.
SETUP_SAMPLES: Final = (
    "auth-config-setup",  # the sign-in page's options while there is no organization: the setup shows
    "setup-open",  # GET /v1/setup
    "setup-code-wrong",  # 422
    "setup-code-throttled",  # 429, after too many wrong codes from one address
    "setup-code-right",  # step 1's check
    "setup-refused",  # 422: a field the server refuses (a common password)
    "setup-done",  # the organization made and its admin signed in: a sign-in's answer
    "setup-closed",  # 404 from every setup route once it is done (and the race's 409 says the same)
)
SETUP_ORGANIZATION: Final = {"name": "Halcyon Health", "slug": "halcyon-health", "purpose": "exercise"}
SETUP_ADMIN: Final = {"name": "Dana Whitfield", "email": "dana@halcyon.example", "password": "copper kettle harbor"}
COMMON_PASSWORD: Final = "1qaz2wsx3edc"
WRONG_CODE: Final = "2222-2222-2222"
# The throttle counts failures per address: the right code comes from another one.
OTHER_ADDRESS: Final = ("192.0.2.10", 50000)


def _body(r: Response, status: int) -> Any:
    """The answer's JSON body, once it has the status expected."""
    assert r.status_code == status, f"{r.request.method} {r.request.url} -> {r.status_code} {r.text}"
    return r.json()


def _throttled(client: TestClient) -> Any:
    """Wrong codes from one address that has sent one already, until the throttle refuses the next:
    its 429's body."""
    for _ in range(get_settings().sign_in_failure_limit - 1):
        _body(client.post("/v1/setup/code", json={"code": WRONG_CODE}), HTTPStatus.UNPROCESSABLE_ENTITY)
    return _body(client.post("/v1/setup/code", json={"code": WRONG_CODE}), HTTPStatus.TOO_MANY_REQUESTS)


def record_setup(app: FastAPI, code: str) -> dict[str, Any]:
    """The first-run setup's answers, keyed by sample name, on a server with no organization whose
    setup code is `code`: it ends set up, with Dana Whitfield its admin."""
    first, other = TestClient(app), TestClient(app, client=OTHER_ADDRESS)
    out = {
        "auth-config-setup": _body(first.get("/v1/auth/config"), HTTPStatus.OK),
        "setup-open": _body(first.get("/v1/setup"), HTTPStatus.OK),
        "setup-code-wrong": _body(first.post("/v1/setup/code", json={"code": WRONG_CODE}), 422),
        "setup-code-throttled": _throttled(first),
        "setup-code-right": _body(other.post("/v1/setup/code", json={"code": code}), HTTPStatus.OK),
    }
    common = {"code": code, "organization": SETUP_ORGANIZATION, "admin": {**SETUP_ADMIN, "password": COMMON_PASSWORD}}
    out["setup-refused"] = _body(other.post("/v1/setup", json=common), HTTPStatus.UNPROCESSABLE_ENTITY)
    body = {"code": code, "organization": SETUP_ORGANIZATION, "admin": SETUP_ADMIN}
    out["setup-done"] = _body(other.post("/v1/setup", json=body), HTTPStatus.OK)
    out["setup-closed"] = _body(other.get("/v1/setup"), HTTPStatus.NOT_FOUND)
    return out


def discover(clients: Mapping[str, UserClient]) -> dict[str, str]:
    """IDs the sample paths need, found through the API as the demo users."""
    lee, ian = clients["lee"], clients["ian"]
    ws = lee.ok("get", "/v1/me")["workspaces"][0]["id"]
    invs = lee.ok("get", f"/v1/workspaces/{ws}/investigations")
    rows = invs["items"] if isinstance(invs, dict) else invs
    inv = min(rows, key=lambda r: r["number"])["id"]
    versions = ian.ok("get", "/v1/versions")
    pending = next(
        v for v in versions if v["state"] == "pending" and v["tlp"] in {"CLEAR", "GREEN", "AMBER"}
    )  # Mara is cleared for AMBER
    accepted = next(v for v in versions if v["state"] == "accepted")
    cop_release = lee.ok("get", f"/v1/workspaces/{ws}/cop/releases")[0]["id"]
    spider = next(a for a in ian.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")["id"]
    system = next(s for s in lee.ok("get", f"/v1/workspaces/{ws}/systems") if s["label"] == "WKS-FIN-07")["id"]
    return {
        "ws": ws,
        "inv": inv,
        "card_edited": _edited_card(lee, inv),
        "cop_release": cop_release,
        "system": system,
        "ttp_with_management": pending["ttp_report_id"],
        "version_pending": pending["id"],
        "version_accepted": accepted["id"],
        "ttp_in_review": next(t for t in ian.ok("get", "/v1/intel/queue") if t["status"] == "intel_review")["id"],
        "obs_intel_ioc": ian.ok("get", "/v1/intel/iocs?state=yes")[0]["id"],
        "actor_spider": spider,
        "brief_version": ian.ok("get", f"/v1/threat-actors/{spider}")["brief_versions"][0]["id"],
        "campaign": lee.ok("get", f"/v1/workspaces/{ws}/chart")["campaigns"][0]["id"],
        "inv_adjacent": lee.ok("get", f"/v1/investigations/{inv}/adjacent")[0]["investigation"]["id"],
        "bulletin": ian.ok("get", "/v1/intel/bulletins")[0]["id"],
        "requirement": _a_requirement(clients),
        "plan_question": _a_planned_question(clients, ws),
        "plan_review": _a_plan_review(clients, ws),
    }


def _a_requirement(clients: Mapping[str, UserClient]) -> str:
    """The first requirement; Mara adds one when an older release seeded the demo before there were any (only
    Management adds one to the list)."""
    rows = clients["ian"].ok("get", "/v1/requirements")
    first = rows[0] if rows else clients["mara"].ok("post", "/v1/requirements", json={"text": "A sample requirement"})
    return str(first["id"])


def _a_planned_question(clients: Mapping[str, UserClient], ws: str) -> str:
    """The question with the most technical questions on its investigation plan; one Ian adds, under a requirement,
    with a technical question, when an older release seeded the demo before there were any."""
    questions = [q for q in clients["ian"].ok("get", f"/v1/workspaces/{ws}/plan/list")["questions"] if q["rows"]]
    if questions:
        return str(max(questions, key=lambda q: int(q["rows"]))["id"])
    url = f"/v1/workspaces/{ws}/plan/questions"
    body = {"text": "A sample question?", "requirement_id": _a_requirement(clients)}
    question = clients["ian"].ok("post", url, json=body)["id"]
    sources = [{"name": "EDR", "steps": [{"what": "A sample query"}]}]
    clients["ian"].ok("post", f"{url}/{question}/rows", json={"text": "A sample?", "sources": sources})
    return str(question)


def _a_plan_review(clients: Mapping[str, UserClient], ws: str) -> str:
    """A review of the team's plan Lee asked the coach for: with the demo's model policy off, it ends at once with
    its checks; the run's id."""
    return str(clients["lee"].ok("post", f"/v1/workspaces/{ws}/plan/coach/review")["id"])


def _edited_card(lee: UserClient, inv: str) -> str:
    """A card on the board with an edit history: the demo's first note, edited once; or, on a demo an
    older release seeded (tests/upgrade.py), before cards kept their earlier texts, a note Lee posts
    and then edits."""
    edited = next((c["id"] for c in lee.ok("get", f"/v1/investigations/{inv}/cards") if c["revision_count"]), None)
    if edited is not None:
        return str(edited)
    card = lee.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Beacon every 30s"})["id"]
    lee.ok("delete", f"/v1/cards/{card}/lock")  # finished, so the edit below is a session of its own
    lee.ok("patch", f"/v1/cards/{card}", json={"body": "Beacon every 60s"})
    return str(card)


def record(clients: Mapping[str, UserClient]) -> dict[str, Any]:
    """Every sample's live response, keyed by name."""
    ids = discover(clients)
    return {name: clients[user].ok("get", path.format(**ids)) for name, user, path in SAMPLES}


def write(samples: dict[str, Any]) -> None:
    """Write each sample to FIXTURES/<name>.json, keys sorted and with LF line endings (on Windows
    too), so re-recording diffs cleanly."""
    FIXTURES.mkdir(parents=True, exist_ok=True)
    for name, body in samples.items():
        text = json.dumps(body, indent=2, sort_keys=True) + "\n"
        (FIXTURES / f"{name}.json").write_text(text, encoding="utf-8", newline="\n")


_ID = re.compile(r"(^|[:/])[a-z]+_[0-9A-Z]{26}$")


def _is_id(key: str) -> bool:
    """A prefixed ULID such as ws_01M3WP5VTKHWFZGR4WHQTHKX0S, alone or after a kind
    (campaign:cmp_01M3…)."""
    return bool(_ID.search(key))


def _first_values(items: Iterable[Any]) -> dict[str, Any]:
    """Each key the dict items have, with its first value (None included)."""
    out: dict[str, Any] = {}
    for item in items:
        if isinstance(item, dict):
            for k, v in item.items():
                out.setdefault(k, v)
    return out


def _first_present_values(items: Iterable[Any]) -> dict[str, Any]:
    """Each key the dict items have a non-null value for, with the first such value."""
    out: dict[str, Any] = {}
    for item in items:
        if isinstance(item, dict):
            for k, v in item.items():
                if v is not None:
                    out.setdefault(k, v)
    return out


def _missing_in_object(recorded: dict[str, Any], live: Any, path: str) -> list[str]:
    if not isinstance(live, dict):
        return [f"{path} (was an object)"]
    out: list[str] = []
    for k, v in recorded.items():
        if k not in live:
            out.append(f"{path}.{k}")
        elif v is not None and live[k] is not None:
            out += missing_fields(v, live[k], f"{path}.{k}")
    return out


def _missing_in_list(recorded: list[Any], live: list[Any], path: str) -> list[str]:
    rec_keys = _first_present_values(recorded)
    if not rec_keys:
        return []
    live_keys = _first_values(live)
    out: list[str] = []
    for k, v in rec_keys.items():
        if k not in live_keys:
            out.append(f"{path}[].{k}")
        elif live_keys[k] is not None:
            out += missing_fields(v, live_keys[k], f"{path}[].{k}")
    return out


def missing_fields(recorded: Any, live: Any, path: str = "$") -> list[str]:
    """Field paths present in `recorded` but absent from `live`. Lists are compared item-wise by
    shape: every key any recorded item has must appear in some live item."""
    if isinstance(recorded, dict) and recorded and all(_is_id(k) for k in recorded):
        # a map keyed by IDs (they differ between runs): compare the values' shapes like a list
        if not isinstance(live, dict):
            return [f"{path} (was an object)"]
        return missing_fields(list(recorded.values()), list(live.values()), f"{path}{{id}}")
    if isinstance(recorded, dict):
        return _missing_in_object(recorded, live, path)
    if isinstance(recorded, list) and recorded and isinstance(live, list) and live:
        return _missing_in_list(recorded, live, path)
    return []
