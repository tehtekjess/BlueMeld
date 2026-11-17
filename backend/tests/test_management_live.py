"""Management's live view of a board (SPEC 11, "Live investigation"): what its cards carry. Raw
evidence text never reaches Management there; an image or file card carries its evidence once that
evidence is released (vetted, management-visible, not tombstoned)."""

from __future__ import annotations

import io
import json
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.boards.models import Evidence, EvidenceKind

from conftest import UserClient, inv_by_prefix
from helpers import new_board, prepare_version
from small_org import SmallOrg
from upgrade import demo_from

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _upload(c: UserClient, inv_id: str, name: str, mime: str, data: bytes = PNG) -> Any:
    files = {"file": (name, io.BytesIO(data), mime)}
    return c.ok("post", f"/v1/investigations/{inv_id}/evidence", files=files, data={"caption": name})


def _forwarded_with_uploads(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    """A board whose report cites a screenshot, a PDF and a second screenshot, of which the Intel
    lead releases the first two before forwarding it to Management. Returns the board's id and the
    uploads (`{evidence, card}`) by file name."""
    board = new_board(org.lead, org.ws_id)
    ttp = board["ttp"]["id"]
    uploads = {
        name: _upload(org.lead, board["id"], name, mime)
        for name, mime in (("shot.png", "image/png"), ("memo.pdf", "application/pdf"), ("kept.png", "image/png"))
    }
    for up in uploads.values():
        org.lead.ok("post", f"/v1/ttp-reports/{ttp}/evidence", json={"id": up["evidence"]["id"]})
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    prepare_version(org.intel_lead, ttp)
    released = [{"id": uploads[n]["evidence"]["id"], "management_visible": True} for n in ("shot.png", "memo.pdf")]
    org.intel_lead.ok("put", f"/v1/intel/ttp-reports/{ttp}/version-draft", json={"evidence": released})
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")
    return board["id"], uploads


def _live_card(live: Any, card_id: str) -> Any:
    return next(c for c in live["cards"] if c["id"] == card_id)


@pytest.mark.regression
def test_a_released_image_or_file_card_carries_its_evidence_on_the_live_board(org):
    """Regression KD-58: Management's live board sent no evidence on any card, so a released
    screenshot did not open and a released file had no download on its card."""
    inv_id, uploads = _forwarded_with_uploads(org)

    live = org.mgmt.ok("get", f"/v1/management/investigations/{inv_id}")

    shot, memo, kept = (uploads[n] for n in ("shot.png", "memo.pdf", "kept.png"))
    assert _live_card(live, shot["card"]["id"])["evidence"]["id"] == shot["evidence"]["id"]
    assert _live_card(live, memo["card"]["id"])["evidence"]["id"] == memo["evidence"]["id"]
    assert _live_card(live, kept["card"]["id"])["evidence"] is None  # vetted but not released
    assert org.mgmt.get(f"/v1/evidence/{shot['evidence']['id']}/download?inline=true").status_code == 200


def test_a_released_image_card_carries_nothing_once_its_evidence_is_tombstoned(org):
    inv_id, uploads = _forwarded_with_uploads(org)
    shot = uploads["shot.png"]
    org.lead.ok("post", f"/v1/evidence/{shot['evidence']['id']}/tombstone", json={"reason": "Personal data"})

    live = org.mgmt.ok("get", f"/v1/management/investigations/{inv_id}")

    assert _live_card(live, shot["card"]["id"])["evidence"] is None


def test_a_card_that_is_text_evidence_carries_no_text_on_the_live_board(demo, db, client_for):
    board = inv_by_prefix(demo, "Finance workstation")
    texts = db.scalars(
        select(Evidence).where(Evidence.investigation_id == board.id, Evidence.kind == EvidenceKind.TEXT)
    ).all()
    assert texts and all(e.raw_text and e.card_id for e in texts), "the demo board pastes its logs as evidence"

    live = client_for("mara").ok("get", f"/v1/management/investigations/{board.id}")

    for e in texts:
        card = _live_card(live, e.card_id)
        assert (card["body"], card["chips"], card["evidence"], card["text_withheld"]) == ("", [], None, True)
    sent = json.dumps(live)
    assert not [e.id for e in texts if e.raw_text and e.raw_text in sent]


def test_a_query_that_is_text_evidence_carries_no_link_to_its_search(demo, client_for):
    lee, board = client_for("lee"), inv_by_prefix(demo, "Finance workstation")
    query = lee.ok("post", f"/v1/investigations/{board.id}/cards", json={"body": "index=proxy", "kind": "query"})
    search = {"span_to": "2026-09-21T16:00:00Z", "link": "https://splunk.example/search?q=index%3Dproxy"}
    lee.ok("patch", f"/v1/cards/{query['id']}", json={"search": search})
    lee.ok("post", f"/v1/cards/{query['id']}/promote-evidence", json={"caption": "the search"})

    live = client_for("mara").ok("get", f"/v1/management/investigations/{board.id}")

    card = _live_card(live, query["id"])
    assert (card["body"], card["text_withheld"]) == ("", True)
    assert card["meta"] == {"span_to": "2026-09-21T16:00:00Z"}


def test_other_cards_keep_their_text_on_the_live_board(demo, client_for):
    board = inv_by_prefix(demo, "Finance workstation")

    live = client_for("mara").ok("get", f"/v1/management/investigations/{board.id}")

    note = next(c for c in live["cards"] if c["kind"] == "note")
    assert note["body"].startswith("IDS alert on WKS-FIN-07") and note["text_withheld"] is False


def test_the_live_board_carries_the_teams_checks_as_the_team_sees_them(demo, client_for):
    lee, board = client_for("lee"), inv_by_prefix(demo, "Finance workstation")
    check = {
        "what": "Looked for upd.exe on the other finance workstations",
        "platform": "CrowdStrike",
        "span_from": "2026-09-14T13:58:40Z",
        "outcome": "could_not_check",
        "reason": "no_telemetry",
    }
    posted = lee.ok("post", f"/v1/investigations/{board.id}/checks", json=check)["id"]

    team = lee.ok("get", f"/v1/investigations/{board.id}/cards")
    live = client_for("mara").ok("get", f"/v1/management/investigations/{board.id}")

    checks = [c for c in team if c["kind"] == "check"]
    assert posted in [c["id"] for c in checks]
    shown = [(c["id"], c["body"], c["meta"], c["text_withheld"]) for c in live["cards"] if c["kind"] == "check"]
    assert shown == [(c["id"], c["body"], c["meta"], False) for c in checks]


@pytest.mark.skipif(demo_from() is not None, reason="an older release seeds the demo before there were checks")
def test_the_demo_board_has_two_checks(demo, client_for):
    board = inv_by_prefix(demo, "Finance workstation")

    team = client_for("lee").ok("get", f"/v1/investigations/{board.id}/cards")

    checks = [c for c in team if c["kind"] == "check"]
    assert [(c["body"], c["meta"]["platform"], c["meta"]["outcome"], c["meta"]["reason"]) for c in checks] == [
        ("Looked for the stage-two download from any other finance workstation", "Splunk", "nothing_found", None),
        ("Looked for the same loader on the payroll servers", "CrowdStrike", "could_not_check", "no_telemetry"),
    ]
    assert (checks[0]["meta"]["span_from"], checks[0]["meta"]["span_to"]) == (
        "2026-09-14T13:58:40Z",
        "2026-09-21T16:58:40Z",
    )
