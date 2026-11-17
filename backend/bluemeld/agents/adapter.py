"""Model adapter: one interface, per-task routing, per-organization policy.

`complete(task, system, messages, schema=None, images=None)` returns text, or a dict when a
JSON schema is given. Claude calls go through the official Anthropic SDK; `local/…` routes go
to an OpenAI-compatible endpoint (vLLM and similar) for organizations whose policy is
"local only". Structured output is validated server-side; on failure the call is retried
once, then fails closed (the agent produces nothing and the error is logged).

Each task's routes come from `routing.py`; an admin's choice of model for a task takes the place of
its primary. Claude models that offer it get Anthropic's
server-side fallback: a request one declines for policy reasons is answered by the model Anthropic
names for it, in the same call, and the result names that model.
"""

from __future__ import annotations

import base64
import json
import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final, Generic, Literal, TypeGuard, TypeVar, get_args, overload

import httpx
from typing_extensions import TypedDict

from ..config import get_settings
from ..core.models import ModelPolicy
from .local_request import LocalImagePart, LocalMessage, LocalRequest, LocalTextPart
from .routing import ANTHROPIC_PROVIDER, LOCAL_PROVIDER, Route, chosen_models, routing

if TYPE_CHECKING:
    import anthropic
    from anthropic.types.beta import (
        BetaBase64ImageSourceParam,
        BetaImageBlockParam,
        BetaMessage,
        BetaMessageParam,
        BetaOutputConfigParam,
        BetaRequestDocumentBlockParam,
        BetaTextBlockParam,
    )

log = logging.getLogger("bluemeld.agents")

# A JSON Schema document: open-ended JSON by nature.
JSONSchema = dict[str, Any]
# An image or PDF sent with the first message: its bytes and MIME type.
Attachment = tuple[bytes, str]

# A `local/default` route sends no model name: the endpoint uses the one it serves.
DEFAULT_LOCAL_MODEL: Final = "default"
DEFAULT_MAX_TOKENS: Final = 2000
MODEL_TIMEOUT_SECONDS: Final = 180  # per try, on either route; the Claude SDK tries 3 times in all
# Each route gets a second try when its structured output doesn't parse or validate.
ATTEMPTS_PER_ROUTE: Final = 2
PDF_MIME: Final = "application/pdf"
# The image types the Messages API reads; anything else is refused before the call.
ClaudeImageType = Literal["image/jpeg", "image/png", "image/gif", "image/webp"]
CLAUDE_IMAGE_TYPES: Final[tuple[str, ...]] = get_args(ClaudeImageType)
STOP_REFUSAL: Final = "refusal"
STOP_MAX_TOKENS: Final = "max_tokens"
TEXT_BLOCK: Final = "text"
# Models that take no `effort` setting: Claude Haiku 4.5 and older (Claude Haiku 5.5 takes one).
NO_EFFORT_MODEL_PREFIXES: Final = ("claude-haiku-4", "claude-3")
# Models that offer Anthropic's server-side fallback, and the beta that turns it on. The "default"
# fallback is the one Anthropic names for the model and the kind of decline (Claude Haiku models have none).
SERVER_FALLBACK_MODELS: Final = frozenset({"claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-5"})
SERVER_FALLBACK_PREFIX: Final = "claude-fable-"
SERVER_FALLBACK_BETA: Final = "server-side-fallback-2026-07-01"
DEFAULT_FALLBACK: Final = "default"
# The entry in a response's `usage.iterations` that says a fallback model served it, and names that model.
FALLBACK_ITERATION: Final = "fallback_message"
JSON_OBJECT: Final = "object"
JSON_ARRAY: Final = "array"
JSON_STRING: Final = "string"


class ChatMessage(TypedDict):
    """One turn of the conversation an agent sends; provider-neutral."""

    role: Literal["user", "assistant"]
    content: str


class ModelDisabled(Exception):
    """Organization policy is off, or no route is usable under the policy."""


# A URL in a message, in parts: its scheme; its userinfo (`user:password@`, up to the last `@` before
# the path); its address; and its query and fragment. The userinfo, query and fragment can carry an
# endpoint's credentials.
URL_IN_TEXT: Final = re.compile(
    r"(?P<scheme>\b[a-zA-Z][a-zA-Z0-9+.-]*://)(?:[^\s/'\"<>]*@)?(?P<address>[^\s?#'\"<>]*)(?:[?#][^\s'\"<>]*)?"
)


def without_url_secrets(text: str) -> str:
    """`text` with every URL's userinfo, query and fragment taken out: an endpoint's address may carry
    its credentials (`https://user:password@llm.example/v1?api_key=...`), and HTTP errors quote it."""
    return URL_IN_TEXT.sub(lambda m: m["scheme"] + m["address"], text)


class ModelError(Exception):
    """Every usable route failed; the message lists why, route by route. The message is stored (a
    coach answer's or a failed upload's error) and goes into a handover, so any URL in it loses its
    credentials (`without_url_secrets`)."""

    def __init__(self, message: str = "") -> None:
        super().__init__(without_url_secrets(message))


class OutputTruncated(ModelError):
    """The answer ran past the task's `max_tokens` (on some route): asking the same again gets the same."""


OutputT = TypeVar("OutputT", str, dict[str, Any])


@dataclass
class Result(Generic[OutputT]):
    """The model's answer: text, or the JSON object a schema asked for; and the route of the model that
    answered (`anthropic/…`, `local/…`), which is the fallback model when Anthropic's server-side
    fallback served the request."""

    output: OutputT
    model: str


@dataclass(frozen=True)
class _Call:
    """One request to a model, whichever route serves it."""

    system: str
    messages: Sequence[ChatMessage]
    schema: JSONSchema | None
    images: Sequence[Attachment] | None
    cfg: Route
    cache_images: bool = False


def models_usable(policy: str) -> bool:
    """Whether an organization's model policy leaves a model to ask: not `off`, and not `local`
    without a local endpoint, which behaves as off (SPEC 3.3)."""
    return policy != ModelPolicy.OFF and (policy != ModelPolicy.LOCAL or bool(get_settings().local_model_base_url))


def _routes_for(task: str, policy: str, chosen: str | None = None) -> list[str]:
    """The routes to try for `task`, in order: its primary (or the Claude model an admin `chosen`
    for it), then its fallback, each only when the policy and the server allow it."""
    r = routing().get(task)
    if not r:
        raise ModelDisabled(f"No route for {task}")
    candidates = [f"{ANTHROPIC_PROVIDER}/{chosen}" if chosen else r.get("primary"), r.get("fallback")]
    s = get_settings()
    out: list[str] = []
    for c in candidates:
        if not c:
            continue
        provider = c.split("/", 1)[0]
        if policy == ModelPolicy.LOCAL and provider != LOCAL_PROVIDER:
            continue
        if provider == LOCAL_PROVIDER and not s.local_model_base_url:
            continue
        out.append(c)
    if not out:
        raise ModelDisabled(f"No usable model for {task} under policy {policy}")
    return out


def _extract_json(text: str) -> dict[str, Any]:
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("{") :]
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < 0:
        raise ValueError("no JSON object in output")
    data = json.loads(text[start : end + 1])
    if not isinstance(data, dict):  # never: the text runs from "{" to "}"
        raise ValueError("no JSON object in output")
    return data


def _validate(data: object, schema: JSONSchema) -> None:
    """Minimal JSON-schema check for the shapes we request (objects, arrays, strings)."""
    if schema.get("type") != JSON_OBJECT:
        return
    if not isinstance(data, dict):
        raise ValueError("expected object")
    for k in schema.get("required", []):
        if k not in data:
            raise ValueError(f"missing {k}")
    for k, sub in schema.get("properties", {}).items():
        if k in data:
            _validate_property(k, data[k], sub)


def _validate_property(key: str, value: object, schema: JSONSchema) -> None:
    kind = schema.get("type")
    if kind == JSON_STRING and not isinstance(value, str):
        raise ValueError(f"{key} must be a string")
    if kind != JSON_ARRAY:
        return
    if not isinstance(value, list):
        raise ValueError(f"{key} must be an array")
    for item in value:
        _validate(item, schema.get("items", {}))  # checks object items; other items pass


def _result(text: str, route: str, schema: JSONSchema | None) -> Result[str] | Result[dict[str, Any]]:
    if schema:
        data = _extract_json(text)
        _validate(data, schema)
        return Result(data, route)
    return Result(text.strip(), route)


# ---- Claude ---------------------------------------------------------------------------------


def _claude_reads(mime: str) -> TypeGuard[ClaudeImageType]:
    """Whether the Messages API reads images of this type."""
    return mime in CLAUDE_IMAGE_TYPES


def _claude_attachment(data: bytes, mime: str) -> BetaImageBlockParam | BetaRequestDocumentBlockParam:
    """A PDF or image as a content block.

    Raises:
        ModelError: The API cannot read this type, so the call is not made.
    """
    if mime == PDF_MIME:
        b64 = base64.standard_b64encode(data).decode()
        return {"type": "document", "source": {"type": "base64", "media_type": PDF_MIME, "data": b64}}
    if not _claude_reads(mime):
        raise ModelError(f"Claude cannot read {mime} images; upload a PNG, JPEG, GIF or WebP")
    source: BetaBase64ImageSourceParam = {
        "type": "base64",
        "media_type": mime,
        "data": base64.standard_b64encode(data).decode(),
    }
    return {"type": "image", "source": source}


def _claude_messages(call: _Call) -> list[BetaMessageParam]:
    """The conversation for the Messages API; attachments go before the first message's text."""
    msgs: list[BetaMessageParam] = [{"role": m["role"], "content": m["content"]} for m in call.messages]
    if call.images:
        blocks: list[BetaTextBlockParam | BetaImageBlockParam | BetaRequestDocumentBlockParam] = [
            _claude_attachment(data, mime) for data, mime in call.images
        ]
        # The prompt cache keeps the conversation up to the last attachment. Only a request with the same
        # schema reads it (the schema adds to the prompt), once an earlier one has begun to answer; a write
        # costs a quarter more, so only a caller repeating one, as the map agent's parts do, asks for it.
        if call.cache_images:
            blocks[-1]["cache_control"] = {"type": "ephemeral"}
        first = msgs[0]
        blocks.append(
            {
                "type": "text",
                "text": first["content"] if isinstance(first["content"], str) else json.dumps(first["content"]),
            }
        )
        msgs[0] = {"role": "user", "content": blocks}
    return msgs


def _claude_output_config(model: str, call: _Call) -> BetaOutputConfigParam:
    output_config: BetaOutputConfigParam = {}
    if call.schema:
        output_config["format"] = {"type": "json_schema", "schema": call.schema}
    effort = call.cfg.get("effort")
    if effort and not model.startswith(NO_EFFORT_MODEL_PREFIXES):
        output_config["effort"] = effort
    return output_config


def _server_fallback(model: str) -> bool:
    """Whether the model offers Anthropic's server-side fallback."""
    return model in SERVER_FALLBACK_MODELS or model.startswith(SERVER_FALLBACK_PREFIX)


def _served_by(resp: BetaMessage, model: str) -> str:
    """The Claude model that answered: `model`, unless Anthropic's server-side fallback served the request,
    which the response's usage says with a `fallback_message` iteration naming the model."""
    served = [i.model for i in resp.usage.iterations or [] if i.type == FALLBACK_ITERATION]
    return served[-1] if served else model


def _claude_text(resp: BetaMessage, schema: JSONSchema | None) -> str:
    if resp.stop_reason == STOP_REFUSAL:
        category = resp.stop_details.category if resp.stop_details else None
        raise ModelError("the model declined this request" + (f" ({category})" if category else ""))
    text = "".join(b.text for b in resp.content if b.type == TEXT_BLOCK)
    if resp.stop_reason == STOP_MAX_TOKENS and schema:
        raise OutputTruncated("output truncated")
    return text


# ---- local (OpenAI-compatible) --------------------------------------------------------------


def _local_attachment(data: bytes, mime: str) -> LocalImagePart:
    if mime == PDF_MIME:
        raise ModelError("the local model cannot read PDFs; upload a PNG or JPG")
    return {
        "type": "image_url",
        "image_url": {"url": f"data:{mime};base64,{base64.standard_b64encode(data).decode()}"},
    }


def _local_message(m: ChatMessage, images: Sequence[Attachment] | None) -> LocalMessage:
    """One chat message; the first carries the attachments as image parts before its text."""
    if not images:
        return {"role": m["role"], "content": m["content"]}
    parts: list[LocalTextPart | LocalImagePart] = [_local_attachment(data, mime) for data, mime in images]
    parts.append({"type": "text", "text": m["content"]})
    return {"role": m["role"], "content": parts}


def _local_request(model: str, call: _Call) -> LocalRequest:
    msgs: list[LocalMessage] = [{"role": "system", "content": call.system}]
    msgs += [_local_message(m, call.images if i == 0 else None) for i, m in enumerate(call.messages)]
    body: LocalRequest = {"messages": msgs, "max_tokens": call.cfg.get("max_tokens", DEFAULT_MAX_TOKENS)}
    name = None if model == DEFAULT_LOCAL_MODEL else model
    if name:
        body["model"] = name
    if call.schema:
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "out", "schema": call.schema}}
    return body


def _local(model: str, call: _Call) -> str:
    """Ask the organization's OpenAI-compatible endpoint."""
    s = get_settings()
    base_url = s.local_model_base_url
    if not base_url:  # never: `_routes_for` skips local routes without an endpoint
        raise ModelError("no local model endpoint is configured")
    body = _local_request(model, call)
    headers = {"Authorization": f"Bearer {s.local_model_api_key}"} if s.local_model_api_key else {}
    try:
        r = httpx.post(
            base_url.rstrip("/") + "/chat/completions", json=body, headers=headers, timeout=MODEL_TIMEOUT_SECONDS
        )
        r.raise_for_status()
        content: object = r.json()["choices"][0]["message"]["content"]  # untyped JSON from the endpoint
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as e:
        # TypeError: a body of another shape (a list, a null choice); ValueError: no JSON at all
        raise ModelError(f"local model error: {e}") from e
    if not content:
        return ""
    if not isinstance(content, str):
        raise ModelError("local model error: the answer has no text content")
    return content


class Adapter:
    """Sends an agent's request to the models its organization's policy allows, in route order.

    Raises:
        ModelDisabled: The organization's model policy is off.
    """

    def __init__(self, policy: str, models: object = None) -> None:
        """`models` is the organization's `models` setting: the Claude model an admin chose per task."""
        if policy == ModelPolicy.OFF:
            raise ModelDisabled("Model policy is off")
        self.policy = policy
        self.models = chosen_models(models)
        self._anthropic: anthropic.Anthropic | None = None

    def _claude(self, model: str, call: _Call) -> tuple[str, str]:
        """Claude's answer, and the model that gave it (`_served_by`)."""
        # Imported here so that only a Claude call pays for it: at the top it doubles the app's
        # start-up, 0.8 s to 1.8 s (measured 2026-10-01).
        import anthropic  # pylint: disable=import-outside-toplevel  # 1 s import, paid on first use

        output_config = _claude_output_config(model, call)
        messages = _claude_messages(call)
        try:
            if self._anthropic is None:
                key = get_settings().anthropic_api_key
                self._anthropic = anthropic.Anthropic(api_key=key or None, timeout=MODEL_TIMEOUT_SECONDS)
            fallback = _server_fallback(model)
            resp = self._anthropic.beta.messages.create(
                model=model,
                max_tokens=call.cfg.get("max_tokens", DEFAULT_MAX_TOKENS),
                system=call.system,
                messages=messages,
                output_config=output_config if output_config else anthropic.omit,
                betas=[SERVER_FALLBACK_BETA] if fallback else anthropic.omit,
                fallbacks=DEFAULT_FALLBACK if fallback else anthropic.omit,
            )
        except anthropic.RateLimitError as e:
            raise ModelError(f"rate limited: {e.message}") from e
        except anthropic.APIStatusError as e:
            raise ModelError(f"API error {e.status_code}: {e.message}") from e
        except anthropic.APIConnectionError as e:
            raise ModelError(f"connection error: {e}") from e
        except (anthropic.AnthropicError, TypeError) as e:
            # No API key (the SDK raises TypeError), or an answer the SDK can't read: no model answered.
            raise ModelError(f"the Claude API could not be asked: {e}") from e
        return _claude_text(resp, call.schema), _served_by(resp, model)

    def _send(self, route: str, call: _Call) -> tuple[str, str]:
        """Ask the route's model; its answer, and the route of the model that gave it."""
        provider, model = route.split("/", 1)
        if provider != ANTHROPIC_PROVIDER:
            return _local(model, call), route
        text, served = self._claude(model, call)
        return text, f"{provider}/{served}"

    def _ask(self, route: str, call: _Call, errors: list[ModelError]) -> Result[str] | Result[dict[str, Any]] | None:
        """Try one route (twice, when its structured output is invalid); record why it failed in `errors`."""
        for _ in range(ATTEMPTS_PER_ROUTE):
            try:
                text, answered = self._send(route, call)
                return _result(text, answered, call.schema)
            except ValueError as e:  # json.JSONDecodeError included
                errors.append(ModelError(f"{route}: invalid structured output ({e})"))
            except ModelError as e:
                errors.append(type(e)(f"{route}: {e}"))
                return None
        return None

    @overload
    def complete(
        self,
        task: str,
        system: str,
        messages: Sequence[ChatMessage],
        *,
        schema: None = None,
        images: Sequence[Attachment] | None = None,
        cache_images: bool = False,
    ) -> Result[str]: ...

    @overload
    def complete(
        self,
        task: str,
        system: str,
        messages: Sequence[ChatMessage],
        *,
        schema: JSONSchema,
        images: Sequence[Attachment] | None = None,
        cache_images: bool = False,
    ) -> Result[dict[str, Any]]: ...

    def complete(
        self,
        task: str,
        system: str,
        messages: Sequence[ChatMessage],
        *,
        schema: JSONSchema | None = None,
        images: Sequence[Attachment] | None = None,
        cache_images: bool = False,
    ) -> Result[str] | Result[dict[str, Any]]:
        """Text, or (with `schema`) the JSON object the model returned, checked against it; with
        `cache_images`, the attachments are marked for Claude's prompt cache.

        Raises:
            ModelDisabled: No route for the task is usable under the policy.
            ModelError: Every usable route failed; `OutputTruncated` when one of them ran out of room.
        """
        call = _Call(system, messages, schema, images, routing().get(task, {}), cache_images)
        errors: list[ModelError] = []
        for route in _routes_for(task, self.policy, self.models.get(task)):
            result = self._ask(route, call, errors)
            if result is not None:
                return result
        failed = OutputTruncated if any(isinstance(e, OutputTruncated) for e in errors) else ModelError
        raise failed("; ".join(str(e) for e in errors) or "no model answered")
