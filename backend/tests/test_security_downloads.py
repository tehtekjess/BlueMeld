"""Security of downloads: the file name a download carries (RFC 6266 `filename` and RFC 5987
`filename*`), and user text inside the standalone replay page's script data."""

from __future__ import annotations

import io
import json
import re
from typing import TYPE_CHECKING, Any
from urllib.parse import quote

import pytest

from bluemeld.core.downloads import content_disposition
from bluemeld.reports.exports import replay as replay_export
from bluemeld.reports.exports import replay_html

from helpers import new_board, to_management

if TYPE_CHECKING:
    from conftest import Demo, UserClient

# Every byte a header value may not carry: the C0 controls and DEL.
CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")
KEYFRAMES_SCRIPT = re.compile(r'<script id="bluemeld-keyframes" type="application/json">(.*?)</script>', re.S)


def _upload(c: UserClient, inv: str, name: str) -> Any:
    """Upload a small text file named `name` to board `inv`; returns the evidence (JSON)."""
    r = c.post(
        f"/v1/investigations/{inv}/evidence",
        files={"file": (name, io.BytesIO(b"2026-09-20 proxy log line\n"), "text/plain")},
    )
    assert r.status_code == 201, r.text
    return r.json()["evidence"]


@pytest.fixture
def player(tmp_path, monkeypatch):
    p = tmp_path / "bluemeld-replay.js"
    p.write_text("window.__player = true;", encoding="utf-8")
    monkeypatch.setattr(replay_export, "PLAYER_PATH", p)
    return p


# ---- Content-Disposition ------------------------------------------------------------------


@pytest.mark.regression
@pytest.mark.parametrize("filename", ["отчёт.log", "日志 2026.txt", "beacon-🔥.txt"], ids=["cyrillic", "cjk", "emoji"])
def test_evidence_named_outside_latin_1_downloads(demo: Demo, client_for, filename):
    """Regression: a file name outside Latin-1 could not be encoded in the download's
    Content-Disposition header, so the download failed with 422 and Python's encoding error."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ev = _upload(lee, b["id"], filename)

    r = lee.get(f"/v1/evidence/{ev['id']}/download")

    assert r.status_code == 200
    assert r.headers["content-disposition"].endswith(f"; filename*=UTF-8''{quote(filename, safe='')}")


@pytest.mark.regression
def test_version_titled_outside_latin_1_exports(demo: Demo, client_for):
    """Regression: a version whose title is not Latin-1 (Cyrillic here) failed to export with 422
    and Python's encoding error, because the title went into the Content-Disposition header as it was."""
    lee, ian = client_for("lee"), client_for("ian")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    lee.ok("patch", f"/v1/ttp-reports/{b['ttp']['id']}", json={"title": "Маяк на сервер"})
    version = to_management(lee, ian, b["ttp"]["id"])

    r = ian.get(f"/v1/versions/{version['id']}/export?format=pdf")

    assert r.status_code == 200
    assert "filename*=UTF-8''" in r.headers["content-disposition"]
    assert quote("Маяк-на-сервер", safe="") in r.headers["content-disposition"]


@pytest.mark.unit
@pytest.mark.parametrize(
    ("filename", "fallback"),
    [
        ("report.pdf", "report.pdf"),
        ('say "hi".txt', "say _hi_.txt"),
        ("back\\slash.txt", "back_slash.txt"),
        ("отчёт.log", "_____.log"),
        ("line\r\nX-Injected: 1.txt", "line__X-Injected_ 1.txt"),
    ],
    ids=["plain", "quotes", "backslash", "non-ascii", "crlf"],
)
def test_content_disposition_has_a_quoted_ascii_fallback(filename, fallback):
    header = content_disposition("attachment", filename)

    assert header.startswith(f'attachment; filename="{fallback}"; filename*=UTF-8')


@pytest.mark.unit
@pytest.mark.parametrize(
    "filename", ["line\r\nX-Injected: 1.txt", "nul\x00byte.txt", "tab\tand\x7fdel.txt"], ids=["crlf", "nul", "tab-del"]
)
def test_content_disposition_never_carries_control_characters(filename):
    header = content_disposition("attachment", filename)

    assert not CONTROL_CHARS.search(header)
    header.encode("latin-1")  # a header value Starlette can send


@pytest.mark.unit
def test_content_disposition_names_a_file_with_nothing_left():
    header = content_disposition("inline", "\r\n")

    assert header == "inline; filename=\"download\"; filename*=UTF-8''download"


# ---- the standalone replay page -----------------------------------------------------------


@pytest.mark.regression
@pytest.mark.parametrize(
    "text",
    ["<!--<script>", "</script><script>alert(1)</script>", "a & b < c > d"],
    ids=["comment-opener", "script-close", "markup-characters"],
)
def test_replay_keyframes_carry_no_markup_characters(player, text):
    """Regression: keyframe text containing `<!--<script>` put the page's JSON data block into
    the HTML parser's "double escaped" state, so its real `</script>` no longer closed it and the
    player script never ran. Every `<`, `>` and `&` in the data is now a JSON escape."""
    keyframes = {"steps": [{"card": {"title": text, "management_text": text}}]}

    html = replay_html(keyframes, title="t", tlp="AMBER", org_name="o").decode()

    data = KEYFRAMES_SCRIPT.search(html)
    assert data is not None
    assert not re.search("[<>&]", data.group(1))
    assert json.loads(data.group(1)) == keyframes
