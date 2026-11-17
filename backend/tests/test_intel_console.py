"""The Intel console's review screens: the version check (a read computes it, only the lead's
save or forward stores it, and it says where a forward goes), the Intel zone's attribution
rules, who waived what, and the Overview counts matching the screens they open."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from sqlalchemy import func, select

from bluemeld.reports.models import ReviewGap

from helpers import fill_beacon_report, new_board, to_management

if TYPE_CHECKING:
    from conftest import UserClient


def _actor(c: UserClient, name: str) -> Any:
    return next(a for a in c.ok("get", "/v1/threat-actors") if a["name"].startswith(name))


def _version_gap_rows(db, ttp_id: str) -> int:
    db.expire_all()
    return (
        db.scalar(
            select(func.count())
            .select_from(ReviewGap)
            .where(ReviewGap.ttp_report_id == ttp_id, ReviewGap.source == "version")
        )
        or 0
    )


def test_reading_the_version_check_writes_no_gap_rows(demo, db, client_for):
    """Defect 70: an analyst (or anyone) loading the version check stores nothing; the lead's
    save stores the items, and a stored waiver shows on the next read with its id."""
    lee, ivy, ian = client_for("lee"), client_for("ivy"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")

    for reader in (ivy, ian):
        draft = reader.ok("get", f"/v1/intel/ttp-reports/{tid}/version-draft")
        assert {"v_management_text", "v_change_note", "v_event_mgmt_desc"} <= {g["code"] for g in draft["check"]}
        assert all(g["id"] is None for g in draft["check"]) and draft["blocking"] == len(draft["check"])
    assert _version_gap_rows(db, tid) == 0

    # analysts never save; the lead's save stores the items it still finds
    assert ivy.put(f"/v1/intel/ttp-reports/{tid}/version-draft", json={"change_note": "x"}).status_code == 403
    saved = ian.ok(
        "put",
        f"/v1/intel/ttp-reports/{tid}/version-draft",
        json={
            "tlp": "AMBER",
            "change_note": "Initial report.",
            "management_text": "A workstation talked to an outside server.",
        },
    )
    gap = next(g for g in saved["check"] if g["code"] == "v_event_mgmt_desc")
    assert gap["id"] and _version_gap_rows(db, tid) == len(saved["check"])
    ian.ok("post", f"/v1/ttp-reports/{tid}/gaps/{gap['id']}/waive", json={"reason": "Management reads the report text"})

    rows = _version_gap_rows(db, tid)
    again = ivy.ok("get", f"/v1/intel/ttp-reports/{tid}/version-draft")
    seen = next(g for g in again["check"] if g["code"] == "v_event_mgmt_desc")
    assert seen["id"] == gap["id"] and seen["waived"] and seen["waiver_reason"] == "Management reads the report text"
    assert again["blocking"] == 0 and _version_gap_rows(db, tid) == rows
    assert ian.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")["version"]["number"] == 1


def test_version_check_lists_each_open_item_once(demo, db, client_for):
    """New C: items stored twice (two requests that once stored the check at the same time) are
    listed once, items the save satisfied are not listed, and the badge count matches the list."""
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    for code, text in (("v_management_text", "The management text is empty."), ("v_tlp", "Set the TLP marking.")):
        for _ in range(2):
            db.add(ReviewGap(ttp_report_id=tid, source="version", code=code, text=text, blocking=True))
    db.commit()

    for draft in (
        ian.ok("get", f"/v1/intel/ttp-reports/{tid}/version-draft"),
        ian.ok(
            "put",
            f"/v1/intel/ttp-reports/{tid}/version-draft",
            json={"management_text": "A workstation talked to an outside server.", "change_note": "Initial report."},
        ),
    ):
        codes = [(g["code"], g["target_id"]) for g in draft["check"]]
        assert len(codes) == len(set(codes))
        assert draft["blocking"] == len([g for g in draft["check"] if not g["waived"]])
    assert {g["code"] for g in draft["check"]} >= {"v_tlp"} and "v_management_text" not in {
        g["code"] for g in draft["check"]
    }
    db.expire_all()
    still_open = db.scalars(
        select(ReviewGap.code).where(
            ReviewGap.ttp_report_id == tid, ReviewGap.source == "version", ReviewGap.open.is_(True)
        )
    ).all()
    assert sorted(still_open).count("v_tlp") == 1 and "v_management_text" not in still_open
    assert ian.ok("get", f"/v1/intel/ttp-reports/{tid}/version-draft")["check"] == draft["check"]


def test_version_check_says_where_a_forward_goes(demo, client_for):
    """Defect 34: into Management a forward creates the version; into an external stage it
    creates none."""
    admin, lee, ian = client_for("admin"), client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    draft = ian.ok("get", f"/v1/intel/ttp-reports/{tid}/version-draft")
    assert draft["creates_version"] is True and draft["next_stage"]["owner_role"] == "management"

    svc = admin.ok(
        "post", "/v1/admin/api-clients", json={"name": "scoring app", "scopes": ["reports:read", "reports:review"]}
    )
    stages = [
        {"key": "intel", "kind": "internal", "owner_role": "intel"},
        {"key": "judging", "kind": "external", "label": "Judging", "service_client_id": svc["client_id"]},
        {"key": "management", "kind": "internal", "owner_role": "management", "may_approve_actions": True},
    ]
    admin.ok("put", "/v1/admin/pipeline", json={"stages": stages})
    draft = ian.ok("get", f"/v1/intel/ttp-reports/{tid}/version-draft")
    assert draft["creates_version"] is False
    assert draft["next_stage"]["kind"] == "external" and draft["next_stage"]["label"] == "Judging"
    out = ian.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    assert out["version"] is None and out["ttp_report"]["raw_status"] == "external_review"


def test_intel_attributes_only_to_catalog_actors(demo, client_for):
    """Defect 71: the Final actor refuses a team proposal with the same message as Re-attribute;
    once curated, it is accepted."""
    lee, ivy = client_for("lee"), client_for("ivy")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    sprayer = _actor(ivy, "VPN sprayer")  # proposed by Blue team 1, not curated
    assert sprayer["curation"] == "proposed"

    patched = ivy.patch(f"/v1/intel/ttp-reports/{tid}", json={"threat_actor_id": sprayer["id"]})
    moved = ivy.post(
        "/v1/intel/ttp-reports/reattribute",
        json={"ttp_report_ids": [tid], "threat_actor_id": sprayer["id"], "rationale": "Same VPN source ranges."},
    )
    assert patched.status_code == moved.status_code == 409
    assert (
        patched.json()["detail"]
        == moved.json()["detail"]
        == f"{sprayer['name']} is a team proposal: curate it before moving reports to it"
    )

    ivy.ok("patch", f"/v1/threat-actors/{sprayer['id']}", json={"curation": "curated"})
    t = ivy.ok("patch", f"/v1/intel/ttp-reports/{tid}", json={"threat_actor_id": sprayer["id"]})
    assert t["threat_actor"]["id"] == sprayer["id"] and t["attribution_by_role"] == "intel"
    # the default actor stays a valid choice ("we no longer know who this is")
    assert (
        ivy.ok("patch", f"/v1/intel/ttp-reports/{tid}", json={"threat_actor_id": _actor(ivy, "Unknown actor")["id"]})[
            "threat_actor"
        ]["name"]
        == "Unknown actor"
    )


def test_actor_changes_while_management_has_the_report_go_through_reattribute(demo, client_for):
    """Defect 71: the lead cannot change the actor in place while Management has the report
    (pending or accepted); the error points to Re-attribute, which makes a new version."""
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    v1 = to_management(lee, ian, tid)
    finch = ian.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "cluster"})

    for body in ({"threat_actor_id": finch["id"]}, {"attribution_confidence": "confirmed"}):
        r = ian.patch(f"/v1/intel/ttp-reports/{tid}", json=body)
        assert r.status_code == 409 and "Re-attribute" in r.json()["detail"]
    # the rest of the lead's zone stays editable while Management decides
    assert ian.ok(
        "patch", f"/v1/intel/ttp-reports/{tid}", json={"intel_assessment": "Consistent with the cluster's C2."}
    )["intel_assessment"].startswith("Consistent")

    mara.ok("post", f"/v1/management/versions/{v1['id']}/accept")
    r = ian.patch(f"/v1/intel/ttp-reports/{tid}", json={"threat_actor_id": finch["id"]})
    assert r.status_code == 409 and "Re-attribute" in r.json()["detail"]
    out = ian.ok(
        "post",
        "/v1/intel/ttp-reports/reattribute",
        json={"ttp_report_ids": [tid], "threat_actor_id": finch["id"], "rationale": "Different infrastructure."},
    )
    assert out["results"][0]["outcome"] == "new_version" and out["results"][0]["version"]["number"] == 2


def test_waivers_say_who_waived_them_and_at_which_stage(demo, client_for):
    """Defect 31: the Intel zone tells the team's waivers at submit from the Intel lead's
    version-check waivers."""
    lee, ivy, ian = client_for("lee"), client_for("ivy"), client_for("ian")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = lee.ok("post", f"/v1/investigations/{b['id']}/ttp-reports", json={"event_ids": [b["event"]["id"]]})["id"]
    fill_beacon_report(lee, tid)
    for g in lee.post(f"/v1/ttp-reports/{tid}/submit").json()["detail"]["gaps"]:
        lee.ok("post", f"/v1/ttp-reports/{tid}/gaps/{g['id']}/waive", json={"reason": "NetFlow only"})
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    saved = ian.ok(
        "put", f"/v1/intel/ttp-reports/{tid}/version-draft", json={"tlp": "AMBER", "change_note": "Initial report."}
    )
    vgap = next(g for g in saved["check"] if g["waivable"])
    ian.ok("post", f"/v1/ttp-reports/{tid}/gaps/{vgap['id']}/waive", json={"reason": "Accepted for this version"})

    waived = [g for g in ivy.ok("get", f"/v1/ttp-reports/{tid}")["stored_gaps"] if g["waived"]]
    team = [g for g in waived if g["source"] != "version"]
    lead = [g for g in waived if g["source"] == "version"]
    assert team and {g["waived_by_name"] for g in team} == {demo["users"]["lee"].display_name}
    assert [g["waived_by_name"] for g in lead] == [demo["users"]["ian"].display_name]
    # the queue's "n waived" counts the team's waivers at submit only
    row = next(r for r in ivy.ok("get", "/v1/intel/queue") if r["id"] == tid)
    assert row["waived_gaps"] == len(team)


def test_overview_counts_match_the_screens_they_open(demo, client_for):
    """Defect 37: "waiting for review" is the Queue's Waiting filter (held reports apart), and
    "Open investigations" is the Investigations page's Open filter (open and draft boards)."""
    ivy = client_for("ivy")

    def waiting_in_queue() -> int:
        return len(
            [
                r
                for r in ivy.ok("get", "/v1/intel/queue")
                if r["status"] in {"submitted", "intel_review"} and not r["held"]
            ]
        )

    ov = ivy.ok("get", "/v1/intel/overview")
    assert ov["waiting_for_review"] == waiting_in_queue() and ov["held"] == 0
    tid = next(r["id"] for r in ivy.ok("get", "/v1/intel/queue") if r["status"] == "intel_review")
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/hold", json={"held": True})
    held = ivy.ok("get", "/v1/intel/overview")
    assert held["waiting_for_review"] == ov["waiting_for_review"] - 1 == waiting_in_queue() and held["held"] == 1

    lee = client_for("lee")
    lee.ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/investigations", json={"title": "Another lead to chase"})
    assert ivy.ok("get", "/v1/intel/overview")["open_investigations"] == len(
        ivy.ok("get", "/v1/intel/investigations?status=open,draft")
    )


# ---- version-check items (SPEC 2.7, 3.2) --------------------------------------------------------


def _version_items(lee: UserClient, ian: UserClient, ttp_id: str) -> dict[str, Any]:
    """Submit the report, and have the Intel lead save a version check that leaves items open."""
    lee.ok("post", f"/v1/ttp-reports/{ttp_id}/submit")
    saved = ian.ok("put", f"/v1/intel/ttp-reports/{ttp_id}/version-draft", json={"change_note": ""})
    return {g["code"]: g for g in saved["check"]}


def test_the_management_text_tlp_and_change_note_items_cannot_be_waived(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    gap = _version_items(lee, ian, tid)["v_change_note"]

    r = ian.post(f"/v1/ttp-reports/{tid}/gaps/{gap['id']}/waive", json={"reason": "Not needed"})

    assert (r.status_code, r.json()["detail"]) == (422, "This item cannot be waived")


def test_an_analyst_does_not_waive_a_version_check_item(demo, client_for):
    lee, ian, ivy = client_for("lee"), client_for("ian"), client_for("ivy")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    gap = _version_items(lee, ian, tid)["v_event_mgmt_desc"]

    r = ivy.post(f"/v1/ttp-reports/{tid}/gaps/{gap['id']}/waive", json={"reason": "Not needed"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the Intel lead can waive version-check items")


def test_an_unvetted_candidate_is_a_waivable_version_check_item(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.74")
    address = next(
        o for o in lee.ok("get", f"/v1/investigations/{board['id']}/observables") if o["value"] == "198.51.100.74"
    )
    lee.ok("post", f"/v1/observables/{address['id']}/ioc", json={"action": "flag"})
    lee.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")

    check = ian.ok("get", f"/v1/intel/ttp-reports/{board['ttp']['id']}/version-draft")["check"]

    [item] = [g for g in check if g["code"] == "v_ioc_candidate"]
    assert (item["blocking"], item["waivable"]) == (True, True)
    assert item["text"].startswith("IOC candidate 198.51.100.74 is not vetted yet")
