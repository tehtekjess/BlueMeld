"""End-to-end smoke test against a running stack started with the demo organization
(BLUEMELD_DEMO_MODE=true), e.g. the PostgreSQL image from docker-compose.yml:

    BLUEMELD_PORT=8010 BLUEMELD_DEMO_MODE=true docker compose -p bluemeld-smoke up -d --build
    python backend/scripts/smoke.py http://127.0.0.1:8010

It exercises what differs from the SQLite test suite (pg_trgm similarity, JSON/JSONB columns,
aggregates, Alembic at startup) along the whole flow: paste -> tag -> event -> TTP report ->
Fusion -> Management -> exports, plus adjacency, systems, actors, and the COP. It changes the
demo data, so run it on a throwaway stack."""

from __future__ import annotations

import sys
import time
from http import HTTPStatus
from typing import Any, Final

import httpx

DEFAULT_BASE: Final = "http://127.0.0.1:8010"
PASSWORD: Final = "bluemeld"
TIMEOUT_SECONDS: Final = 30
TEAM_SLUG: Final = "blue-1"
ACTOR: Final = "INVOICE SPIDER"
COACH_CARD: Final = "coach"
# The coach answers through the embedded worker; wait this many seconds for its card.
COACH_WAIT_SECONDS: Final = 20
JSON_CONTENT_MARKER: Final = "json"
ERROR_PREVIEW_CHARS: Final = 400
DOCUMENT_FORMATS: Final = ("pdf", "docx", "html", "storyboard")
INDICATOR_FORMATS: Final = ("stix", "misp", "json")
EXCERPT: Final = (
    "2026-09-24T10:00:00Z proxy src=WKS-FIN-07 dst=203.0.113.99 dport=443 ja3=a0e9f5d64349fb13191bc781f81f42e1"
)
EVENT_FIELDS: Final = ("occurred_at", "precision", "kind", "source", "target", "principal", "description_analyst")
MANAGEMENT_TEXT: Final = "A finance workstation kept talking to an outside server."


def session(base: str, email: str) -> tuple[httpx.Client, Any]:
    """A signed-in client for a demo account, and the parsed `/me` body (JSON)."""
    c = httpx.Client(base_url=base, timeout=TIMEOUT_SECONDS)
    login = c.post("/v1/auth/login", json={"email": email, "password": PASSWORD})
    login.raise_for_status()
    c.headers["x-csrf-token"] = login.json()["csrf_token"]
    return c, login.json()


def ok(r: httpx.Response) -> Any:
    """The parsed JSON body (or the response itself when it is not JSON); exits on an error status."""
    if r.status_code >= HTTPStatus.BAD_REQUEST:
        raise SystemExit(f"{r.request.method} {r.request.url} -> {r.status_code} {r.text[:ERROR_PREVIEW_CHARS]}")
    return r.json() if JSON_CONTENT_MARKER in r.headers.get("content-type", "") else r


def check(condition: bool, failure: object) -> None:
    """Exit with `failure` unless `condition` holds (an assert would vanish under `python -O`)."""
    if not condition:
        raise SystemExit(f"smoke check failed: {failure}")


def boards_and_deconfliction(lee: httpx.Client, ws: str) -> None:
    """The board list, and pg_trgm similarity (text) with observable overlap."""
    invs = ok(lee.get(f"/v1/workspaces/{ws}/investigations"))
    print("boards:", len(invs), "ttp counts on #1:", next(i for i in invs if i["number"] == 1)["ttp_counts"])
    m = ok(
        lee.post(
            f"/v1/workspaces/{ws}/investigations/deconflict",
            json={"title": "Finance workstation beaconing to cdn update service", "text": "saw 203.0.113.44"},
        )
    )
    print("deconflict:", [(x["investigation"]["number"], x["reason"], round(x["similarity"] or 0, 2)) for x in m])
    check(bool(m) and m[0]["investigation"]["number"] == 1, m)


def paste_tag_and_event(lee: httpx.Client, ws: str) -> tuple[str, Any, Any]:
    """A new board with a pasted excerpt, a confirmed observable, and an event from a suggestion."""
    b = ok(lee.post(f"/v1/workspaces/{ws}/investigations", json={"title": "Smoke board"}))
    inv = b["investigation"]["id"]
    card = ok(lee.post(f"/v1/investigations/{inv}/cards", json={"kind": "excerpt", "body": EXCERPT}))
    print("chips:", sorted({(c["type"], c["subtype"]) for c in card["chips"]}))
    ok(lee.post(f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "203.0.113.99"}))
    s = ok(lee.post(f"/v1/investigations/{inv}/events/suggest", json={"card_id": card["id"]}))[0]
    ev = ok(
        lee.post(f"/v1/investigations/{inv}/events", json={**{k: s[k] for k in EVENT_FIELDS}, "card_id": card["id"]})
    )
    print("event:", ev["kind"], ev["source"]["label"], "->", ev["target"]["label"], ev["target"]["band"])
    return inv, card, ev


def adjacency(lee: httpx.Client, inv: str) -> None:
    """The new board shares WKS-FIN-07 with board #1."""
    adj = ok(lee.get(f"/v1/investigations/{inv}/adjacent"))
    print("adjacent:", [(a["investigation"]["number"], a["score"]) for a in adj])
    check(any(a["investigation"]["number"] == 1 for a in adj), adj)
    peek = ok(lee.get(f"/v1/investigations/{inv}/adjacent/{adj[0]['investigation']['id']}/peek"))
    print("peek events:", len(peek["events"]), "cards:", len(peek["cards"]))


def submit_ttp_report(lee: httpx.Client, inv: str, card: Any, ev: Any) -> Any:
    """A TTP report from the event, autofilled from the template, submitted (waiving what it may)."""
    ttp = ok(
        lee.post(
            f"/v1/investigations/{inv}/ttp-reports",
            json={"attack_id": "T1071.001", "event_ids": [ev["id"]], "card_ids": [card["id"]], "confidence": "high"},
        )
    )
    print("ttp:", ttp["key"], ttp["completeness"], [g["code"] for g in ttp["gaps"] if g["blocking"]])
    tid = ttp["id"]
    ok(
        lee.patch(
            f"/v1/ttp-reports/{tid}",
            json={"behavior": "WKS-FIN-07 beacons to 203.0.113.99 over HTTPS.", "management_text": MANAGEMENT_TEXT},
        )
    )
    sub = lee.post(f"/v1/ttp-reports/{tid}/submit")
    refused = sub.status_code >= HTTPStatus.MULTIPLE_CHOICES
    print("submit:", sub.status_code, sub.text[:200] if refused else "")
    if refused:
        for g in ok(lee.post(f"/v1/ttp-reports/{tid}/check"))["stored_gaps"]:
            if g["blocking"] and g["waivable"] and not g["waived"]:
                ok(lee.post(f"/v1/ttp-reports/{tid}/gaps/{g['id']}/waive", json={"reason": "smoke"}))
        ok(lee.post(f"/v1/ttp-reports/{tid}/submit"))
    return ttp


def fusion(ian: httpx.Client, ttp: Any) -> str:
    """Fusion claims the report, checks the version, and forwards it; returns the version id."""
    tid = ttp["id"]
    print("intel queue:", len(ok(ian.get("/v1/intel/queue"))))
    ok(ian.post(f"/v1/intel/ttp-reports/{tid}/claim"))
    draft = ok(ian.get(f"/v1/intel/ttp-reports/{tid}/version-draft"))
    events = [
        {
            "id": e["id"],
            "description_management": e["description_management"] or "A workstation contacted an outside server.",
        }
        for e in draft["events"]
    ]
    ok(
        ian.put(
            f"/v1/intel/ttp-reports/{tid}/version-draft",
            json={"tlp": "AMBER", "change_note": "Smoke.", "management_text": MANAGEMENT_TEXT, "events": events},
        )
    )
    fwd = ok(ian.post(f"/v1/intel/ttp-reports/{tid}/forward"))
    print("forwarded version:", fwd["version"]["key"], fwd["version"]["state"])
    return str(fwd["version"]["id"])


def check_export(c: httpx.Client, vid: str, fmt: str) -> None:
    """The version exports in `fmt`."""
    r = c.get(f"/v1/versions/{vid}/export?format={fmt}")
    print("export", fmt, r.status_code, len(r.content))
    check(r.status_code == HTTPStatus.OK, f"export {fmt} -> {r.status_code}")


def management(mara: httpx.Client, ian: httpx.Client, inv: str, vid: str) -> None:
    """Management's dashboard by actor, accepting, the live investigation, and every export."""
    dash = ok(mara.get("/v1/management/dashboard"))
    actors = [
        (g["actor"]["name"] if g["actor"] else None, len(g["awaiting_decision"]), len(g["accepted"]))
        for g in dash["actors"]
    ]
    print("dashboard actors:", actors)
    ok(mara.post("/v1/management/versions/accept", json={"version_ids": [vid]}))
    live = ok(mara.get(f"/v1/management/investigations/{inv}"))
    print("live view events:", [(e["kind"], e["vetted"]) for e in live["events"]])
    for fmt in DOCUMENT_FORMATS:
        check_export(mara, vid, fmt)
    for fmt in INDICATOR_FORMATS:
        check_export(ian, vid, fmt)


def actor_replay(mara: httpx.Client) -> None:
    """The demo actor's replay, with its enclaves."""
    spider = next(a for a in ok(mara.get("/v1/threat-actors")) if a["name"] == ACTOR)
    rep = ok(mara.get(f"/v1/threat-actors/{spider['id']}/replay"))
    print("actor replay:", rep["mode"], [(e["name"], len(e["keyframes"]["steps"])) for e in rep.get("enclaves", [])])


def systems_and_chart(lee: httpx.Client, ws: str) -> None:
    """The map, a merge suggestion merged and undone, and the link chart with its questions."""
    mp = ok(lee.get(f"/v1/workspaces/{ws}/map"))
    print("map nodes:", len(mp["nodes"]), "lines:", sorted({line["layer"] for line in mp["lines"]}))
    sugg = ok(lee.get(f"/v1/workspaces/{ws}/systems/merge-suggestions"))
    print("merge suggestions:", [[s["label"] for s in x["systems"]] for x in sugg])
    if sugg:
        a, other = sugg[0]["systems"]
        ok(lee.post(f"/v1/systems/{a['id']}/merge", json={"system_ids": [other["id"]]}))
        hub = ok(lee.get(f"/v1/systems/{other['id']}"))
        print("merged:", hub["label"], [i["value"] for i in hub["identifiers"]])
        ok(lee.post(f"/v1/systems/{other['id']}/unmerge"))
    chart = ok(lee.get(f"/v1/workspaces/{ws}/chart"))
    check(bool(chart["groups"] and chart["campaigns"]), "the demo chart has connected groups and a named campaign")
    questions = ok(lee.get(f"/v1/workspaces/{ws}/questions"))
    counts = {k: len(chart[k]) for k in ("boards", "observables", "groups", "suggestions")}
    print("link chart:", " ".join(f"{k} {n}" for k, n in counts.items()), "questions", len(questions))


def coach(lee: httpx.Client, inv: str) -> None:
    """Ask the coach, and wait for its card from the embedded worker."""
    ok(lee.post(f"/v1/investigations/{inv}/coach", json={"message": "what next?"}))
    cards: list[dict[str, Any]] = []
    for _ in range(COACH_WAIT_SECONDS):
        time.sleep(1)
        cards = ok(lee.get(f"/v1/investigations/{inv}/cards"))
        if any(c["kind"] == COACH_CARD for c in cards):
            break
    print("coach card:", any(c["kind"] == COACH_CARD for c in cards))


def cop(ian: httpx.Client, lee: httpx.Client, ws: str) -> None:
    """The COP map, a team's releases and diff, and Intel's overlaps."""
    m = ok(ian.get("/v1/cop/map"))
    print("cop nodes:", len(m["nodes"]), "model:", m["network_model"])
    rels = ok(lee.get(f"/v1/workspaces/{ws}/cop/releases"))
    if rels:
        print("cop diff:", ok(lee.get(f"/v1/workspaces/{ws}/cop/releases/{rels[0]['id']}/diff"))["counts"])
    print("overlaps:", len(ok(ian.get("/v1/intel/overlaps"))))


def main(base: str) -> None:
    """Run the whole flow against the stack at `base`; exits non-zero at the first failure."""
    lee, me = session(base, "lee@demo.test")
    ws = next(w["id"] for w in me["workspaces"] if w["slug"] == TEAM_SLUG)
    boards_and_deconfliction(lee, ws)
    inv, card, ev = paste_tag_and_event(lee, ws)
    adjacency(lee, inv)
    ttp = submit_ttp_report(lee, inv, card, ev)
    ian, _ = session(base, "ian@demo.test")
    vid = fusion(ian, ttp)
    mara, _ = session(base, "mara@demo.test")
    management(mara, ian, inv, vid)
    actor_replay(mara)
    systems_and_chart(lee, ws)
    coach(lee, inv)
    cop(ian, lee, ws)
    print("SMOKE OK")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_BASE)
