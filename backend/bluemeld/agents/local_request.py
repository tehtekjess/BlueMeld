"""The shape of the OpenAI-compatible chat request a `local/…` model route sends (agents/adapter.py)."""

from __future__ import annotations

from typing import Any, Literal

from typing_extensions import Required, TypedDict


class LocalTextPart(TypedDict):
    type: Literal["text"]
    text: str


class LocalImageURL(TypedDict):
    url: str


class LocalImagePart(TypedDict):
    type: Literal["image_url"]
    image_url: LocalImageURL


class LocalMessage(TypedDict):
    role: Literal["system", "user", "assistant"]
    content: str | list[LocalTextPart | LocalImagePart]


class LocalJSONSchema(TypedDict):
    name: str
    schema: dict[str, Any]  # a JSON Schema document


class LocalResponseFormat(TypedDict):
    type: Literal["json_schema"]
    json_schema: LocalJSONSchema


class LocalRequest(TypedDict, total=False):
    messages: Required[list[LocalMessage]]
    max_tokens: Required[int]
    model: str
    response_format: LocalResponseFormat
