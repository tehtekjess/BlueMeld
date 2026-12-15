"""No route's path is also another's with an id in it (DEV.md, "A new backend route"). Two routes with
the same method and as many segments, which agree everywhere except where one has a word and the other
an id (`{..._id}`, which takes any value), both match a request with that word: the one registered first
answers it, and the API's description promises the other an id it can never be sent. A word beside a
parameter that names one of a fixed set (`{kind}`, `{key}`, `{tactic}`, checked by its handler) is not
an id, and the specific route registered first is the rule there."""

from __future__ import annotations

import re
from collections import defaultdict
from itertools import combinations
from typing import Final

PARAMETER: Final = re.compile(r"^\{(\w+)\}$")
ID_SUFFIX: Final = "_id"


def _is_id(segment: str) -> bool:
    """Whether a path segment is an id parameter, which takes any value."""
    param = PARAMETER.match(segment)
    return param is not None and param.group(1).endswith(ID_SUFFIX)


def _both_match(path_a: str, path_b: str) -> bool:
    """Whether a request with a word where the other path has an id matches both paths: they have as many
    segments, and at each they are the same, or both parameters, or a word and an id."""
    segments_a, segments_b = path_a.split("/"), path_b.split("/")
    if len(segments_a) != len(segments_b):
        return False
    word_against_id = False
    for seg_a, seg_b in zip(segments_a, segments_b, strict=True):
        param_a, param_b = PARAMETER.match(seg_a), PARAMETER.match(seg_b)
        if seg_a == seg_b or (param_a and param_b):
            continue
        if not (_is_id(seg_a) and not param_b) and not (_is_id(seg_b) and not param_a):
            return False
        word_against_id = True
    return word_against_id


def test_no_routes_path_is_another_routes_with_an_id_in_it(shared_app):
    """Regression: `GET /v1/requirements/suggestions` was also `GET /v1/requirements/{req_id}` with the
    id "suggestions", so the API fuzzer's request for a requirement of that id got the list of
    suggestions, which isn't a requirement."""
    by_method: defaultdict[str, list[str]] = defaultdict(list)
    for path, item in shared_app.openapi()["paths"].items():
        for method in item:
            by_method[method].append(path)

    clashes = [
        f"{method.upper()} {a} and {b}"
        for method, paths in by_method.items()
        for a, b in combinations(paths, 2)
        if _both_match(a, b)
    ]

    assert not clashes, "These routes match the same requests:\n" + "\n".join(clashes)
