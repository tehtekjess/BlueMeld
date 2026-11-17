"""Test kit for the agents and the worker: a small organization to work in (`other_team`), and
fakes at their boundaries. The Anthropic Messages API and an OpenAI-compatible endpoint (vLLM and
similar) are faked at the HTTP layer, so the real adapter builds and sends every request; each
answers with its scripted replies, in order, and records the requests. A fake Claude can instead
answer by what it is asked (`FakeClaude.read_with`). `FlakyStorage` is an object store that fails
before it works."""

from __future__ import annotations

import base64
import io
import json
from collections.abc import Callable
from functools import cached_property
from pathlib import Path
from typing import Any

import anthropic
import httpx
import httpx2
import pytest
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.config import get_settings
from bluemeld.core.models import Workspace
from bluemeld.storage import LocalStorage

from conftest import UserClient, run_jobs
from tenancy_walk import second_org

ANTHROPIC_KEY = "sk-ant-test"
LOCAL_URL = "http://llm.test/v1/"
LOCAL_COMPLETIONS = "http://llm.test/v1/chat/completions"
PNG = b"\x89PNG\r\n\x1a\n-network-diagram-"
PDF = b"%PDF-1.7 network diagram"


def use_models(
    monkeypatch: pytest.MonkeyPatch,
    *,
    anthropic_key: str | None = ANTHROPIC_KEY,
    local_url: str | None = None,
    local_key: str | None = None,
    routing_file: Path | None = None,
) -> None:
    """Set the deployment's model settings for one test (an API key, the local endpoint, a routing file)."""
    settings = get_settings()
    monkeypatch.setattr(settings, "anthropic_api_key", anthropic_key)
    monkeypatch.setattr(settings, "local_model_base_url", local_url)
    monkeypatch.setattr(settings, "local_model_api_key", local_key)
    monkeypatch.setattr(settings, "routing_file", routing_file)


class Team:
    """A small organization (no demo data): one team and its people, each signed in on first use."""

    def __init__(self, app: FastAPI, org_id: str, ws_id: str) -> None:
        self.app = app
        self.org_id = org_id
        self.ws_id = ws_id

    def _signed_in(self, name: str) -> UserClient:
        return UserClient(self.app, f"{name}@other.test", "pw-other")

    @cached_property
    def admin(self) -> UserClient:
        """The organization's admin."""
        return self._signed_in("root")

    @cached_property
    def lead(self) -> UserClient:
        """The team's lead investigator."""
        return self._signed_in("inv")

    @cached_property
    def intel(self) -> UserClient:
        """The Intel lead."""
        return self._signed_in("intel")

    @cached_property
    def mgmt(self) -> UserClient:
        """Management (also Gold)."""
        return self._signed_in("mgmt")

    def set_policy(self, **changes: object) -> None:
        """Change organization settings as its admin (`model_policy`, `pii_redaction`, ...)."""
        self.admin.ok("put", "/v1/admin/organization", json=changes)


def cloud_team(app: FastAPI, db: Session, monkeypatch: pytest.MonkeyPatch) -> Team:
    """`other_team` in an organization whose model policy lets the (faked) cloud models answer."""
    use_models(monkeypatch)
    t = other_team(app, db)
    t.set_policy(model_policy="cloud")
    return t


def upload_diagram(c: UserClient, ws_id: str, data: bytes = PNG, mime: str = "image/png") -> str:
    """Upload a diagram to the workspace's environment; returns the upload's id."""
    r = c.post(f"/v1/workspaces/{ws_id}/environment/uploads", files={"file": ("network", io.BytesIO(data), mime)})
    assert r.status_code == 201, r.text
    upload_id: str = r.json()["id"]
    return upload_id


def other_team(app: FastAPI, db: Session) -> Team:
    """`tenancy_walk.second_org`: its team BLUE1 led by inv@, the Intel lead intel@, Management
    mgmt@, and the admin root@ (model policy off)."""
    org = second_org(db)
    ws = db.scalar(select(Workspace).where(Workspace.org_id == org.id))
    assert ws is not None
    return Team(app, org.id, ws.id)


def offline_board(team: Team) -> str:
    """A new board of the team's, its opening question asked (by the question bank, model policy off); its id."""
    made = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Odd outbound traffic"})
    run_jobs()
    return str(made["investigation"]["id"])


def coach_cards(team: Team, inv_id: str) -> list[Any]:
    """The board's coach cards, oldest first."""
    return [c for c in team.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "coach"]


def coach_asked(team: Team, inv_id: str, message: str) -> list[str]:
    """Ask the coach with `message` (an @coach card) and run it; its questions, one per line."""
    team.lead.ok("post", f"/v1/investigations/{inv_id}/cards", json={"body": message})
    run_jobs()
    return [line.removeprefix("- ") for line in coach_cards(team, inv_id)[-1]["body"].splitlines()]


def b64(data: bytes) -> str:
    """`data` as the standard base64 text the APIs carry."""
    return base64.standard_b64encode(data).decode()


def text_block(text: str) -> dict[str, str]:
    """A Messages API text block."""
    return {"type": "text", "text": text}


def claude_message(content: list[dict[str, str]], stop_reason: str = "end_turn") -> dict[str, Any]:
    """A Messages API response body (JSON) with these content blocks."""
    return {
        "id": "msg_01",
        "type": "message",
        "role": "assistant",
        "model": "claude-sonnet-5",
        "content": content,
        "stop_reason": stop_reason,
        "stop_sequence": None,
        "usage": {"input_tokens": 10, "output_tokens": 10},
    }


class FakeClaude:
    """The Anthropic Messages API behind a mock transport.

    `clients` records the options the adapter built each SDK client with; the SDK's own retries
    are off, so each scripted reply answers exactly one request."""

    def __init__(self) -> None:
        self.replies: list[httpx2.Response | Exception] = []
        self.requests: list[httpx2.Request] = []
        self.clients: list[dict[str, Any]] = []
        self.reader: Callable[[dict[str, Any]], tuple[str, str]] | None = None

    @classmethod
    def install(cls, monkeypatch: pytest.MonkeyPatch) -> FakeClaude:
        """Make every `anthropic.Anthropic` client the adapter builds talk to a new fake."""
        fake = cls()
        real = anthropic.Anthropic

        def client(**options: Any) -> anthropic.Anthropic:
            fake.clients.append(options)
            transport = httpx2.MockTransport(fake.handle)
            return real(**options, http_client=httpx2.Client(transport=transport), max_retries=0)

        monkeypatch.setattr(anthropic, "Anthropic", client)
        return fake

    def read_with(self, reader: Callable[[dict[str, Any]], tuple[str, str]]) -> None:
        """Answer every request that no scripted reply is left for with `reader(body)`: the text and stop
        reason a model would give for the request's JSON body."""
        self.reader = reader

    def answer(self, *texts: str, stop_reason: str = "end_turn") -> None:
        """Script a reply with one text block per text."""
        self.respond(claude_message([text_block(t) for t in texts], stop_reason))

    def respond(self, body: dict[str, Any], status: int = 200) -> None:
        """Script a reply with this JSON body."""
        self.replies.append(httpx2.Response(status, json=body))

    def fail(self, status: int, error_type: str = "api_error", message: str = "Internal server error") -> None:
        """Script an API error response."""
        self.respond({"type": "error", "error": {"type": error_type, "message": message}}, status)

    def drop(self, error: Exception) -> None:
        """Script a transport failure: the request raises `error` (a connection error, a timeout)."""
        self.replies.append(error)

    def handle(self, request: httpx2.Request) -> httpx2.Response:
        """Record the request and answer it with the next scripted reply."""
        self.requests.append(request)
        if not self.replies and self.reader is not None:
            text, stop_reason = self.reader(json.loads(request.content))
            return httpx2.Response(200, json=claude_message([text_block(text)], stop_reason))
        if not self.replies:
            pytest.fail(f"unscripted request to the Messages API: {request.content!r}")
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    @property
    def bodies(self) -> list[Any]:
        """Each request's JSON body, in order."""
        return [json.loads(r.content) for r in self.requests]


class FakeLocalModel:
    """An OpenAI-compatible `/chat/completions` endpoint behind a mock transport."""

    def __init__(self) -> None:
        self.replies: list[httpx.Response | Exception] = []
        self.requests: list[httpx.Request] = []

    @classmethod
    def install(cls, monkeypatch: pytest.MonkeyPatch) -> FakeLocalModel:
        """Send the adapter's `httpx.post` calls to a new fake."""
        fake = cls()

        def post(url: str, **options: Any) -> httpx.Response:
            with httpx.Client(transport=httpx.MockTransport(fake.handle)) as client:
                return client.post(url, **options)

        monkeypatch.setattr(httpx, "post", post)
        return fake

    def answer(self, content: object) -> None:
        """Script a completion whose message content is `content`."""
        self.respond({"choices": [{"index": 0, "message": {"role": "assistant", "content": content}}]})

    def respond(self, body: object, status: int = 200) -> None:
        """Script a reply with this JSON body."""
        self.replies.append(httpx.Response(status, json=body))

    def drop(self, error: Exception) -> None:
        """Script a transport failure."""
        self.replies.append(error)

    def handle(self, request: httpx.Request) -> httpx.Response:
        """Record the request and answer it with the next scripted reply."""
        self.requests.append(request)
        if not self.replies:
            pytest.fail(f"unscripted request to the local model: {request.content!r}")
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    @property
    def bodies(self) -> list[Any]:
        """Each request's JSON body, in order."""
        return [json.loads(r.content) for r in self.requests]


class FlakyStorage(LocalStorage):
    """Local storage whose reads and deletes fail (the object store is unreachable) a number of
    times first; `on_delete` runs after each delete that works."""

    def __init__(self, root: Path, failures: int, on_delete: Callable[[], None] = lambda: None) -> None:
        super().__init__(root)
        self.failures = failures
        self.on_delete = on_delete

    def _fail(self) -> None:
        if self.failures:
            self.failures -= 1
            raise OSError("object store unreachable")

    def get(self, key: str) -> bytes:
        """The object's bytes, once the store is reachable."""
        self._fail()
        return super().get(key)

    def delete(self, key: str) -> None:
        """Remove the object, once the store is reachable."""
        self._fail()
        super().delete(key)
        self.on_delete()
