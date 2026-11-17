"""TTP reports (team authoring and review), templates, the threat actor catalog and briefs, the
Management dashboard by actor, and actor replay. Each resource's routes are in `routes/`; this
router gathers them, in the order their paths were first declared."""

from __future__ import annotations

from fastapi import APIRouter

from .routes import actors, briefs, dashboard, lifecycle, reports, templates

router = APIRouter()
for part in (reports, lifecycle, templates, actors, briefs, dashboard):
    router.include_router(part.router)
