"""Management portal regressions: bulk accept with ids it cannot accept, the Management view of
an actor for people who also hold the Intel role, and team-proposed actors that a visible version
is attributed to."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select

from bluemeld.core.models import Membership
from bluemeld.reports.models import Version
from bluemeld.ttp.models import TTPReport

from conftest import (
    UserClient,
    inv_by_prefix,
)
from helpers import prepare_version

BULK_ACCEPT_LIMIT = 200


def _actor(c: UserClient, name: str, url: str = "/v1/threat-actors") -> Any:
    return next(a for a in c.ok("get", url) if a["name"].startswith(name))


def test_bulk_accept_accepts_the_valid_ids_and_reports_the_rest(demo, db, client_for):
    """Regression (defect 12): one unknown or invisible id made the whole call 404."""
    mara, casey = client_for("mara"), client_for("casey")
    red = db.scalar(select(Version).where(Version.investigation_id == inv_by_prefix(demo, "Kerberoasting").id))
    assert red.tlp == "RED" and red.state == "pending"  # above Mara's AMBER clearance
    ok_id = next(v["id"] for v in mara.ok("get", "/v1/management/versions") if v["can_decide"])
    out = mara.ok("post", "/v1/management/versions/accept", json={"version_ids": [ok_id, "ver_unknown", red.id, ok_id]})
    assert out["accepted"] == [ok_id]
    # unknown and invisible read the same, so existence does not leak
    assert out["skipped"] == [
        {"id": "ver_unknown", "reason": "The version was not found"},
        {"id": red.id, "reason": "The version was not found"},
    ]
    assert casey.ok("get", f"/v1/management/versions/{red.id}")["state"] == "pending"
    assert mara.ok("get", f"/v1/management/versions/{ok_id}")["state"] == "accepted"


def test_bulk_accept_reads_at_most_200_ids(demo, client_for):
    ids = [f"ver_unknown_{n:03}" for n in range(BULK_ACCEPT_LIMIT + 1)]

    out = client_for("mara").ok("post", "/v1/management/versions/accept", json={"version_ids": ids})

    assert (out["accepted"], [s["id"] for s in out["skipped"]]) == ([], ids[:BULK_ACCEPT_LIMIT])


def test_intel_and_management_user_gets_the_management_view_of_an_actor(demo, db, client_for):
    """Regression (defect 17): with both roles the Management actor page got the Intel shape, so its
    Reports list was empty and its replay disabled."""
    ivy, casey = client_for("ivy"), client_for("casey")  # both cleared for RED
    db.add(Membership(user_id=demo["users"]["ivy"].id, org_id=demo["org"].id, role="management"))
    db.commit()
    spider = _actor(ivy, "INVOICE SPIDER")
    intel = ivy.ok("get", f"/v1/threat-actors/{spider['id']}")
    assert "ttp_reports" in intel and "versions" not in intel  # the Intel bundle keeps the Intel shape
    mine = ivy.ok("get", f"/v1/threat-actors/{spider['id']}?view=management")
    theirs = casey.ok("get", f"/v1/threat-actors/{spider['id']}")
    assert "ttp_reports" not in mine
    assert sorted(v["id"] for v in mine["versions"]) == sorted(v["id"] for v in theirs["versions"])
    assert {v["state"] for v in mine["versions"]} == {"accepted", "pending"} and mine["summary"] == theirs["summary"]

    def steps(r: Any) -> list[str]:
        return [s["card"]["ttp"]["attack_id"] for e in r["enclaves"] for s in e["keyframes"]["steps"]]

    assert steps(ivy.ok("get", f"/v1/threat-actors/{spider['id']}/replay?view=management")) == steps(
        casey.ok("get", f"/v1/threat-actors/{spider['id']}/replay")
    )
    # the list in the Management bundle is Management's list: no team proposals
    assert any(a["name"].startswith("VPN sprayer") for a in ivy.ok("get", "/v1/threat-actors"))
    listed = ivy.ok("get", "/v1/threat-actors?view=management")
    assert not any(a["name"].startswith("VPN sprayer") for a in listed)
    assert (
        next(a for a in listed if a["id"] == spider["id"])["counts"]
        == next(a for a in casey.ok("get", "/v1/threat-actors") if a["id"] == spider["id"])["counts"]
    )
    # the view is Management's only: it changes nothing for a caller without the role
    assert "ttp_reports" in client_for("ian").ok("get", f"/v1/threat-actors/{spider['id']}?view=management")


def test_management_opens_a_team_proposed_actor_a_visible_version_names(demo, db, client_for):
    """Regression (defect 18): the Dashboard linked a team-proposed actor to a page that said "This
    actor is not available". Management may now open it, read-only, while a version it can see is
    attributed to it."""
    ian, mara, casey, bob = client_for("ian"), client_for("mara"), client_for("casey"), client_for("bob")
    sprayer = _actor(ian, "VPN sprayer")
    assert sprayer["curation"] == "proposed"
    assert casey.get(f"/v1/threat-actors/{sprayer['id']}").status_code == 404  # nothing has reached Management
    # the spraying report, attributed to the proposal, reaches Management as TLP:RED
    ttp = db.scalar(
        select(TTPReport.id).where(TTPReport.investigation_id == inv_by_prefix(demo, "Password spraying").id)
    )
    prepare_version(ian, ttp, tlp="RED")
    ian.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")
    group = next(
        g
        for g in casey.ok("get", "/v1/management/dashboard")["actors"]
        if g["actor"] and g["actor"]["id"] == sprayer["id"]
    )
    assert group["actor"]["curation"] == "proposed"
    page = casey.ok("get", f"/v1/threat-actors/{sprayer['id']}")
    assert [v["attack_id"] for v in page["versions"]] == ["T1110.003"]
    assert casey.ok("get", f"/v1/threat-actors/{sprayer['id']}/replay?include_pending=true")["enclaves"]
    # read-only: every write stays with the Intel cell
    assert casey.patch(f"/v1/threat-actors/{sprayer['id']}", json={"name": "x"}).status_code == 403
    assert casey.put(f"/v1/intel/threat-actors/{sprayer['id']}/brief", json={"brief_text": "x"}).status_code == 403
    # a reader not cleared for that version, and another team, still cannot open it
    assert mara.get(f"/v1/threat-actors/{sprayer['id']}").status_code == 404
    assert bob.get(f"/v1/threat-actors/{sprayer['id']}").status_code == 404
