"""The model adapter's inputs: defects in reading the routing file and in sending attachments that
stay fixed. The adapter's other behaviour is in tests/test_agents_adapter.py."""

from __future__ import annotations

import re

import pytest

from bluemeld.agents.adapter import Adapter, ChatMessage, ModelError
from bluemeld.agents.routing import routing
from bluemeld.core.models import ModelPolicy

from agents_testkit import FakeClaude, use_models

ASK: list[ChatMessage] = [{"role": "user", "content": "Read the diagram."}]


@pytest.mark.parametrize(
    "text", ['["anthropic/claude-sonnet-5"]', "anthropic/claude-sonnet-5", ""], ids=["list", "text", "empty"]
)
def test_routing_file_that_is_not_a_mapping_is_refused(monkeypatch, tmp_path, text):
    """Regression for KD-4: a routing file whose top level was not a mapping raised AttributeError
    instead of the documented TypeError."""
    path = tmp_path / "routing.conf"
    path.write_text(text, encoding="utf-8")
    use_models(monkeypatch, routing_file=path)

    with pytest.raises(TypeError, match="must map each task to its route"):
        routing()


@pytest.mark.parametrize("mime", ["image/bmp", "image/tiff", "image/svg+xml"])
def test_image_type_the_api_cannot_read_is_refused_before_sending(monkeypatch, mime):
    """Regression for KD-5: an image type the Messages API cannot read was sent as-is and failed
    at the API, instead of being refused before the call."""
    use_models(monkeypatch)
    claude = FakeClaude.install(monkeypatch)
    claude.answer("Which host?")

    with pytest.raises(
        ModelError, match=re.escape(f"Claude cannot read {mime} images; upload a PNG, JPEG, GIF or WebP")
    ):
        Adapter(ModelPolicy.CLOUD).complete("map_agent", "You read network diagrams.", ASK, images=[(b"img", mime)])

    assert not claude.requests
