"""Error messages people see (SPEC 6.5; docs/style/README.md §7): every `detail` the API sends
is a complete sentence in plain language, shown to the user as written.

The source check walks every message a route can raise. The API checks cover what the framework
answers before a route runs (a body or parameter of the wrong shape, an unknown address, a method
a path does not take) and errors raised by parsers and libraries, whose own text names internals."""

from __future__ import annotations

import ast
import io
import json
import logging
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Final

import pytest
from fastapi.testclient import TestClient

import bluemeld
from bluemeld.admin.routes import catalog
from bluemeld.core.request_errors import (
    UNREADABLE_VALUE,
    InputError,
    status_sentence,
    validation_sentence,
    value_error_detail,
)
from bluemeld.seed.attack import NO_TECHNIQUES

from helpers import new_board

SOURCE: Final = Path(bluemeld.__file__).parent
# The calls that carry a message for the user, and which argument holds it.
MESSAGE_ARGUMENT: Final = {"HTTPException": 1, "not_found": 0, "forbidden": 0, "require": 1}
PLACEHOLDER: Final = "{}"
# Shapes of a message that is not a sentence: a fragment, or an internal name as its subject.
FRAGMENTS: Final = {
    "starts like a label": re.compile(r"^(Unknown|Bad|Empty|Invalid|Missing|Duplicate)\b"),
    "a heading, not a sentence": re.compile(r"^(?!.*\b(is|are|was)\b)[A-Z][\w ]* (not found|required|only|in use)$"),
    "one or two words": re.compile(r"^\S+( \S+)?$"),
    "an internal name as the subject": re.compile(r"^[a-z]+_[a-z_]+ (is|are) "),
    "a bare status": re.compile(r"^(Already|Not) \w+( \w+)?$"),
}


def _text(node: ast.expr) -> str | None:
    """A message's text, with `{}` for each value an f-string puts in; None when it is not a literal."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return "".join(str(v.value) if isinstance(v, ast.Constant) else PLACEHOLDER for v in node.values)
    return None


def _call_name(call: ast.Call) -> str | None:
    func = call.func
    return func.id if isinstance(func, ast.Name) else func.attr if isinstance(func, ast.Attribute) else None


def _message(call: ast.Call) -> ast.expr | None:
    position = MESSAGE_ARGUMENT.get(_call_name(call) or "")
    if position is None:
        return None
    keyword = next((k.value for k in call.keywords if k.arg in {"detail", "msg", "what"}), None)
    return call.args[position] if len(call.args) > position else keyword


def _calls(path: Path) -> Iterator[ast.Call]:
    return (node for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))) if isinstance(node, ast.Call))


def _messages() -> Iterator[tuple[str, str]]:
    """Every literal message in the backend, with where it is (`module.py:line`)."""
    for path in sorted(SOURCE.rglob("*.py")):
        for call in _calls(path):
            arg = _message(call)
            text = _text(arg) if arg is not None else None
            if text is not None:
                yield f"{path.relative_to(SOURCE).as_posix()}:{call.lineno}", text


def _problems(text: str) -> list[str]:
    starts_well = text[:1].isupper() or text[:1].isdigit() or text.startswith(('"', PLACEHOLDER, "#"))
    found = [name for name, shape in FRAGMENTS.items() if shape.search(text)]
    return found if starts_well else ["starts in lower case", *found]


# ---- every message a route raises ----------------------------------------------------------


@pytest.mark.unit
def test_the_source_check_sees_the_messages():
    assert len(dict(_messages())) > 300


@pytest.mark.regression
def test_every_message_a_route_raises_is_a_sentence():
    """Regression: details such as "Resolved", "Unknown card", "Bad CIDR", "Admin only", "Name
    required" and "kind is named or cluster" were fragments or named internal fields."""
    problems = {where: _problems(text) for where, text in _messages() if _problems(text)}

    assert not problems, problems


# ---- what the framework answers -------------------------------------------------------------


@pytest.mark.regression
def test_a_field_of_the_wrong_type_is_named_in_a_sentence(demo, client_for):
    """Regression: pydantic's "Input should be a valid list" did not say which field."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)

    r = lee.post(f"/v1/investigations/{b['id']}/cards", json={"body": "note", "tags": "urgent"})

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == ['The field "tags" must be a list']


@pytest.mark.regression
def test_a_missing_field_is_named_in_a_sentence(demo, client_for):
    """Regression: the detail said only "Field required"."""
    r = client_for("ian").post("/v1/intel/bulletins/from-ttp-reports", json={})

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == ['The field "ttp_report_ids" is required']


@pytest.mark.regression
def test_a_query_parameter_of_the_wrong_type_is_named_in_a_sentence(demo, client_for):
    """Regression: the detail said "Input should be a valid integer, unable to parse string as an integer"."""
    r = client_for("admin").get("/v1/events?limit=many")

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == ['The query parameter "limit" must be a whole number']


@pytest.mark.regression
def test_a_body_that_is_not_json_is_refused_in_a_sentence(demo, client_for):
    """Regression: the detail said "JSON decode error"."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)

    r = lee.post(
        f"/v1/investigations/{b['id']}/cards", content=b'{"body": ', headers={"content-type": "application/json"}
    )

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == ["The request body is not valid JSON"]


@pytest.mark.regression
def test_a_method_a_path_does_not_take_is_refused_in_a_sentence(app):
    """Regression: the detail was Starlette's bare "Method Not Allowed"."""
    r = TestClient(app).put("/v1/health")

    assert (r.status_code, r.json()["detail"]) == (405, "This address does not take PUT requests")


@pytest.mark.regression
def test_an_unknown_api_address_is_refused_in_a_sentence(app):
    """Regression: the detail was "Not found"."""
    r = TestClient(app).get("/v1/no-such-thing")

    assert (r.status_code, r.json()["detail"]) == (404, "There is nothing at this address")


# ---- what parsers and libraries raise -------------------------------------------------------


def _attack_file(content: bytes) -> dict[str, tuple[str, io.BytesIO, str]]:
    return {"file": ("enterprise-attack.json", io.BytesIO(content), "application/json")}


@pytest.mark.regression
def test_a_value_error_bluemeld_did_not_mean_for_people_gets_a_general_sentence(demo, client_for, monkeypatch, caplog):
    """Regression: every ValueError that reached the edge was answered with Python's own text (a
    UnicodeEncodeError's message reached people this way). The text is now only logged."""

    def fails_inside(*_args: object) -> tuple[int, str]:
        raise ValueError("invalid literal for int() with base 10: 'x' (in _collection_version)")

    monkeypatch.setattr(catalog, "import_stix_bundle", fails_inside)

    with caplog.at_level(logging.WARNING, logger="bluemeld"):
        r = client_for("admin").post("/v1/admin/attack/import", files=_attack_file(b"{}"))

    assert (r.status_code, r.json()["detail"]) == (422, UNREADABLE_VALUE)
    assert "_collection_version" in caplog.text


def test_a_message_bluemeld_raises_for_people_is_shown_as_written(demo, client_for):
    r = client_for("admin").post("/v1/admin/attack/import", files=_attack_file(b'{"type": "bundle", "objects": []}'))

    assert (r.status_code, r.json()["detail"]) == (422, NO_TECHNIQUES)


@pytest.mark.regression
def test_a_file_that_is_not_utf8_is_refused_in_plain_words(demo, client_for):
    """Regression: the detail was the codec's own message ("'utf-8' codec can't decode byte ...")."""
    r = client_for("admin").post("/v1/admin/attack/import", files=_attack_file(b'{"name": "\x80"}'))

    assert (r.status_code, r.json()["detail"]) == (422, "The file is not UTF-8 text")


@pytest.mark.regression
def test_an_ioc_file_that_is_not_json_says_where_it_breaks(demo, client_for):
    """Regression: the detail was "Bad JSON: " and the parser's own message."""
    lee = client_for("lee")
    files = {"file": ("iocs.json", io.BytesIO(b'{"type": "bundle", "objects": [}'), "application/json")}

    r = lee.post(f"/v1/workspaces/{demo['ws']['blue-1'].id}/observables/import", files=files)

    assert (r.status_code, r.json()["detail"]) == (422, "The file is not valid JSON (line 1, column 32)")


@pytest.mark.unit
@pytest.mark.parametrize(
    "exc, detail",
    [
        (InputError("The file has no rows; add one"), "The file has no rows; add one"),
        (json.JSONDecodeError("Expecting value", "{\n  x", 4), "The file is not valid JSON (line 2, column 3)"),
        (UnicodeDecodeError("utf-8", b"\xff", 0, 1, "invalid start byte"), "The file is not UTF-8 text"),
        (ValueError("invalid literal for int() with base 10: 'x'"), UNREADABLE_VALUE),
    ],
    ids=["bluemeld's own", "json", "not utf-8", "a library's"],
)
def test_a_value_error_at_the_edge_is_answered_in_plain_words(exc, detail):
    assert value_error_detail(exc) == detail


@pytest.mark.unit
@pytest.mark.parametrize(
    "error, sentence",
    [
        ({"type": "missing", "loc": ("body", "title"), "msg": "Field required"}, 'The field "title" is required'),
        (
            {"type": "int_parsing", "loc": ("body", "stages", 0, "rank"), "msg": "Input should be a valid integer"},
            'The field "stages[0].rank" must be a whole number',
        ),
        (
            {"type": "string_too_long", "loc": ("query", "q"), "msg": "...", "ctx": {"max_length": 300}},
            'The query parameter "q" can have at most 300 characters',
        ),
        ({"type": "model_attributes_type", "loc": ("body",), "msg": "..."}, "The request body must be an object"),
        (
            {"type": "some_new_type", "loc": ("path", "id"), "msg": "Input is odd"},
            'The path parameter "id" is not valid: input is odd',
        ),
        (
            {"type": "string_too_long", "loc": ("body", "title"), "msg": "String is too long"},
            'The field "title" is not valid: string is too long',
        ),
    ],
    ids=["missing", "nested", "with a limit", "whole body", "unknown type", "limit missing from ctx"],
)
def test_a_validation_error_becomes_a_sentence_naming_the_field(error, sentence):
    assert validation_sentence(error) == sentence


@pytest.mark.unit
@pytest.mark.parametrize(
    "status, detail, shown",
    [
        (405, "Method Not Allowed", "This address does not take DELETE requests"),
        (404, "The card was not found", "The card was not found"),
        (409, "Conflict", "Conflict"),
    ],
    ids=["bare phrase", "a route's own detail", "a status with no sentence"],
)
def test_only_bare_status_phrases_are_rewritten(status, detail, shown):
    assert status_sentence(status, detail, "DELETE") == shown
