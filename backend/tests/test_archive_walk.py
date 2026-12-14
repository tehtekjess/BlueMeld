"""Every route that changes something answers 409 "The incident is archived, so it is read-only" while
the organization is archived, to every caller the authorization matrix has a column for (SPEC 2.20),
apart from the routes still allowed (`STILL_ALLOWED`, which `test_archive.py` tests) and, to the admin,
the routes still allowed to them alone (`ADMIN_ONLY`). The first-run setup's routes change no
organization: they answer 404 while the server has any, archived or not (`NO_ORGANIZATION`, SPEC 7).
The walk sends the matrix's requests (`authz_walk.py`), so a new route is walked as soon as it has its
row, and the routes marked `writable_when_archived` must be exactly the allowed ones."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

import pytest
from fastapi.routing import APIRoute, iter_route_contexts

from bluemeld.core.principal import ARCHIVED_MESSAGE, SAFE_METHODS, is_writable_when_archived
from bluemeld.firstrun.service import ALREADY_SET_UP

from authz_matrix import MATRIX
from authz_requests import NOT_WALKED, route_of
from authz_walk import COLUMNS, SIGNED_OUT, World, build_world, send

# The routes that may still change something while the incident is archived (SPEC 2.20): a person's
# own session, view, picture and coach, unarchiving, and the admin's control of access and configuration.
STILL_ALLOWED = frozenset(
    {
        "POST /v1/auth/logout",
        "PATCH /v1/me",
        "POST /v1/me/picture",
        "DELETE /v1/me/picture",
        "PUT /v1/me/coach",
        "POST /v1/investigations/{inv_id}/presence",
        "POST /v1/admin/organization/unarchive",
        "PUT /v1/admin/organization",
        "POST /v1/admin/users",
        "PATCH /v1/admin/users/{user_id}",
        "DELETE /v1/admin/users/{user_id}/picture",
        "POST /v1/admin/import/users",
        "POST /v1/admin/api-clients",
        "PATCH /v1/admin/api-clients/{client_id}",
        "POST /v1/admin/api-clients/{client_id}/rotate",
        "POST /v1/admin/webhooks",
        "PATCH /v1/admin/webhooks/{hook_id}",
        "DELETE /v1/admin/webhooks/{hook_id}",
        "POST /v1/admin/webhooks/{hook_id}/test",
    }
)
# The routes still allowed to the admin alone (SPEC 2.20): a board's legal hold, which the purge needs lifted.
# Everyone else is refused as archived, which the walk checks.
ADMIN_ONLY = frozenset({"PUT /v1/investigations/{inv_id}/legal-hold"})
# The first-run setup's routes, which act on no organization: once the server has one, archived or
# not, they are gone (404 "BlueMeld is already set up"), which the walk checks instead.
NO_ORGANIZATION = frozenset({"POST /v1/setup/code", "POST /v1/setup"})
ADMIN: Final = "A"
# Every matrix row that changes something, apart from those.
CHANGES = [
    key
    for key in MATRIX
    if route_of(key).split(" ", 1)[0] not in SAFE_METHODS
    and route_of(key) not in NOT_WALKED
    and route_of(key) not in STILL_ALLOWED
    and route_of(key) not in ADMIN_ONLY
    and route_of(key) not in NO_ORGANIZATION
]
ADMIN_ONLY_CHANGES = [key for key in MATRIX if route_of(key) in ADMIN_ONLY]
SETUP_CHANGES = [key for key in MATRIX if route_of(key) in NO_ORGANIZATION]
SIGNED_IN = [column for column in COLUMNS if column != SIGNED_OUT]
# The callers the quick walk sends as: the admin, who may change the most, and a service account
# holding every scope.
QUICK_COLUMNS = ("A", "S")


def _archived_world(app, demo, db, client_for, columns: Sequence[str]) -> World:
    """The walk's world with its callers signed in (a service account is registered as it signs in,
    which archiving would refuse), then archived."""
    world = build_world(app, demo, db, client_for)
    for column in columns:
        world.caller(column)
    world.admin.ok("post", "/v1/admin/organization/archive")
    return world


def _not_refused(world: World, column: str) -> list[str]:
    """Each change the caller asked for that was not refused as archived."""
    caller = world.caller(column)
    found = []
    for key in CHANGES + ([] if column == ADMIN else ADMIN_ONLY_CHANGES):
        r = send(world, caller, key)
        if r.status_code != 409 or r.json().get("detail") != ARCHIVED_MESSAGE:
            found.append(f"{column} {key}: {r.status_code} {r.text[:120]}")
    return found


def test_the_walk_covers_every_change():
    assert len(CHANGES) > 150


def test_the_routes_marked_writable_while_archived_are_the_allowed_ones(app):
    marked = {
        f"{method} {rc.path}"
        for rc in iter_route_contexts(app.routes)
        if isinstance(rc.original_route, APIRoute) and is_writable_when_archived(rc.original_route.endpoint)
        for method in rc.methods or ()
    }

    assert marked == STILL_ALLOWED | ADMIN_ONLY
    assert len(ADMIN_ONLY_CHANGES) == len(ADMIN_ONLY)


def test_every_change_is_refused_to_the_admin_and_a_service_account(app, demo, db, client_for):
    world = _archived_world(app, demo, db, client_for, QUICK_COLUMNS)

    wrong = [problem for column in QUICK_COLUMNS for problem in _not_refused(world, column)]

    assert not wrong, "\n".join(wrong)


@pytest.mark.slow
@pytest.mark.parametrize("column", SIGNED_IN)
def test_every_change_is_refused_to_every_caller(app, demo, db, client_for, column):
    world = _archived_world(app, demo, db, client_for, [column])

    wrong = _not_refused(world, column)

    assert not wrong, "\n".join(wrong)


def test_the_setup_is_gone_whoever_asks_while_the_incident_is_archived(app, demo, db, client_for):
    world = _archived_world(app, demo, db, client_for, [*QUICK_COLUMNS, SIGNED_OUT])

    callers = (*QUICK_COLUMNS, SIGNED_OUT)
    responses = [send(world, world.caller(column), key) for column in callers for key in SETUP_CHANGES]

    assert len(SETUP_CHANGES) == len(NO_ORGANIZATION)
    assert {(r.status_code, r.json()["detail"]) for r in responses} == {(404, ALREADY_SET_UP)}
    assert len(responses) == len(callers) * len(NO_ORGANIZATION)


def test_signed_out_callers_are_still_told_to_sign_in(app, demo, db, client_for):
    world = _archived_world(app, demo, db, client_for, [SIGNED_OUT])

    assert {send(world, world.caller(SIGNED_OUT), key).status_code for key in CHANGES} == {401}
