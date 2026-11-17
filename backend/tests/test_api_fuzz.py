"""Fuzzing the whole HTTP API with Schemathesis, in process, on the demo organization.

Every operation in the API description is called with generated input, valid and invalid on
purpose, by five demo users: a Blue team lead (lee), the Intel lead (ian), Management (mara),
Gold (gus) and the admin. Each operation's first case goes to every user; each later case to one
of them, picked by the case's content (so a replayed case goes to the same user). Path parameters,
and the ID fields of a query or a body, are drawn mostly from the demo's own objects, so that calls
get past "not found", and otherwise from IDs that don't exist. Every response must:

- not be a server error (5xx);
- have a status code and a media type the operation documents, and a body that fits its schema;
- refuse invalid input with a 4xx;
- show no stack trace or database error.

The default run is small: Schemathesis's boundary cases and `FUZZ_EXAMPLES` random cases an
operation, one test per area of the API, and a short stateful run along the links Schemathesis
infers between operations, so that objects one call makes are used by later calls. The deep runs
take many minutes; they are marked slow and run only with BLUEMELD_FUZZ_DEEP=1 (DEV.md, "Testing").
A failure prints a curl command that reproduces it.
"""

from __future__ import annotations

import os
from collections.abc import Sequence
from datetime import timedelta
from typing import Any, Final

import pytest
import schemathesis
from hypothesis import HealthCheck, settings

from bluemeld.agents import adapter

from fuzz_kit import AREAS, WORKFLOW_CHECKS, Caller, call_as_callers, caller, fuzz_schema, id_pools, stable_names

# Who calls: a Blue team 1 lead, the Intel lead, Management, Gold, and the admin.
USERS: Final = ("lee", "ian", "mara", "gus", "admin")
FUZZ_EXAMPLES: Final = 4
DEEP_EXAMPLES: Final = 100
WORKFLOWS: Final = 6
DEEP_WORKFLOWS: Final = 150
WORKFLOW_STEPS: Final = 8
# One case calls its operation once for each of its callers; a case this slow is a finding.
CASE_DEADLINE: Final = timedelta(seconds=10)
DEEP_RUN: Final = pytest.mark.skipif(
    os.environ.get("BLUEMELD_FUZZ_DEEP") != "1", reason="the deep fuzz run: set BLUEMELD_FUZZ_DEEP=1 (DEV.md)"
)
# The deep runs take far longer than the suite's 120 s a test.
DEEP_TIMEOUT: Final = pytest.mark.timeout(3 * 3600)
# Hypothesis's health checks judge the generated data; here a case is slow because of the API.
QUIET: Final = list(HealthCheck)

# ---- fixtures ---------------------------------------------------------------------------------


@pytest.fixture
def models_offline(monkeypatch: pytest.MonkeyPatch) -> None:
    """No call reaches a model, even after a generated admin call turns the model policy on."""

    def offline(*_args: Any, **_kwargs: Any) -> str:
        raise adapter.ModelError("no model in the fuzz run")

    monkeypatch.setattr(adapter.Adapter, "_claude", offline)
    monkeypatch.setattr(adapter, "_local", offline)


@pytest.fixture
def pools(demo, db, client_for) -> dict[str, list[str]]:
    return id_pools(demo, db, client_for)


@pytest.fixture
def names(pools) -> dict[str, str]:
    return stable_names(pools)


@pytest.fixture
def callers(demo, client_for) -> list[Caller]:
    return [caller(name, client_for(name)) for name in USERS]


@pytest.fixture(params=AREAS)
def area_api(request, app, pools, models_offline, replay_player) -> Any:
    return fuzz_schema(app, pools, [request.param])


@pytest.fixture
def whole_api(app, pools, models_offline, replay_player) -> Any:
    return fuzz_schema(app, pools)


area_schema = schemathesis.pytest.from_fixture("area_api")
whole_schema = schemathesis.pytest.from_fixture("whole_api")

# ---- the runs ---------------------------------------------------------------------------------


def test_every_operation_is_in_an_area_the_run_fuzzes(app):
    tags = {tag for ops in app.openapi()["paths"].values() for op in ops.values() for tag in op.get("tags", ())}

    assert tags <= set(AREAS), f"Add these tags to AREAS: {sorted(tags - set(AREAS))}"


@area_schema.parametrize()
@settings(
    max_examples=FUZZ_EXAMPLES, deadline=CASE_DEADLINE, derandomize=True, database=None, suppress_health_check=QUIET
)
def test_operation_keeps_its_contract_for_every_user(case, callers, names):
    call_as_callers(case, callers, names)


@pytest.mark.slow
@DEEP_RUN
@DEEP_TIMEOUT
@whole_schema.parametrize()
@settings(
    max_examples=DEEP_EXAMPLES, deadline=CASE_DEADLINE, derandomize=True, database=None, suppress_health_check=QUIET
)
def test_operation_keeps_its_contract_under_deep_fuzzing(case, callers, names):
    call_as_callers(case, callers, names)


def run_workflows(schema: Any, callers: Sequence[Caller], workflows: int) -> None:
    """Schemathesis's stateful run: chains of calls along the links it infers (an ID one response
    returns is a later call's path parameter), the callers taking turns call by call."""

    class Workflows(schema.as_state_machine()):  # type: ignore[misc]  # a class Schemathesis builds
        """The callers take turns; every response is checked."""

        turn = 0

        def get_call_kwargs(self, case: Any) -> dict[str, Any]:
            who = callers[self.turn % len(callers)]
            self.turn += 1
            return {"cookies": who.cookies, "headers": who.headers}

        @staticmethod
        def validate_response(response: Any, case: Any, additional_checks: Any = None, **kwargs: Any) -> None:
            case.validate_response(response, checks=WORKFLOW_CHECKS, headers=kwargs.get("headers"))

    Workflows.run(
        settings=settings(
            max_examples=workflows,
            stateful_step_count=WORKFLOW_STEPS,
            deadline=None,
            derandomize=True,
            database=None,
            suppress_health_check=QUIET,
        )
    )


def test_workflows_keep_the_contract(whole_api, callers):
    run_workflows(whole_api, callers, WORKFLOWS)


@pytest.mark.slow
@DEEP_RUN
@DEEP_TIMEOUT
def test_workflows_keep_the_contract_under_deep_fuzzing(whole_api, callers):
    run_workflows(whole_api, callers, DEEP_WORKFLOWS)
