"""A card's edit history (SPEC 2.2, 4.10): one earlier text per editing session, never one per
autosave; the lock its author takes when posting it; a deleted card's history; and what tombstoning
and merging do to it. Who reads and forgets it is in `test_card_history_readers.py`; the retention
sweep and the organization export are tested with the rest of their tables
(`test_worker_housekeeping.py`, `test_org_export.py`)."""

from __future__ import annotations

from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from card_history_kit import EDITED, NOT_FOUND, POSTED, board, earlier, edited, listed, posted, session
from sqlalchemy import select

from bluemeld.boards import card_locks, cards
from bluemeld.boards.models import CardRevision
from bluemeld.boards.routes import cards as card_routes
from bluemeld.db import utcnow

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg

EDITOR = "Other Investigator"  # the lead's name in the small organization


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def ann(org: SmallOrg) -> UserClient:
    """An investigator (not a lead) of the team."""
    return org.person("ann@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """The time the card routes see; move it with `clock.at += ...`."""
    held = SimpleNamespace(at=utcnow())
    for module in (cards, card_locks, card_routes):
        monkeypatch.setattr(module, "utcnow", lambda: held.at)
    return held


@pytest.fixture
def live_management(org: SmallOrg) -> UserClient:
    """Management, in an organization that lets it read every board live (SPEC 3.12)."""
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"management_view": "live"}})
    return org.mgmt


def _post_unfinished(c: UserClient, inv: str, body: str = POSTED) -> str:
    """A card posted from the composer and not finished yet: its author still holds the lock taken
    when posting it; its id."""
    return str(c.ok("post", f"/v1/investigations/{inv}/cards", json={"body": body})["id"])


# ---- one earlier text per editing session ----------------------------------------------------


def test_the_autosaves_of_one_editing_session_keep_one_earlier_text(org):
    card_id = posted(org.lead, board(org))

    session(org.lead, card_id, "Beacon every", "Beacon every 60s", EDITED)

    history = org.lead.ok("get", f"/v1/cards/{card_id}/revisions")
    assert ([r["body"] for r in history["revisions"]], history["body"]) == ([POSTED], EDITED)


def test_each_editing_session_keeps_the_text_it_started_from_newest_first(org):
    card_id = posted(org.lead, board(org))
    session(org.lead, card_id, "Beacon every 60s", EDITED)

    session(org.lead, card_id, "Beacon every 60s from WKS-OPS-11 and WKS-OPS-12")

    assert earlier(org.lead, card_id) == [EDITED, POSTED]


@pytest.mark.parametrize(("later", "kept"), [(29, [POSTED]), (30, ["Beacon every 60s", POSTED])])
def test_an_edit_after_the_lock_has_lapsed_begins_a_new_session(org, clock, later, kept):
    card_id = posted(org.lead, board(org))
    org.lead.ok("post", f"/v1/cards/{card_id}/lock")
    org.lead.ok("patch", f"/v1/cards/{card_id}", json={"body": "Beacon every 60s"})
    clock.at += timedelta(seconds=later)

    org.lead.ok("patch", f"/v1/cards/{card_id}", json={"body": EDITED})

    assert earlier(org.lead, card_id) == kept


def test_edits_without_a_lock_call_are_a_session_of_their_own(org):
    card_id = posted(org.lead, board(org))

    for text in ("Beacon every 60s", EDITED):
        org.lead.ok("patch", f"/v1/cards/{card_id}", json={"body": text})

    assert earlier(org.lead, card_id) == [POSTED]


def test_saving_the_same_text_keeps_nothing(org):
    card_id = posted(org.lead, board(org))

    session(org.lead, card_id, POSTED)

    assert earlier(org.lead, card_id) == []


def test_a_change_after_saving_the_same_text_keeps_the_text_the_session_started_from(org):
    card_id = posted(org.lead, board(org))

    session(org.lead, card_id, POSTED, EDITED)

    assert earlier(org.lead, card_id) == [POSTED]


def test_the_intel_cells_own_card_keeps_its_earlier_text_too(org):
    inv = board(org)
    card_id = org.intel_lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": POSTED})["id"]

    session(org.intel_lead, card_id, EDITED)

    assert earlier(org.lead, card_id) == [POSTED]


def test_editing_a_hypothesis_card_keeps_its_earlier_text_and_changes_the_hypothesis(org):
    inv = board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/hypotheses", json={"text": "C2 over HTTPS"})
    card_id = next(c["id"] for c in org.lead.ok("get", f"/v1/investigations/{inv}/cards") if c["kind"] == "hypothesis")

    session(org.lead, card_id, "C2 over DNS")

    hypotheses = [h["text"] for h in org.lead.ok("get", f"/v1/investigations/{inv}/hypotheses")]
    assert (earlier(org.lead, card_id), hypotheses) == (["C2 over HTTPS"], ["C2 over DNS"])


def test_pins_and_tags_keep_no_earlier_text(org, ann):
    card_id = posted(org.lead, board(org))
    ann.ok("post", f"/v1/cards/{card_id}/lock")

    ann.ok("patch", f"/v1/cards/{card_id}", json={"pinned": True, "tags": ["c2"]})

    assert earlier(org.lead, card_id) == []


def test_the_card_counts_its_earlier_texts_and_the_history_names_who_edited_and_when(org):
    inv = board(org)
    card_id = posted(org.lead, inv)
    before = utcnow()
    session(org.lead, card_id, EDITED)
    session(org.lead, card_id, "Beacon every 60s from WKS-OPS-11 and WKS-OPS-12")

    shown = listed(org.lead, inv, card_id)
    newest = org.lead.ok("get", f"/v1/cards/{card_id}/revisions")["revisions"][0]
    assert shown["revision_count"] == 2
    assert (newest["edited_by"], newest["edited_by_name"]) == (shown["author_id"], EDITOR)
    assert newest["edited_at"].endswith("Z") and datetime.fromisoformat(newest["edited_at"]) >= before


# ---- the lock taken when posting a card ------------------------------------------------------


def test_the_composers_autosaves_write_a_new_card_and_are_not_edits(org):
    inv = board(org)
    card_id = _post_unfinished(org.lead, inv, "Beacon")

    for text in ("Beacon every", POSTED):
        org.lead.ok("patch", f"/v1/cards/{card_id}", json={"body": text})
    org.lead.ok("delete", f"/v1/cards/{card_id}/lock")

    assert (earlier(org.lead, card_id), listed(org.lead, inv, card_id)["revision_count"]) == ([], 0)


def test_the_composer_keeping_its_lock_while_it_writes_keeps_no_earlier_text(org):
    card_id = _post_unfinished(org.lead, board(org), "Beacon")

    org.lead.ok("post", f"/v1/cards/{card_id}/lock", json={"writing": True})
    org.lead.ok("patch", f"/v1/cards/{card_id}", json={"body": POSTED})

    assert earlier(org.lead, card_id) == []


def test_an_edit_while_the_lock_taken_when_posting_is_still_held_keeps_the_posted_text(org):
    """A card posted whole and never let go (a comment on a TTP report, or a composer whose release
    failed), then opened in the editor within 30 s: the editor's lock call renews the lock taken when
    posting, and still begins an editing session."""
    card_id = _post_unfinished(org.lead, board(org))

    session(org.lead, card_id, EDITED)

    assert earlier(org.lead, card_id) == [POSTED]


def test_keeping_a_lapsed_posting_lock_begins_an_editing_session(org, clock):
    card_id = _post_unfinished(org.lead, board(org))
    clock.at += timedelta(seconds=30)

    org.lead.ok("post", f"/v1/cards/{card_id}/lock", json={"writing": True})
    org.lead.ok("patch", f"/v1/cards/{card_id}", json={"body": EDITED})

    assert earlier(org.lead, card_id) == [POSTED]


# ---- a deleted card, tombstoned evidence, a merge --------------------------------------------


def test_a_deleted_card_keeps_its_history_for_the_boards_readers(org, ann):
    card_id = edited(org)

    org.lead.ok("delete", f"/v1/cards/{card_id}")

    history = ann.ok("get", f"/v1/cards/{card_id}/revisions")
    assert ([r["body"] for r in history["revisions"]], history["body"]) == ([POSTED], EDITED)
    assert history["deleted_at"] is not None


def test_management_does_not_find_a_deleted_cards_history(org, live_management):
    card_id = edited(org)
    org.lead.ok("delete", f"/v1/cards/{card_id}")

    r = live_management.get(f"/v1/cards/{card_id}/revisions")

    assert (r.status_code, r.json()["detail"]) == NOT_FOUND


def test_tombstoning_a_cards_evidence_forgets_its_earlier_texts(org):
    inv = board(org)
    card_id = edited(org, inv)
    ev = org.lead.ok("post", f"/v1/cards/{card_id}/promote-evidence", json={"caption": "proxy note"})

    org.lead.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "Personal data"})

    history = org.lead.ok("get", f"/v1/cards/{card_id}/revisions")
    assert (history["revisions"], history["body"], listed(org.lead, inv, card_id)["revision_count"]) == ([], "", 0)


def test_a_cards_history_moves_with_it_when_its_board_is_merged(org, db):
    duplicate = board(org)
    survivor = str(new_board(org.lead, org.ws_id, title="Second sighting", complete=False)["id"])
    card_id = edited(org, duplicate)

    org.lead.ok("post", f"/v1/investigations/{duplicate}/merge", json={"into_id": survivor})

    boards = db.scalars(select(CardRevision.investigation_id).where(CardRevision.card_id == card_id)).all()
    assert (boards, earlier(org.lead, card_id)) == ([survivor], [POSTED])
