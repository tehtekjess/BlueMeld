"""Smoke: the demo investigator signs in and sees their team's boards."""

from __future__ import annotations


def test_login_and_me(demo, client_for):
    c = client_for("lee")
    me = c.get("/v1/me").json()
    assert "investigator" in me["apps"]
    r = c.get(f"/v1/workspaces/{demo['ws']['blue-1'].id}/investigations")
    assert r.status_code == 200, r.text
    assert len(r.json()) >= 4
