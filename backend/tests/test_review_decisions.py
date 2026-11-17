"""The product's decisions on the review pipeline (SPEC 2.6 and 2.7): what the team is told when the
Intel cell holds a report or the Intel lead's version check changes the board, what withdrawing an
accepted report does to its version, who withdraws a version-check waiver, and which steps are
audited."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import new_board, outbox, prepare_version, to_management
from small_org import SmallOrg

MANAGEMENT_TEXT = "A workstation was talking to an outside server; it is contained."
DESCRIPTION = "A finance workstation contacted an outside server."


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _cards(org: SmallOrg, inv: str) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/investigations/{inv}/cards"))


def _report(org: SmallOrg, ttp: str) -> Any:
    return org.lead.ok("get", f"/v1/ttp-reports/{ttp}")


def _audit(org: SmallOrg, action: str, target_id: str) -> list[Any]:
    return list(org.admin.ok("get", "/v1/admin/audit", params={"action": action, "target_id": target_id}))


def _submitted(org: SmallOrg) -> Any:
    """A complete board whose report the team submitted to the Intel cell."""
    board = new_board(org.lead, org.ws_id)
    org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")
    return board


def _accepted(org: SmallOrg, ttp: str, note: str = "Initial report.") -> Any:
    version = to_management(org.lead, org.intel_lead, ttp, note=note)
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")
    return version


def _version_state(org: SmallOrg, version_id: str) -> Any:
    return org.intel_lead.ok("get", f"/v1/versions/{version_id}")


# ---- the version check tells the team what it changed on the board (SPEC 2.6) -----------------


def test_a_version_check_save_tells_the_team_in_one_card_what_it_changed(org):
    board = _submitted(org)
    ttp, event, evidence = board["ttp"], board["event"], board["evidence"]
    before = len(_cards(org, board["id"]))

    org.intel_lead.ok(
        "put",
        f"/v1/intel/ttp-reports/{ttp['id']}/version-draft",
        json={
            "management_text": MANAGEMENT_TEXT,
            "change_note": "Initial report.",
            "events": [{"id": event["id"], "description_management": DESCRIPTION}],
            "evidence": [{"id": evidence["id"], "management_visible": True}],
        },
    )

    cards = _cards(org, board["id"])
    assert len(cards) == before + 1
    card = cards[-1]
    assert (card["kind"], card["meta"]["type"], card["ttp_report_id"]) == ("system", "version_check", ttp["id"])
    assert card["body"] == (
        f"Other Intel (Intel cell lead) changed what Management sees of {ttp['key']}, in the version check:\n\n"
        "- the text for Management\n"
        "- the description for Management of the connection event at 2026-09-20 10:00 UTC\n"
        '- evidence "proxy log": released to Management'
    )


@pytest.mark.parametrize(
    "body",
    [{"tlp": "GREEN", "change_note": "Initial report."}, {"events": [], "evidence": []}],
    ids=["draft-only", "nothing"],
)
def test_a_save_that_leaves_the_teams_data_as_it_was_posts_no_card(org, body):
    board = _submitted(org)
    prepare_version(org.intel_lead, board["ttp"]["id"])
    before = _cards(org, board["id"])

    org.intel_lead.ok("put", f"/v1/intel/ttp-reports/{board['ttp']['id']}/version-draft", json=body)

    assert _cards(org, board["id"]) == before


def test_saving_the_same_text_again_posts_no_second_card(org):
    board = _submitted(org)
    url = f"/v1/intel/ttp-reports/{board['ttp']['id']}/version-draft"
    org.intel_lead.ok("put", url, json={"management_text": MANAGEMENT_TEXT})
    before = _cards(org, board["id"])

    org.intel_lead.ok("put", url, json={"management_text": MANAGEMENT_TEXT})

    assert _cards(org, board["id"]) == before


def test_withholding_evidence_says_so_and_a_closed_board_records_it(org):
    board = _submitted(org)
    url = f"/v1/intel/ttp-reports/{board['ttp']['id']}/version-draft"
    org.intel_lead.ok("put", url, json={"evidence": [{"id": board["evidence"]["id"], "management_visible": True}]})
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close", json={"reason": "Contained"})

    org.intel_lead.ok("put", url, json={"evidence": [{"id": board["evidence"]["id"], "management_visible": False}]})

    card = _cards(org, board["id"])[-1]
    assert card["body"].endswith('- evidence "proxy log": withheld from Management')
    assert org.lead.ok("get", f"/v1/investigations/{board['id']}")["investigation"]["raw_status"] == "closed"


# ---- holding a report (SPEC 2.6) ------------------------------------------------------------------


def test_holding_a_report_tells_the_team_with_a_card_but_not_the_note(db, org):
    board = _submitted(org)
    ttp = board["ttp"]
    events_before = len(outbox(db))

    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp['id']}/hold", json={"held": True, "note": "Wait for T7"})

    card = _cards(org, board["id"])[-1]
    assert (card["kind"], card["meta"]["status"], card["ttp_report_id"]) == ("system", "held", ttp["id"])
    assert card["body"] == f"{ttp['key']} is on hold with Intel cell; it stays under review."
    assert len(outbox(db)) == events_before  # no webhook


def test_holding_a_held_report_again_or_releasing_it_posts_no_card(org):
    board = _submitted(org)
    url = f"/v1/intel/ttp-reports/{board['ttp']['id']}/hold"
    org.intel_lead.ok("post", url, json={"held": True})
    before = _cards(org, board["id"])

    org.intel_lead.ok("post", url, json={"held": True, "note": "Still waiting"})
    org.intel_lead.ok("post", url, json={"held": False})

    assert _cards(org, board["id"]) == before


# ---- withdrawing an accepted report recalls its version (SPEC 2.6) ------------------------------


def test_withdrawing_an_accepted_report_recalls_its_version(db, org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    version = _accepted(org, ttp)

    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/withdraw", json={"reason": "Duplicate of BLUE1-T9"})

    report, recalled = _report(org, ttp), _version_state(org, version["id"])
    assert (report["raw_status"], report["current_version"]) == ("withdrawn", None)
    assert (recalled["state"], recalled["recall_reason"]) == ("recalled", "Duplicate of BLUE1-T9")
    [event] = [o.payload for o in outbox(db, "version.recalled")]
    assert (event["version"]["id"], event["reason"]) == (version["id"], "Duplicate of BLUE1-T9")
    assert version["id"] not in {v["id"] for v in org.mgmt.ok("get", "/v1/management/versions?state=accepted")}
    assert [e["action"] for e in _audit(org, "version.recalled", version["id"])] == ["version.recalled"]


def test_withdrawing_falls_back_to_the_last_other_accepted_version(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    _accepted(org, ttp)
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/reopen")
    v2 = _accepted(org, ttp, note="Second.")

    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/withdraw", json={"reason": "Duplicate"})

    assert _version_state(org, v2["id"])["state"] == "recalled"
    assert _report(org, ttp)["current_version"]["number"] == 1


def test_withdrawing_a_report_returned_for_an_update_recalls_its_accepted_version(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    version = _accepted(org, ttp)
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/request-update", json={"feedback": "Which host?"})

    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/withdraw", json={"reason": "Duplicate"})

    assert _version_state(org, version["id"])["state"] == "recalled"


def test_withdrawing_a_report_with_no_accepted_version_recalls_nothing(db, org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]

    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/withdraw", json={"reason": "Duplicate"})

    assert not outbox(db, "version.recalled")


# ---- waivers, claims and the audit log (SPEC 2.7, 4.21) -----------------------------------------


def _waived_version_item(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    """A submitted report whose version-check item (an event without a description for Management)
    the Intel lead waived: the report's id and the item."""
    ttp = _submitted(org)["ttp"]["id"]
    draft = org.intel_lead.ok(
        "put",
        f"/v1/intel/ttp-reports/{ttp}/version-draft",
        json={"management_text": MANAGEMENT_TEXT, "change_note": "Initial report.", "tlp": "AMBER"},
    )
    item = next(g for g in draft["check"] if g["waivable"] and g["id"])
    org.intel_lead.ok("post", f"/v1/ttp-reports/{ttp}/gaps/{item['id']}/waive", json={"reason": "Self-evident"})
    return ttp, item


def test_only_the_intel_lead_withdraws_a_version_check_waiver(org):
    ttp, item = _waived_version_item(org)
    url = f"/v1/ttp-reports/{ttp}/gaps/{item['id']}/waive"

    refused = org.lead.delete(url)
    org.intel_lead.ok("delete", url)

    assert (refused.status_code, refused.json()["detail"]) == (
        403,
        "Only the Intel lead can withdraw a waiver of a version-check item",
    )
    stored = org.intel_lead.ok("get", f"/v1/ttp-reports/{ttp}/gaps")
    assert next(g for g in stored if g["id"] == item["id"])["waived"] is False


def test_withdrawing_a_version_check_waiver_is_audited(org):
    ttp, item = _waived_version_item(org)

    org.intel_lead.ok("delete", f"/v1/ttp-reports/{ttp}/gaps/{item['id']}/waive")

    [entry] = _audit(org, "gap.unwaived", ttp)
    assert (entry["detail"]["gap"], entry["actor_id"]) == (item["code"], org.intel_lead.me["user"]["id"])


def test_a_claim_is_audited_once(org):
    ttp = _submitted(org)["ttp"]["id"]
    url = f"/v1/intel/ttp-reports/{ttp}/claim"

    org.intel_lead.ok("post", url)
    org.intel_lead.ok("post", url)  # already claimed: a no-op, and nothing is recorded

    assert [e["action"] for e in _audit(org, "ttp_report.claimed", ttp)] == ["ttp_report.claimed"]


# ---- kept as built (SPEC 2.8) --------------------------------------------------------------------


def test_after_v1_the_version_checks_tlp_wins_over_the_intel_zones(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    _accepted(org, ttp)  # v1 at AMBER, set in the version check
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/reopen")
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    org.intel_lead.ok("patch", f"/v1/intel/ttp-reports/{ttp}", json={"tlp": "GREEN"})

    org.intel_lead.ok("put", f"/v1/intel/ttp-reports/{ttp}/version-draft", json={"change_note": "Second."})
    v2 = org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")["version"]

    assert v2["tlp"] == "AMBER"
