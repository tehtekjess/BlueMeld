"""Board API: the investigation page (stream + report), list, events, evidence, adjacency.

The routes live in `boards/routes/`, one module per resource; this module gathers them under
`/v1`. No two of their paths overlap, so the order below does not change which route answers.
Observables (the tag menu) are in `observables/`; systems in `environment/`.
"""

from __future__ import annotations

from fastapi import APIRouter

from .routes import (
    boards,
    cards,
    checks,
    events,
    evidence,
    findings,
    links,
    members,
    remediations,
    techniques,
    workspaces,
)

router = APIRouter(prefix="/v1", tags=["boards"])
for _part in (
    workspaces.router,
    boards.router,
    cards.router,
    checks.router,
    evidence.router,
    techniques.router,
    events.router,
    findings.router,
    links.router,
    remediations.router,
    members.router,
):
    router.include_router(_part)
