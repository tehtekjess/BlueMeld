"""How text reaches a model as data (SPEC 5): what people or tools wrote in <untrusted>, the investigator's
question in <question>. The text inside is escaped as HTML escapes it, so it can form no tag at all: it can
neither close its wrapper nor open another."""

from __future__ import annotations

from typing import Final

UNTRUSTED: Final = "untrusted"
QUESTION: Final = "question"
LESS_THAN: Final = "&lt;"
GREATER_THAN: Final = "&gt;"
# What wrapped text may not hold as written: `&` (so an escape the text already holds stays text), `<` and
# `>`, and the characters a model may read as an angle bracket, each escaped as the bracket it looks like.
_ESCAPES: Final = str.maketrans(
    {
        "&": "&amp;",
        "<": LESS_THAN,
        ">": GREATER_THAN,
        "\uff1c": LESS_THAN,  # full-width
        "\uff1e": GREATER_THAN,
        "\ufe64": LESS_THAN,  # small
        "\ufe65": GREATER_THAN,
        "\u2329": LESS_THAN,  # angle brackets
        "\u232a": GREATER_THAN,
        "\u3008": LESS_THAN,  # CJK angle brackets
        "\u3009": GREATER_THAN,
        "\u27e8": LESS_THAN,  # mathematical angle brackets
        "\u27e9": GREATER_THAN,
    }
)


def _wrapped(text: str, tag: str) -> str:
    """Text wrapped in `tag`: `&`, `<` and `>` (and the brackets' look-alikes) escaped as in HTML, and nothing
    else changed, so nothing inside can close the wrapper or open another."""
    return f"<{tag}>\n{text.translate(_ESCAPES)}\n</{tag}>"


def untrusted(text: str) -> str:
    """Text wrapped as data for a model, in <untrusted>: what people or tools wrote."""
    return _wrapped(text, UNTRUSTED)


def question(text: str) -> str:
    """The investigator's question to the coach, in <question>."""
    return _wrapped(text, QUESTION)
