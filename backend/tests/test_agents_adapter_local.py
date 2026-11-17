"""The model adapter's local route (an OpenAI-compatible endpoint, for "local only"
organizations) and its structured output: parsing, checking against the schema, and the retry.
Both model endpoints are faked at the HTTP layer."""

from __future__ import annotations

import httpx
import pytest

from bluemeld.agents.adapter import Adapter, ChatMessage, JSONSchema, ModelError
from bluemeld.core.models import ModelPolicy

from agents_testkit import LOCAL_COMPLETIONS, LOCAL_URL, PDF, PNG, FakeClaude, FakeLocalModel, b64, use_models

pytestmark = pytest.mark.unit

SYSTEM = "You read network diagrams."
ASK: list[ChatMessage] = [{"role": "user", "content": "List the hosts."}]
HOSTS_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "hosts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"hostname": {"type": "string"}},
                "required": ["hostname"],
            },
        },
        "tags": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["hosts"],
}
GOOD_REPLY = '{"hosts": [{"hostname": "DC-01"}], "summary": "1 host"}'
GOOD_OUTPUT = {"hosts": [{"hostname": "DC-01"}], "summary": "1 host"}


@pytest.fixture
def local(monkeypatch):
    use_models(monkeypatch, anthropic_key=None, local_url=LOCAL_URL)
    return FakeLocalModel.install(monkeypatch)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


def _routing(tmp_path, primary: str):
    path = tmp_path / "routing.json"
    path.write_text(f'{{"map_agent": {{"primary": "{primary}", "max_tokens": 700}}}}', encoding="utf-8")
    return path


# ---- local requests -------------------------------------------------------------------------


def test_local_request_is_an_openai_chat_completion(local):
    local.answer("Which host ran it first?")

    result = Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)

    assert str(local.requests[0].url) == LOCAL_COMPLETIONS  # the base URL's trailing slash is dropped
    assert local.bodies == [
        {"messages": [{"role": "system", "content": SYSTEM}, *ASK], "max_tokens": 6000}  # local/default names no model
    ]
    assert "authorization" not in local.requests[0].headers
    assert (result.output, result.model) == ("Which host ran it first?", "local/default")


def test_local_request_waits_up_to_three_minutes(local):
    local.answer("Which host?")

    Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)

    assert local.requests[0].extensions["timeout"]["read"] == 180


def test_named_local_model_and_api_key_are_sent(monkeypatch, tmp_path, local):
    use_models(
        monkeypatch, local_url=LOCAL_URL, local_key="vllm-key", routing_file=_routing(tmp_path, "local/qwen2-vl")
    )
    local.answer(GOOD_REPLY)

    result = Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert local.bodies[0]["model"] == "qwen2-vl"
    assert local.bodies[0]["max_tokens"] == 700
    assert local.requests[0].headers["authorization"] == "Bearer vllm-key"
    assert result.model == "local/qwen2-vl"


def test_schema_becomes_a_json_schema_response_format(local):
    local.answer(GOOD_REPLY)

    Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert local.bodies[0]["response_format"] == {
        "type": "json_schema",
        "json_schema": {"name": "out", "schema": HOSTS_SCHEMA},
    }


def test_images_go_to_the_local_model_as_data_urls_in_the_first_message(local):
    local.answer(GOOD_REPLY)
    conversation: list[ChatMessage] = [*ASK, {"role": "assistant", "content": "One."}]

    Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, conversation, images=[(PNG, "image/png")])

    assert local.bodies[0]["messages"][1:] == [
        {
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64(PNG)}"}},
                {"type": "text", "text": "List the hosts."},
            ],
        },
        {"role": "assistant", "content": "One."},
    ]


def test_local_model_refuses_a_pdf_without_sending_it(local):
    with pytest.raises(ModelError, match="the local model cannot read PDFs; upload a PNG or JPG"):
        Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, images=[(PDF, "application/pdf")])

    assert local.requests == []


@pytest.mark.parametrize(
    ("status", "body"),
    [(503, {"error": "loading model"}), (401, {"error": "bad key"}), (200, {}), (200, {"choices": []})],
    ids=["unavailable", "unauthorized", "no-choices", "empty-choices"],
)
def test_bad_local_replies_become_model_errors(local, status, body):
    local.respond(body, status=status)

    with pytest.raises(ModelError, match="^local/default: local model error: "):
        Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)


@pytest.mark.parametrize(
    "error", [httpx.ReadTimeout("timed out"), httpx.ConnectError("refused")], ids=["timeout", "no-connection"]
)
def test_local_transport_failures_become_model_errors(local, error):
    local.drop(error)

    with pytest.raises(ModelError, match=f"^local/default: local model error: {error}$"):
        Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)


def test_empty_local_answer_is_empty_text(local):
    local.answer(None)

    result = Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)

    assert result.output == ""


def test_local_answer_without_text_content_is_an_error(local):
    local.answer([{"type": "image_url", "image_url": {"url": "data:,"}}])

    with pytest.raises(ModelError, match="the answer has no text content"):
        Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)


# ---- structured output ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "reply",
    [
        GOOD_REPLY,
        f"```json\n{GOOD_REPLY}\n```",
        f"Here is what I found: {GOOD_REPLY} That is all.",
    ],
    ids=["bare", "code-fence", "inside-prose"],
)
def test_json_answer_is_parsed_into_an_object(local, reply):
    local.answer(reply)

    result = Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert result.output == GOOD_OUTPUT


def test_extra_fields_and_non_object_items_pass_the_check(local):
    local.answer('{"hosts": [{"hostname": "DC-01", "ip": "10.0.0.1"}], "tags": ["dc"], "notes": 3}')

    result = Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert result.output["notes"] == 3


@pytest.mark.parametrize(
    ("reply", "reason"),
    [
        ("No hosts are visible.", "no JSON object in output"),
        ('["DC-01"]', "no JSON object in output"),
        ("{hosts: [DC-01]}", "Expecting property name"),
        ('{"summary": "none"}', "missing hosts"),
        ('{"hosts": "DC-01"}', "hosts must be an array"),
        ('{"hosts": [], "summary": 2}', "summary must be a string"),
        ('{"hosts": [{"ip": "10.0.0.1"}]}', "missing hostname"),
        ('{"hosts": ["DC-01"]}', "expected object"),
    ],
    ids=[
        "prose",
        "top-level-array",
        "broken-json",
        "missing-required",
        "array-not-list",
        "string-not-string",
        "item-missing-required",
        "item-not-object",
    ],
)
def test_answer_that_breaks_the_schema_is_retried_once_then_fails(local, reply, reason):
    local.answer(reply)
    local.answer(reply)

    with pytest.raises(ModelError) as caught:
        Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert len(local.requests) == 2
    assert str(caught.value).count(f"local/default: invalid structured output ({reason}") == 2


def test_invalid_answer_then_valid_retry_succeeds(local):
    local.answer('{"summary": "none"}')
    local.answer(GOOD_REPLY)

    result = Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert result.output == GOOD_OUTPUT
    assert len(local.requests) == 2


def test_two_invalid_claude_answers_fall_back_to_the_local_model(monkeypatch, claude, local):
    use_models(monkeypatch, local_url=LOCAL_URL)
    claude.answer("I see a domain controller.")
    claude.answer("I see a domain controller.")
    local.answer(GOOD_REPLY)

    result = Adapter(ModelPolicy.CLOUD).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)

    assert (result.output, result.model) == (GOOD_OUTPUT, "local/default")
    assert (len(claude.requests), len(local.requests)) == (2, 1)


def test_empty_answer_to_a_schema_is_invalid_output(local):
    local.answer("")
    local.answer(None)

    with pytest.raises(ModelError, match=r"invalid structured output \(no JSON object in output\)"):
        Adapter(ModelPolicy.LOCAL).complete("map_agent", SYSTEM, ASK, schema=HOSTS_SCHEMA)


# ---- what an error may quote ------------------------------------------------------------------


def test_a_local_error_never_quotes_the_endpoints_credentials(monkeypatch):
    """Regression: the HTTP error quoted the endpoint's URL whole, and the coach and the map agent
    store the message (`agent_messages.error`, `env_uploads.error`), which goes into a handover."""
    use_models(monkeypatch, anthropic_key=None, local_url="https://user:s3cret@llm.example/v1?api_key=k3y")
    local = FakeLocalModel.install(monkeypatch)
    local.respond({"error": "unauthorized"}, status=401)

    with pytest.raises(ModelError) as failed:
        Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)

    message = str(failed.value)
    assert "https://llm.example/v1" in message
    assert not [secret for secret in ("user:", "s3cret", "api_key", "k3y") if secret in message]


@pytest.mark.parametrize(
    ("text", "kept"),
    [
        ("for url 'https://user:s3cret@llm.example/v1?api_key=k3y'", "for url 'https://llm.example/v1'"),
        ("http://a:p@ss@host:8080/path#token", "http://host:8080/path"),
        ("see https://host/docs, then retry", "see https://host/docs, then retry"),
        ("no address here", "no address here"),
    ],
    ids=["userinfo-and-query", "an-at-sign-in-the-password", "a-plain-url", "no-url"],
)
def test_a_model_errors_urls_lose_their_credentials(text, kept):
    assert str(ModelError(text)) == kept
