"""Who reads a card's edit history and who forgets it (SPEC 1.3, 2.2): whoever reads the board reads
it, Management only for a card its live view shows with its text, and only a lead of the team forgets
it, audited."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from card_history_kit import EDITED, NOT_FOUND, POSTED, board, earlier, edited, listed, posted, session

from conftest import UserClient
from small_org import SmallOrg

ONLY_A_LEAD = (403, "Only a lead of the team can forget a card's history")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def ann(org: SmallOrg) -> UserClient:
    """An investigator (not a lead) of the team."""
    return org.person("ann@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def lead(org: SmallOrg) -> UserClient:
    """The team's lead."""
    return org.lead


@pytest.fixture
def intel(org: SmallOrg) -> UserClient:
    """The Intel lead."""
    return org.intel_lead


@pytest.fixture
def live_management(org: SmallOrg) -> UserClient:
    """Management, in an organization that lets it read every board live (SPEC 3.12)."""
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"management_view": "live"}})
    return org.mgmt


@pytest.fixture
def bob(org: SmallOrg) -> UserClient:
    """The lead of another team."""
    second = org.workspace("Second team")
    return org.person("bob@other.test", [{"role": "lead", "workspace_id": second}])


def _as_client(org: SmallOrg, scopes: list[str], workspace_ids: list[str], card_id: str) -> Any:
    """GET the card's history as a service account with `scopes` for `workspace_ids` (none: every one)."""
    headers = org.bearer(org.api_client(scopes, workspace_ids=workspace_ids))
    return org.anon.get(f"/v1/cards/{card_id}/revisions", headers=headers)


# ---- who reads it ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "reader",
    [lambda org, ann: ann, lambda org, ann: org.intel_lead],
    ids=["another member of the team", "the Intel lead"],
)
def test_whoever_reads_the_board_reads_a_cards_history(org, ann, reader: Callable[..., UserClient]):
    card_id = edited(org)

    assert earlier(reader(org, ann), card_id) == [POSTED]


def test_gold_reads_the_history_of_a_card_on_a_board_it_reads(org):
    inv = board(org)
    card_id = edited(org, inv)
    org.lead.ok(
        "post", f"/v1/investigations/{inv}/assistance-requests", json={"question": "Can you pull the EDR timeline?"}
    )
    gold = org.person("gold@other.test", [{"role": "gold"}])

    assert earlier(gold, card_id) == [POSTED]


def test_an_executor_without_a_task_on_the_board_does_not_find_a_cards_history(org):
    card_id = edited(org)
    netops = org.person("net@other.test", [], executor_groups=["netops"])

    r = netops.get(f"/v1/cards/{card_id}/revisions")

    assert (r.status_code, r.json()["detail"]) == NOT_FOUND


def test_a_service_account_with_reports_read_reads_a_cards_history(org):
    card_id = edited(org)

    r = _as_client(org, ["reports:read"], [], card_id)

    assert (r.status_code, [rev["body"] for rev in r.json()["revisions"]]) == (200, [POSTED])


def test_a_service_account_for_another_team_does_not_find_a_cards_history(org):
    card_id = edited(org)
    second = org.workspace("Second team")

    r = _as_client(org, ["reports:read"], [second], card_id)

    assert (r.status_code, r.json()["detail"]) == NOT_FOUND


def test_another_team_does_not_find_a_cards_history(org, bob):
    card_id = edited(org)

    r = bob.get(f"/v1/cards/{card_id}/revisions")

    assert (r.status_code, r.json()["detail"]) == NOT_FOUND


def test_management_reads_the_history_of_a_card_on_a_board_it_reads_live(org, live_management):
    card_id = edited(org)

    assert earlier(live_management, card_id) == [POSTED]


def test_management_does_not_find_the_history_of_a_card_on_a_board_it_does_not_read(org):
    card_id = edited(org)  # no report Management received relies on the board

    r = org.mgmt.get(f"/v1/cards/{card_id}/revisions")

    assert (r.status_code, r.json()["detail"]) == NOT_FOUND


def test_management_does_not_find_the_history_of_text_evidence_nor_counts_it(org, live_management):
    inv = board(org)
    card_id = edited(org, inv)
    org.lead.ok("post", f"/v1/cards/{card_id}/promote-evidence", json={"caption": "proxy note"})

    r = live_management.get(f"/v1/cards/{card_id}/revisions")

    live = live_management.ok("get", f"/v1/management/investigations/{inv}")["cards"]
    shown = next(c for c in live if c["id"] == card_id)
    assert (r.status_code, r.json()["detail"]) == NOT_FOUND
    assert (shown["text_withheld"], shown["revision_count"]) == (True, 0)
    assert listed(org.lead, inv, card_id)["revision_count"] == 1


@pytest.mark.parametrize(("reader", "can_forget"), [("lead", True), ("ann", False), ("intel", False)])
def test_the_history_says_whether_the_reader_may_forget_it(org, request, reader, can_forget):
    card_id = edited(org)

    history = request.getfixturevalue(reader).ok("get", f"/v1/cards/{card_id}/revisions")

    assert history["can_forget"] is can_forget


# ---- a lead forgets it -----------------------------------------------------------------------


def test_a_lead_forgets_a_cards_history_and_it_is_audited(org, ann):
    inv = board(org)
    card_id = posted(ann, inv)
    session(ann, card_id, EDITED)

    org.lead.ok("delete", f"/v1/cards/{card_id}/revisions")

    [entry] = org.admin.ok("get", "/v1/admin/audit", params={"action": "card.history_forgotten"})
    assert (earlier(ann, card_id), listed(ann, inv, card_id)["revision_count"]) == ([], 0)
    assert (entry["target_id"], entry["detail"]["revisions"], entry["detail"]["investigation_id"]) == (card_id, 1, inv)


def test_a_lead_forgets_a_deleted_cards_history(org):
    card_id = edited(org)
    org.lead.ok("delete", f"/v1/cards/{card_id}")

    org.lead.ok("delete", f"/v1/cards/{card_id}/revisions")

    assert earlier(org.lead, card_id) == []


@pytest.mark.parametrize("who", ["ann", "intel", "live_management"])
def test_only_a_lead_of_the_team_forgets_a_cards_history(org, request, who):
    card_id = edited(org)

    r = request.getfixturevalue(who).delete(f"/v1/cards/{card_id}/revisions")

    assert ((r.status_code, r.json()["detail"]), earlier(org.lead, card_id)) == (ONLY_A_LEAD, [POSTED])


def test_another_team_does_not_find_a_cards_history_to_forget(org, bob):
    card_id = edited(org)

    r = bob.delete(f"/v1/cards/{card_id}/revisions")

    assert (r.status_code, r.json()["detail"]) == NOT_FOUND


def test_a_cards_history_is_not_forgotten_under_legal_hold(org):
    inv = board(org)
    card_id = edited(org, inv)
    org.lead.ok("put", f"/v1/investigations/{inv}/legal-hold", json={"legal_hold": True})

    r = org.lead.delete(f"/v1/cards/{card_id}/revisions")

    assert (r.status_code, r.json()["detail"]) == (
        409,
        "Legal hold is in effect; the card's history cannot be forgotten",
    )
    assert earlier(org.lead, card_id) == [POSTED]
