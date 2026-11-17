"""Security headers on every response, HTTPS-only transport once a browser has used HTTPS, and
cross-origin requests (CORS), which are off unless an operator lists origins."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from bluemeld.app import CONTENT_SECURITY_POLICY, create_app
from bluemeld.config import get_settings

HSTS = "max-age=31536000; includeSubDomains"
ELSEWHERE = "https://elsewhere.example"


def _app_with_cors(tmp_env, monkeypatch, origins: list[str]) -> TestClient:
    monkeypatch.setattr(get_settings(), "cors_origins", origins)
    return TestClient(create_app(database_url=tmp_env["db_url"], run_worker=False))


@pytest.mark.parametrize("path", ["/v1/health", "/v1/me", "/app/"], ids=["api", "api error", "front end"])
def test_every_response_forbids_sniffing_and_framing(app, path):
    r = TestClient(app).get(path)

    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert r.headers["referrer-policy"] == "same-origin"


def test_the_front_end_runs_only_its_own_scripts(app):
    r = TestClient(app).get("/app/")

    assert r.headers["content-security-policy"] == CONTENT_SECURITY_POLICY
    assert "script-src 'self'" in CONTENT_SECURITY_POLICY and "frame-ancestors 'none'" in CONTENT_SECURITY_POLICY


@pytest.mark.regression
def test_a_response_over_https_tells_the_browser_to_keep_to_https(app):
    """Regression: no response carried Strict-Transport-Security, so a browser that had reached
    BlueMeld over HTTPS would still follow a plain-HTTP link to it."""
    r = TestClient(app, base_url="https://testserver").get("/v1/health")

    assert r.headers["strict-transport-security"] == HSTS


def test_a_response_over_http_says_nothing_about_https(app):
    r = TestClient(app).get("/v1/health")

    assert "strict-transport-security" not in r.headers


def test_cross_origin_requests_get_no_cors_headers_by_default(app):
    r = TestClient(app).get("/v1/health", headers={"Origin": ELSEWHERE})

    assert "access-control-allow-origin" not in r.headers


def test_a_listed_origin_may_send_credentials(tmp_env, monkeypatch):
    c = _app_with_cors(tmp_env, monkeypatch, [ELSEWHERE])

    r = c.get("/v1/health", headers={"Origin": ELSEWHERE, "Cookie": "bluemeld_session=x"})

    assert r.headers["access-control-allow-origin"] == ELSEWHERE
    assert r.headers["access-control-allow-credentials"] == "true"


@pytest.mark.regression
def test_a_wildcard_origin_never_carries_credentials(tmp_env, monkeypatch):
    """Regression: with BLUEMELD_CORS_ORIGINS=["*"], Starlette echoed any site's origin back with
    `Access-Control-Allow-Credentials: true`, so every site on the web could read a signed-in
    person's API answers (including the CSRF token in /v1/me)."""
    c = _app_with_cors(tmp_env, monkeypatch, ["*"])

    r = c.get("/v1/health", headers={"Origin": "https://attacker.example", "Cookie": "bluemeld_session=x"})

    assert r.headers.get("access-control-allow-credentials") != "true"
    assert r.headers.get("access-control-allow-origin") != "https://attacker.example"
