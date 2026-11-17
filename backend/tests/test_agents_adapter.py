"""The model adapter: organization policies, the routing table, and the requests it
sends to Claude, with the Messages API faked at the HTTP layer."""

from __future__ import annotations

from pathlib import Path

import httpx2
import pytest

from bluemeld.agents.adapter import (
    MODEL_TIMEOUT_SECONDS,
    SERVER_FALLBACK_BETA,
    Adapter,
    ChatMessage,
    JSONSchema,
    ModelDisabled,
    ModelError,
    OutputTruncated,
)
from bluemeld.agents.routing import DEFAULT_ROUTING, default_model, routing
from bluemeld.core.models import ModelPolicy

from agents_testkit import (
    ANTHROPIC_KEY,
    LOCAL_URL,
    PDF,
    PNG,
    FakeClaude,
    FakeLocalModel,
    b64,
    claude_message,
    text_block,
    use_models,
)

pytestmark = pytest.mark.unit

SYSTEM = "You are the investigation coach."
ASK: list[ChatMessage] = [{"role": "user", "content": "What launched upd.exe?"}]
QUESTION_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {"question": {"type": "string"}},
    "required": ["question"],
}
JSON_FORMAT = {"type": "json_schema", "schema": QUESTION_SCHEMA}


@pytest.fixture
def claude(monkeypatch):
    use_models(monkeypatch)
    return FakeClaude.install(monkeypatch)


@pytest.fixture
def local(monkeypatch, claude):
    use_models(monkeypatch, local_url=LOCAL_URL)
    return FakeLocalModel.install(monkeypatch)


def _routing_file(tmp_path: Path, text: str) -> Path:
    path = tmp_path / "routing.conf"
    path.write_text(text, encoding="utf-8")
    return path


# ---- policies -------------------------------------------------------------------------------


def test_off_policy_builds_no_adapter():
    with pytest.raises(ModelDisabled, match="Model policy is off"):
        Adapter(ModelPolicy.OFF)


def test_unknown_task_has_no_route(claude):
    with pytest.raises(ModelDisabled, match="No route for summarize"):
        Adapter(ModelPolicy.CLOUD).complete("summarize", SYSTEM, ASK)

    assert claude.requests == []


def test_local_policy_without_a_local_endpoint_has_no_usable_model(claude):
    with pytest.raises(ModelDisabled, match="No usable model for rewrite under policy local"):
        Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)

    assert claude.requests == []


def test_local_policy_never_sends_to_claude(claude, local):
    local.answer("Which host ran it first?")

    result = Adapter(ModelPolicy.LOCAL).complete("rewrite", SYSTEM, ASK)

    assert (result.output, result.model) == ("Which host ran it first?", "local/default")
    assert claude.requests == []


@pytest.mark.parametrize(
    ("policy", "local_url", "tried"),
    [
        (ModelPolicy.CLOUD, None, (1, 0)),
        (ModelPolicy.CLOUD, LOCAL_URL, (1, 1)),
        (ModelPolicy.LOCAL, LOCAL_URL, (0, 1)),
    ],
    ids=["cloud", "cloud-with-local-fallback", "local-only"],
)
def test_policy_decides_which_routes_are_tried(monkeypatch, claude, local, policy, local_url, tried):
    use_models(monkeypatch, local_url=local_url)
    claude.fail(500)
    local.respond({}, status=503)

    with pytest.raises(ModelError):
        Adapter(policy).complete("rewrite", SYSTEM, ASK)

    assert (len(claude.requests), len(local.requests)) == tried


# ---- the routing table ----------------------------------------------------------------------


@pytest.mark.parametrize("path", [None, Path("no-such-routing-file.yaml")], ids=["unset", "missing-file"])
def test_routing_is_the_default_table_without_a_routing_file(monkeypatch, path):
    use_models(monkeypatch, routing_file=path)

    assert routing() == DEFAULT_ROUTING


def test_default_routes_are_the_specified_models_limits_and_efforts():
    table = {
        task: (r["primary"], r["fallback"], r["max_tokens"], r.get("effort")) for task, r in DEFAULT_ROUTING.items()
    }

    assert table == {
        "coach_training": ("anthropic/claude-haiku-5-5", "local/default", 4000, "low"),
        "coach_guided": ("anthropic/claude-haiku-5-5", "local/default", 4000, "low"),
        "coach_operational": ("anthropic/claude-sonnet-5-5", "local/default", 8000, "low"),
        "rewrite": ("anthropic/claude-sonnet-5-5", "local/default", 6000, "low"),
        "map_agent": ("anthropic/claude-sonnet-5", "local/default", 16000, "high"),
        "campaign_draft": ("anthropic/claude-sonnet-5", "local/default", 1500, "medium"),
    }


@pytest.mark.parametrize(
    "text",
    [
        '{"rewrite": {"primary": "anthropic/claude-opus-5", "max_tokens": 900}}',
        "routing:\n  rewrite:\n    primary: anthropic/claude-opus-5\n    max_tokens: 900\n",
    ],
    ids=["json", "yaml-under-routing"],
)
def test_routing_file_replaces_the_route_of_a_task(monkeypatch, tmp_path, claude, text):
    use_models(monkeypatch, routing_file=_routing_file(tmp_path, text))
    claude.answer("In plain words: a workstation reached an outside server.")

    Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert claude.bodies[0]["model"] == "claude-opus-5"
    assert claude.bodies[0]["max_tokens"] == 900
    assert "output_config" not in claude.bodies[0]  # the replacement route sets no effort


def test_routing_file_keeps_the_default_routes_of_other_tasks(monkeypatch, tmp_path):
    path = _routing_file(tmp_path, '{"rewrite": {"primary": "local/default"}}')
    use_models(monkeypatch, routing_file=path)

    table = routing()

    assert table["rewrite"] == {"primary": "local/default"}
    assert table["map_agent"] == DEFAULT_ROUTING["map_agent"]


def test_route_with_only_a_fallback_uses_the_fallback(monkeypatch, tmp_path, local):
    path = _routing_file(tmp_path, '{"rewrite": {"fallback": "local/default"}}')
    use_models(monkeypatch, routing_file=path, local_url=LOCAL_URL)
    local.answer("A plain summary.")

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert result.model == "local/default"


def test_routing_table_that_is_not_a_mapping_is_refused(monkeypatch, tmp_path):
    use_models(monkeypatch, routing_file=_routing_file(tmp_path, '{"routing": ["anthropic/claude-sonnet-5"]}'))

    with pytest.raises(TypeError, match="must map each task to its route"):
        routing()


# ---- Claude requests ------------------------------------------------------------------------


def test_claude_request_carries_the_routes_model_limit_and_effort(claude):
    claude.answer("Which account created the task?")

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert claude.bodies == [
        {
            "model": "claude-sonnet-5-5",
            "max_tokens": 6000,
            "system": SYSTEM,
            "messages": ASK,
            "output_config": {"effort": "low"},
            "fallbacks": "default",
        }
    ]
    assert (result.output, result.model) == ("Which account created the task?", "anthropic/claude-sonnet-5-5")


@pytest.mark.parametrize(
    ("models", "task", "schema", "output_config"),
    [
        (None, "coach_training", None, {"effort": "low"}),
        (None, "coach_training", QUESTION_SCHEMA, {"format": JSON_FORMAT, "effort": "low"}),
        ({"coach_training": "claude-haiku-4-5"}, "coach_training", None, None),
        ({"coach_training": "claude-haiku-4-5"}, "coach_training", QUESTION_SCHEMA, {"format": JSON_FORMAT}),
        (None, "map_agent", None, {"effort": "high"}),
        (None, "map_agent", QUESTION_SCHEMA, {"format": JSON_FORMAT, "effort": "high"}),
    ],
    ids=["haiku-5.5-text", "haiku-5.5-json", "haiku-4.5-text", "haiku-4.5-json", "sonnet-text", "sonnet-json"],
)
def test_output_config_asks_for_json_and_effort_where_the_model_takes_it(claude, models, task, schema, output_config):
    claude.answer('{"question": "Which host?"}')

    Adapter(ModelPolicy.CLOUD, models).complete(task, SYSTEM, ASK, schema=schema)

    assert claude.bodies[0].get("output_config") == output_config


@pytest.mark.parametrize(
    ("model", "fallback"),
    [
        ("claude-sonnet-5-5", True),
        ("claude-opus-5-5", True),
        ("claude-haiku-5-5", False),  # Claude Haiku has no server-side fallback
        ("claude-sonnet-5", False),
    ],
)
def test_models_that_offer_it_ask_for_anthropics_fallback_when_they_decline(claude, model, fallback):
    claude.answer("Which host?")

    Adapter(ModelPolicy.CLOUD, {"rewrite": model}).complete("rewrite", SYSTEM, ASK)

    assert claude.bodies[0]["model"] == model
    assert ("fallbacks" in claude.bodies[0]) is fallback
    assert (SERVER_FALLBACK_BETA in claude.requests[0].headers.get("anthropic-beta", "")) is fallback


@pytest.mark.parametrize(
    ("served_by", "model"),
    [(["claude-sonnet-5-5", "claude-opus-4-8"], "claude-opus-4-8"), (["claude-sonnet-5-5"], "claude-sonnet-5-5")],
    ids=["the fallback model", "the route's model"],
)
def test_the_result_names_the_model_that_answered(claude, served_by, model):
    body = claude_message([text_block("Which host ran it first?")])
    tokens = {"input_tokens": 9, "output_tokens": 9, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}
    kinds = ["message"] + ["fallback_message"] * (len(served_by) - 1)  # the model that declined, then the fallback
    body["usage"]["iterations"] = [{"type": t, "model": m, **tokens} for t, m in zip(kinds, served_by)]
    claude.respond(body)

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert (result.output, result.model) == ("Which host ran it first?", f"anthropic/{model}")


def test_a_chosen_model_takes_the_place_of_the_routes_primary_and_keeps_its_fallback(claude, local):
    claude.fail(503, message="Unavailable")
    local.answer("Which host ran it first?")

    result = Adapter(ModelPolicy.CLOUD, {"coach_training": "claude-opus-5-5"}).complete("coach_training", SYSTEM, ASK)

    assert claude.bodies[0]["model"] == "claude-opus-5-5"
    assert result.model == "local/default"


def test_a_chosen_claude_model_is_not_asked_under_the_local_policy(claude, local):
    local.answer("Which host ran it first?")

    result = Adapter(ModelPolicy.LOCAL, {"rewrite": "claude-opus-5-5"}).complete("rewrite", SYSTEM, ASK)

    assert (result.model, claude.requests) == ("local/default", [])


@pytest.mark.parametrize(
    "models",
    [
        {"rewrite": "claude-unknown-9"},
        {"rewrite": 5},
        {"no_such_task": "claude-opus-5-5"},
        ["claude-opus-5-5"],
        "claude-opus-5-5",
    ],
    ids=["unlisted model", "not text", "unknown task", "a list", "a string"],
)
def test_a_setting_that_names_no_listed_model_for_a_task_leaves_the_default(claude, models):
    claude.answer("Which host?")

    Adapter(ModelPolicy.CLOUD, models).complete("rewrite", SYSTEM, ASK)

    assert claude.bodies[0]["model"] == "claude-sonnet-5-5"


def test_the_default_model_of_a_task_is_its_routes_primary(monkeypatch, tmp_path):
    assert default_model("coach_training") == "claude-haiku-5-5"
    use_models(monkeypatch, routing_file=_routing_file(tmp_path, '{"rewrite": {"primary": "local/default"}}'))
    assert default_model("rewrite") == "local/default"


def test_configured_api_key_signs_the_request(claude):
    claude.answer("Which host?")

    Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert claude.clients == [{"api_key": ANTHROPIC_KEY, "timeout": MODEL_TIMEOUT_SECONDS}]
    assert claude.requests[0].headers["x-api-key"] == ANTHROPIC_KEY


def test_without_a_configured_key_the_sdk_finds_its_own(monkeypatch, claude):
    use_models(monkeypatch, anthropic_key=None)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-from-the-environment")
    claude.answer("Which host?")

    Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert claude.clients == [{"api_key": None, "timeout": MODEL_TIMEOUT_SECONDS}]  # None: the SDK reads its variable
    assert claude.requests[0].headers["x-api-key"] == "sk-ant-from-the-environment"


def test_one_client_serves_every_call_of_an_adapter(claude):
    claude.answer("First?")
    claude.answer("Second?")
    adapter = Adapter(ModelPolicy.CLOUD)

    adapter.complete("rewrite", SYSTEM, ASK)
    adapter.complete("rewrite", SYSTEM, ASK)

    assert (len(claude.clients), len(claude.requests)) == (1, 2)


def test_attachments_go_before_the_first_messages_text(claude):
    claude.answer('{"question": "Which link?"}')
    conversation: list[ChatMessage] = [
        {"role": "user", "content": "Read the diagram."},
        {"role": "assistant", "content": "I read it."},
        {"role": "user", "content": "Now the links."},
    ]

    Adapter(ModelPolicy.CLOUD).complete(
        "map_agent", SYSTEM, conversation, images=[(PNG, "image/png"), (PDF, "application/pdf")]
    )

    assert claude.bodies[0]["messages"] == [
        {
            "role": "user",
            "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64(PNG)}},
                {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": b64(PDF)}},
                {"type": "text", "text": "Read the diagram."},
            ],
        },
        {"role": "assistant", "content": "I read it."},
        {"role": "user", "content": "Now the links."},
    ]


def test_attachments_are_marked_for_the_prompt_cache_only_when_asked(claude):
    claude.answer("ok")
    claude.answer("ok")
    adapter = Adapter(ModelPolicy.CLOUD)
    images = [(PNG, "image/png"), (PDF, "application/pdf")]

    adapter.complete("map_agent", SYSTEM, [{"role": "user", "content": "Read it."}], images=images)
    adapter.complete("map_agent", SYSTEM, [{"role": "user", "content": "Read it."}], images=images, cache_images=True)

    plain, cached = ([block.get("cache_control") for block in b["messages"][0]["content"]] for b in claude.bodies)
    assert plain == [None, None, None]
    assert cached == [None, {"type": "ephemeral"}, None]  # the cache keeps the conversation up to the last one


@pytest.mark.parametrize("mime", ["image/jpeg", "image/png", "image/gif", "image/webp"])
def test_every_image_type_the_api_reads_is_sent(claude, mime):
    claude.answer("Which host?")

    Adapter(ModelPolicy.CLOUD).complete("map_agent", SYSTEM, ASK, images=[(PNG, mime)])

    assert claude.bodies[0]["messages"][0]["content"][0]["source"]["media_type"] == mime


# ---- Claude answers -------------------------------------------------------------------------


def test_answer_is_its_text_blocks_joined_and_trimmed(claude):
    thinking = {"type": "thinking", "thinking": "", "signature": "sig"}
    claude.respond(claude_message([thinking, text_block("  Which host "), text_block("ran it first?\n")]))

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert result.output == "Which host ran it first?"


def test_refusal_is_a_model_error_and_is_not_retried(claude):
    claude.answer("I can't help with that.", stop_reason="refusal")

    with pytest.raises(ModelError, match="anthropic/claude-sonnet-5-5: the model declined this request$"):
        Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert len(claude.requests) == 1


def test_a_refusal_names_its_category(claude):
    refused = claude_message([text_block("")], "refusal")
    claude.respond({**refused, "stop_details": {"type": "refusal", "category": "cyber", "explanation": None}})

    with pytest.raises(ModelError, match=r"the model declined this request \(cyber\)$"):
        Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)


def test_refused_request_goes_to_the_local_fallback(claude, local):
    claude.answer("I can't help with that.", stop_reason="refusal")
    local.answer("Which host ran it first?")

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert (result.output, result.model) == ("Which host ran it first?", "local/default")


def test_structured_output_cut_off_at_max_tokens_is_an_error(claude):
    claude.answer('{"question": "Which ho', stop_reason="max_tokens")

    with pytest.raises(OutputTruncated, match="anthropic/claude-sonnet-5-5: output truncated"):
        Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK, schema=QUESTION_SCHEMA)

    assert len(claude.requests) == 1


def test_text_cut_off_at_max_tokens_is_kept(claude):
    claude.answer("Which host started the", stop_reason="max_tokens")

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert result.output == "Which host started the"


@pytest.mark.parametrize(
    ("status", "error_type", "reason"),
    [
        (429, "rate_limit_error", "rate limited: "),
        (400, "invalid_request_error", "API error 400: "),
        (500, "api_error", "API error 500: "),
        (529, "overloaded_error", "API error 529: "),
    ],
    ids=["rate-limited", "bad-request", "server-error", "overloaded"],
)
def test_api_error_responses_become_model_errors(claude, status, error_type, reason):
    claude.fail(status, error_type, "Try again later")

    with pytest.raises(ModelError) as caught:
        Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert str(caught.value).startswith(f"anthropic/claude-sonnet-5-5: {reason}")
    assert "Try again later" in str(caught.value)


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (httpx2.ConnectError("connection refused"), "connection error: Connection error."),
        (httpx2.ReadTimeout("no answer"), "connection error: Request timed out"),
    ],
    ids=["no-connection", "timeout"],
)
def test_transport_failures_become_model_errors(claude, error, reason):
    claude.drop(error)

    with pytest.raises(ModelError) as caught:
        Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert str(caught.value).startswith(f"anthropic/claude-sonnet-5-5: {reason}")


def test_failed_claude_call_falls_back_to_the_local_model(claude, local):
    claude.fail(500)
    local.answer("Which host ran it first?")

    result = Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)

    assert (result.output, result.model) == ("Which host ran it first?", "local/default")


def test_every_route_failing_names_each_failure_in_order(claude, local):
    claude.fail(503, "api_error", "Unavailable")
    local.respond({}, status=502)

    with pytest.raises(
        ModelError, match=r"^anthropic/claude-sonnet-5-5: API error 503: .*; local/default: local model error: "
    ):
        Adapter(ModelPolicy.CLOUD).complete("rewrite", SYSTEM, ASK)
