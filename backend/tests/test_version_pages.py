"""Version pages: every reader of GET /versions/{id} gets what the version page renders (history,
report status, workspace, comments), filtered to what that reader may see."""

from __future__ import annotations

import pytest

from helpers import new_board, to_management

pytestmark = pytest.mark.regression

PAGE_FIELDS = {"history", "ttp_status", "is_current", "workspace_name", "comments", "snapshot"}


def test_intel_version_page_has_what_the_page_renders(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    ttp_id = board["ttp"]["id"]
    v1 = to_management(lee, ian, ttp_id)
    ian.ok("post", f"/v1/intel/ttp-reports/{ttp_id}/comments", json={"body": "Checked against the proxy logs."})

    page = ian.ok("get", f"/v1/versions/{v1['id']}")
    assert PAGE_FIELDS <= page.keys()
    assert [h["id"] for h in page["history"]] == [v1["id"]]
    assert page["is_current"] is True
    assert page["ttp_status"] == "with_management"
    assert page["workspace_name"] == demo["ws"]["blue-1"].name
    assert [c["body"] for c in page["comments"]] == ["Checked against the proxy logs."]


def test_team_reads_the_same_page_shape(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    v1 = to_management(lee, ian, board["ttp"]["id"])
    page = lee.ok("get", f"/v1/versions/{v1['id']}")
    assert PAGE_FIELDS <= page.keys()


def test_management_history_respects_clearance(demo, client_for):
    lee, ian, mara, casey = client_for("lee"), client_for("ian"), client_for("mara"), client_for("casey")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    ttp_id = board["ttp"]["id"]
    v1 = to_management(lee, ian, ttp_id, tlp="AMBER")
    casey.ok(
        "post",
        f"/v1/management/versions/{v1['id']}/return",
        json={"feedback": "Say what was contained.", "questions": []},
    )
    v2 = to_management(lee, ian, ttp_id, tlp="RED", note="Containment added.")

    # Casey (RED) sees both versions; Mara (AMBER) sees v1 only and cannot open v2.
    assert {h["number"] for h in casey.ok("get", f"/v1/versions/{v2['id']}")["history"]} == {1, 2}
    assert {h["number"] for h in mara.ok("get", f"/v1/versions/{v1['id']}")["history"]} == {1}
    assert mara.request("get", f"/v1/versions/{v2['id']}").status_code == 404
