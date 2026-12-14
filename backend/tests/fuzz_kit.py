"""The API fuzz run's kit (test_api_fuzz.py): the API description as Schemathesis sees it, the
demo's IDs and the hooks that draw them into cases, the callers, and the checks every response
must pass."""

from __future__ import annotations

import copy
import re
import zlib
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, cast

import schemathesis
from fastapi import FastAPI
from hypothesis import strategies as st
from schemathesis.checks import not_a_server_error
from schemathesis.core import NOT_SET
from schemathesis.core.failures import AcceptedNegativeData
from schemathesis.generation.meta import CoverageScenario, TestPhase
from schemathesis.specs.openapi.checks import (
    content_type_conformance,
    negative_data_rejection,
    response_schema_conformance,
    status_code_conformance,
)
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.actions.models import ActionRequest
from bluemeld.boards.models import Card, Event, Evidence, Investigation, Tactic, Technique
from bluemeld.cop.models import CopSystem
from bluemeld.core.principal import CSRF_HEADER, SESSION_COOKIE
from bluemeld.environment.models import EnvBaseline, EnvSubnet, System
from bluemeld.linkchart.models import Question
from bluemeld.observables.models import Observable
from bluemeld.plan.models import PlanHypothesis, PlanKnown, PlanQuestion
from bluemeld.plan.row_models import PlanRow, PlanStep
from bluemeld.reports.models import ReviewGap, Version
from bluemeld.requirements.models import Requirement
from bluemeld.ttp.models import ThreatActor, TTPReport

from conftest import Demo, UserClient
from tenancy_walk import blue1_ids

# The API's areas (its OpenAPI tags): one test each, so that each starts from a fresh demo.
AREAS: Final = (
    "auth",
    "setup",
    "meta",
    "boards",
    "observables",
    "ttp",
    "reports",
    "actions",
    "bulletins",
    "environment",
    "agents",
    "integrations",
    "cop",
    "link chart",
    "requirements",
    "plan",
    "admin",
)
NOT_FUZZED: Final = {
    ("get", "/v1/stream"): "an event stream stays open until the client leaves",
    ("post", "/v1/auth/logout"): "it ends the session the run calls with",
    ("post", "/v1/admin/organization/archive"): "every later change in the run would answer 409 (SPEC 2.20)",
}

# ---- the demo's IDs ---------------------------------------------------------------------------

# Up to this many objects of each kind join blue1_ids()'s one, in a fixed order, so runs repeat.
POOL_SIZE: Final = 4
# An ID that doesn't exist: a demo ID with its tail replaced, so it keeps its prefix and length.
UNKNOWN_TAIL: Final = 6
UNKNOWN_NUMBER: Final = 999_999_999
# Longer than any text column holds (the longest, an observable's value, holds 1,000); one valid
# random case in LENGTHEN_ONE_IN has its text fields made this long.
LONG_TEXT: Final = 2000
LENGTHEN_ONE_IN: Final = 3
# The kinds of environment row (`/environment/{kind}`).
ENV_KINDS: Final = ("services", "subnets", "trusts", "baselines")
# The users whose accounts the admin's calls may change. No caller is among them, so a generated
# "deactivate" can't sign the run out.
CHANGEABLE_USERS: Final = ("alice", "bob")
# Path parameters that take another's IDs.
SAME_POOL: Final = {"other_id": "inv_id", "observable_id": "obs_id"}
# The ID fields of a query or a body, and the path parameter whose IDs they take.
FIELD_POOLS: Final = {
    **{name: "ws_id" for name in ("workspace_id", "workspace_ids")},
    **{name: "inv_id" for name in ("investigation_id", "board_ids")},
    **{name: "card_id" for name in ("card_id", "card_ids", "reply_to_id")},
    **{name: "event_id" for name in ("event_id", "event_ids")},
    **{name: "ev_id" for name in ("evidence_id", "evidence_ids")},
    **{name: "obs_id" for name in ("observable_id", "observable_ids", "target_observable_id")},
    **{name: "system_id" for name in ("system_id", "system_ids", "target_system_id", "runs_on_id")},
    **{name: "ttp_id" for name in ("ttp_report_id", "ttp_report_ids", "source_ttp_report_ids")},
    **{name: "ver_id" for name in ("version_id", "version_ids")},
    **{name: "actor_id" for name in ("actor_id", "threat_actor_id")},
    **{name: "cop_id" for name in ("cop_system_id", "cop_system_ids")},
    **{name: "user_id" for name in ("user_id", "for_user_id")},
    "attack_id": "attack_id",
    "campaign_id": "campaign_id",
    "bulletin_id": "bul_id",
    "release_id": "release_id",
    "review_id": "review_id",
    "remediation_id": "rem_id",
    **{name: "req_id" for name in ("requirement_id", "requirement_ids")},
    **{name: "hyp_id" for name in ("hypothesis_id", "hypothesis_ids")},
    "plan_question_id": "pq_id",
    # a question's investigations, or an investigation's questions
    **{name: "plan_link" for name in ("add", "remove")},
}

# ---- the checks -------------------------------------------------------------------------------

LEAK_PATTERNS: Final = (
    re.compile(r"Traceback \(most recent call last\)"),
    re.compile(r'File "[^"]+\.py", line \d+'),
    re.compile(r"\b(?:sqlalchemy\.exc|psycopg\.errors|sqlite3)\.\w+"),
    re.compile(r"\b(?:IntegrityError|OperationalError|ProgrammingError|DataError)\b"),
)
MULTIPART: Final = "multipart/form-data"
# Schemathesis's check, typed as the function it is (its decorator's type also allows a class).
_negative_data_rejection: Final = cast(Callable[[Any, Any, Any], bool | None], negative_data_rejection)
# A demo ID: a prefix and a ULID (db.new_id).
DEMO_ID: Final = re.compile(r"\b[a-z]+_[0-9A-Z]{26}\b")
# Keywords a mutation that changes a value's type negates.
TYPE_KEYWORDS: Final = frozenset({"type", "anyOf", "oneOf"})
# Text pydantic's lax mode reads as a flag.
LAX_FLAGS: Final = frozenset({"0", "1", "true", "false", "t", "f", "yes", "no", "y", "n", "on", "off"})
NUMBER: Final = re.compile(r"[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?")


def no_stack_trace(_ctx: Any, response: Any, _case: Any) -> None:
    """A response never shows how the server failed: no traceback, no database error."""
    text = response.text_lossy()
    leaked = [p.pattern for p in LEAK_PATTERNS if p.search(text)]
    assert not leaked, f"The response shows server internals ({', '.join(leaked)}): {text[:300]}"


def _lax(value: Any) -> bool:
    """Whether pydantic's lax mode (what FastAPI validates with) reads `value` as a flag or a number:
    a 0 or 1, a whole float, a flag, or a number or flag written as text."""
    if isinstance(value, bool):
        return True
    if isinstance(value, int | float):
        return float(value).is_integer()
    return isinstance(value, str) and (value.strip().lower() in LAX_FLAGS or bool(NUMBER.fullmatch(value.strip())))


def _at(value: Any, path: Sequence[str | int]) -> Any:
    """The value at `path` in a JSON value; None when there is none."""
    for step in path:
        try:
            value = value[step]
        except (KeyError, IndexError, TypeError):
            return None
    return value


def _wrong_typed_values(case: Any) -> list[Any] | None:
    """The values that make a case invalid by their type, or None when something else does."""
    data = case.meta.phase.data
    containers = {"body": case.body, "query": case.query, "path": case.path_parameters}
    if data.mutations:
        if not all(m.operator.value == "change_type" or TYPE_KEYWORDS & set(m.keywords) for m in data.mutations):
            return None
        return [_at(containers.get(m.parameter_location.value), m.path) for m in data.mutations]
    if getattr(data, "scenario", None) != CoverageScenario.INCORRECT_TYPE or data.parameter_location is None:
        return None
    # A body property is named by the schema location (/properties/<name>/...), another parameter by name.
    steps = (data.location or "").split("/")
    name = steps[2] if data.parameter_location.value == "body" and steps[1:2] == ["properties"] else data.parameter
    return [_at(containers.get(data.parameter_location.value), [name])]


def _no_body_sent(case: Any) -> bool:
    """Whether the case sends no body, or a JSON null (which FastAPI reads as none), for a body the
    operation may leave out."""
    body = case.operation.definition.raw.get("requestBody", {})
    return (case.body is None or case.body is NOT_SET) and not body.get("required", False)


def invalid_input_is_refused(ctx: Any, response: Any, case: Any) -> bool | None:
    """Schemathesis's `negative_data_rejection`, less what FastAPI accepts by design: a multipart
    part reaches the server as text whatever type it was generated as; a JSON null for a body that
    may be left out is no body; and pydantic's lax mode reads a 0 or 1 as a flag and a number
    written as text as a number."""
    if case.media_type == MULTIPART or _no_body_sent(case):
        return None
    try:
        result = _negative_data_rejection(ctx, response, case)
    except AcceptedNegativeData:
        values = _wrong_typed_values(case)
        if values is None or not all(_lax(v) for v in values):
            raise
        return None
    return result


# What every response must pass. A workflow's steps (the stateful run) are valid calls along
# links, and Schemathesis can label one "invalid" that has nothing to make invalid, so they skip
# the check for refused input; the stateless run covers it.
WORKFLOW_CHECKS: Final = [
    not_a_server_error,
    status_code_conformance,
    content_type_conformance,
    response_schema_conformance,
    no_stack_trace,
]
CHECKS: Final = [*WORKFLOW_CHECKS, invalid_input_is_refused]


@dataclass(frozen=True)
class Caller:
    """A signed-in demo user, as their requests carry it: the session cookie and the CSRF header."""

    name: str
    cookies: dict[str, str]
    headers: dict[str, str]


def caller(name: str, client: UserClient) -> Caller:
    """The demo user `name`, signed in as `client`."""
    token = client.http.cookies.get(SESSION_COOKIE)
    assert token and client.csrf
    return Caller(name, {SESSION_COOKIE: token}, {CSRF_HEADER: client.csrf})


def _callers_of(case: Any, callers: Sequence[Caller], names: Mapping[str, str]) -> Sequence[Caller]:
    """Who sends `case`: everyone for an operation's first, plain valid case; else one caller,
    picked by the case's content."""
    if getattr(case.meta.phase.data, "scenario", None) == CoverageScenario.DEFAULT_POSITIVE_TEST:
        return callers
    return [callers[content_hash(case, names) % len(callers)]]


def call_as_callers(case: Any, callers: Sequence[Caller], names: Mapping[str, str]) -> None:
    """Send the case as its callers (`_callers_of`), and check every response."""
    for caller in _callers_of(case, callers, names):
        response = case.call(cookies=caller.cookies, headers=caller.headers)
        case.validate_response(response, checks=CHECKS, headers=caller.headers)


# ---- drawing IDs from the demo ----------------------------------------------------------------


def _demo_ids(db: Session, demo: Demo) -> dict[str, list[str]]:
    """A few of the demo's objects of each kind, in an order that doesn't depend on their IDs."""
    ws1 = demo["ws"]["blue-1"].id

    def ids(column: Any, *where: Any, order: Sequence[Any]) -> list[str]:
        return [str(v) for v in db.scalars(select(column).where(*where).order_by(*order).limit(POOL_SIZE))]

    return {
        "ws_id": [demo["ws"][slug].id for slug in sorted(demo["ws"])],
        "inv_id": ids(Investigation.id, order=[Investigation.title]),
        "card_id": ids(Card.id, Card.deleted_at.is_(None), order=[Card.created_at]),
        "event_id": ids(Event.id, order=[Event.created_at]),
        "ev_id": ids(Evidence.id, order=[Evidence.created_at]),
        "obs_id": ids(Observable.id, Observable.workspace_id == ws1, order=[Observable.value, Observable.type]),
        "system_id": ids(System.id, System.workspace_id == ws1, order=[System.label]),
        "ar_id": ids(ActionRequest.id, order=[ActionRequest.raised_at, ActionRequest.target]),
        "ttp_id": ids(TTPReport.id, order=[TTPReport.created_at]),
        "ver_id": ids(Version.id, order=[Version.created_at]),
        "actor_id": ids(ThreatActor.id, order=[ThreatActor.created_at]),
        "question_id": ids(Question.id, order=[Question.created_at]),
        "req_id": ids(Requirement.id, order=[Requirement.position, Requirement.created_at]),
        "known_id": ids(PlanKnown.id, PlanKnown.workspace_id == ws1, order=[PlanKnown.text]),
        "hyp_id": ids(
            PlanHypothesis.id, PlanHypothesis.workspace_id == ws1, order=[PlanHypothesis.state, PlanHypothesis.text]
        ),
        "pq_id": ids(PlanQuestion.id, PlanQuestion.workspace_id == ws1, order=[PlanQuestion.state, PlanQuestion.text]),
        "tactic": ids(Tactic.shortname, order=[Tactic.order]),
        "row_id": ids(PlanRow.id, order=[PlanRow.text]),
        "step_id": ids(PlanStep.id, order=[PlanStep.what, PlanStep.looking_for]),
        "gap_id": ids(ReviewGap.id, order=[ReviewGap.created_at]),
        "cop_id": ids(CopSystem.id, order=[CopSystem.label]),
        "attack_id": ids(Technique.attack_id, order=[Technique.attack_id]),
        "obj_id": ids(EnvSubnet.id, EnvSubnet.workspace_id == ws1, order=[EnvSubnet.cidr])[:1]
        + ids(EnvBaseline.id, EnvBaseline.workspace_id == ws1, order=[EnvBaseline.text])[:1],
        "kind": list(ENV_KINDS),
        "user_id": [demo["users"][name].id for name in CHANGEABLE_USERS],
    }


def id_pools(demo: Demo, db: Session, client_for: Callable[[str], UserClient]) -> dict[str, list[str]]:
    """For each path parameter, the IDs to draw: blue1_ids()'s first (it also makes the objects the
    seed lacks), then `_demo_ids`'s."""
    first = {name: str(v) for name, v in blue1_ids(demo, db, client_for).items() if v is not None}
    first.pop("user_id")  # only CHANGEABLE_USERS
    more = _demo_ids(db, demo)
    pools = {name: list(dict.fromkeys([first[name]] + more.get(name, []))) for name in first}
    pools |= {name: ids for name, ids in more.items() if name not in first}
    pools["plan_link"] = [i for pair in zip(pools["inv_id"], pools["pq_id"], strict=False) for i in pair]
    for alias, name in SAME_POOL.items():
        pools[alias] = list(dict.fromkeys([*pools.get(alias, []), *pools[name]]))
    return pools


def _ids_like(pool: Sequence[str], value: Any) -> list[Any] | None:
    """The pool's IDs, and last one that doesn't exist, as the JSON type of `value`: text, or whole
    numbers for rows numbered by the database. None when `value` is of neither type, or is empty
    text, which an ID field's least length refuses: then it is an invalid value made on purpose, and
    stays (drawn from the pool, the request would be valid and its success read as invalid input
    accepted)."""
    if pool[0].isdigit():
        is_number = isinstance(value, int) and not isinstance(value, bool)
        return [*(int(i) for i in pool), UNKNOWN_NUMBER] if is_number else None
    return [*pool, pool[0][:-UNKNOWN_TAIL] + "0" * UNKNOWN_TAIL] if isinstance(value, str) and value else None


def pick_id(pool: Sequence[str], value: Any) -> st.SearchStrategy[Any]:
    """An ID field's value (or each value of a list): mostly a demo ID; else one that doesn't
    exist, or the value Schemathesis generated."""
    if isinstance(value, list) and value:
        return st.tuples(*(pick_id(pool, v) for v in value)).map(list)
    ids = _ids_like(pool, value)
    if ids is None:
        return st.just(value)
    known, unknown = ids[:-1], ids[-1]
    return st.sampled_from([*known, *known, unknown, value])


def _first(pool: Sequence[str], value: Any) -> Any:
    """An ID field's value (or each value of a list) set to the pool's first ID."""
    if isinstance(value, list):
        return [_first(pool, v) for v in value]
    ids = _ids_like(pool, value)
    return value if ids is None else ids[0]


def _with_ids(values: Any, names: Mapping[str, str], pools: Mapping[str, Sequence[str]]) -> st.SearchStrategy[Any]:
    """`values` (path parameters, a query or a body) with its ID fields drawn from `pools`."""
    if not isinstance(values, dict) or not values:
        return st.just(values)
    return st.fixed_dictionaries(
        {k: pick_id(pools[names[k]], v) if names.get(k) in pools else st.just(v) for k, v in values.items()}
    )


def _first_ids(values: Any, names: Mapping[str, str], pools: Mapping[str, Sequence[str]]) -> Any:
    """`values` with each ID field set to its pool's first ID."""
    if not isinstance(values, dict):
        return values
    return {k: _first(pools[names[k]], v) if names.get(k) in pools else v for k, v in values.items()}


def _lengthened(body: Any) -> Any:
    """`body` with its text fields (not its ID fields) longer than any text column, so that a value
    the API stores with no limit shows on PostgreSQL (SQLite stores text of any length)."""
    if not isinstance(body, dict):
        return body
    return {
        k: (v or "x") * (LONG_TEXT // max(len(v), 1) + 1) if isinstance(v, str) and k not in FIELD_POOLS else v
        for k, v in body.items()
    }


def stable_names(pools: Mapping[str, Sequence[str]]) -> dict[str, str]:
    """A name for each demo ID that is the same in every run (the IDs are new in every run)."""
    return {value: f"{kind}#{i}" for kind, ids in pools.items() for i, value in enumerate(ids)}


def content_hash(case: Any, names: Mapping[str, str]) -> int:
    """A number fixed by the case's content, with the demo's IDs by their `stable_names`, so that a
    case is treated the same in every run, and when Hypothesis replays it."""
    text = repr((case.operation.label, case.path_parameters, case.query, case.body))
    return zlib.crc32(DEMO_ID.sub(lambda m: names.get(m.group(), "?"), text).encode())


def _draw_ids(pools: Mapping[str, Sequence[str]]) -> list[Callable[..., Any]]:
    """The Schemathesis hooks that put the demo's IDs into the cases. A random case draws them; a
    boundary case (the coverage phase, which only `map_case` reaches) takes each pool's first."""
    path_names = {name: name for name in pools}
    names = stable_names(pools)

    def flatmap_path_parameters(_ctx: Any, path_parameters: Any) -> st.SearchStrategy[Any]:
        return _with_ids(path_parameters, path_names, pools)

    def flatmap_query(_ctx: Any, query: Any) -> st.SearchStrategy[Any]:
        return _with_ids(query, FIELD_POOLS, pools)

    def flatmap_body(_ctx: Any, body: Any) -> st.SearchStrategy[Any]:
        return _with_ids(body, FIELD_POOLS, pools)

    def map_case(_ctx: Any, case: Any) -> Any:
        meta = case.meta
        if meta is not None and meta.phase.name == TestPhase.COVERAGE:
            case.path_parameters = _first_ids(case.path_parameters, path_names, pools)
            case.query = _first_ids(case.query, FIELD_POOLS, pools)
            case.body = _first_ids(case.body, FIELD_POOLS, pools)
        elif (
            meta is not None
            and not meta.generation.mode.is_negative
            and content_hash(case, names) % LENGTHEN_ONE_IN == 0
        ):
            case.body = _lengthened(case.body)  # only valid cases: longer text could make an invalid one valid
        return case

    return [flatmap_path_parameters, flatmap_query, flatmap_body, map_case]


# ---- the API description, as the run sees it ------------------------------------------------


def _without_tuples(node: Any) -> Any:
    """The schema with each fixed-length array (`prefixItems`) loosened to "an array of any of these
    items". Schemathesis 4 rewrites `prefixItems` as a draft-4 tuple, then rejects its own rewrite
    as an invalid schema, so it can't check a response that has one."""
    if isinstance(node, list):
        return [_without_tuples(v) for v in node]
    if not isinstance(node, dict):
        return node
    out = {k: _without_tuples(v) for k, v in node.items() if k != "prefixItems"}
    if "prefixItems" in node:
        out["items"] = {"anyOf": _without_tuples(node["prefixItems"])}
    return out


def _operations(doc: Mapping[str, Any], areas: Iterable[str]) -> dict[str, Any]:
    """The paths of `doc`, with only the operations in `areas` that the run calls."""
    wanted = set(areas)
    paths: dict[str, Any] = {}
    for path, ops in doc["paths"].items():
        kept = {m: op for m, op in ops.items() if wanted & set(op.get("tags", ())) and (m, path) not in NOT_FUZZED}
        if kept:
            paths[path] = kept
    return paths


def fuzz_schema(app: FastAPI, pools: Mapping[str, Sequence[str]], areas: Iterable[str] = AREAS) -> Any:
    """The app's API description for Schemathesis: the operations of `areas`, called in process,
    with IDs drawn from `pools`. Unknown query parameters are not generated: FastAPI ignores them."""
    doc = copy.deepcopy(app.openapi())
    schema = schemathesis.openapi.from_dict(_without_tuples({**doc, "paths": _operations(doc, areas)}))
    schema.app = app
    schema.location = app.openapi_url
    schema.config.generation.update(allow_extra_parameters=False)
    for hook in _draw_ids(pools):
        schema.hook(hook)
    return schema
