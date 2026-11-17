"""Integration surface: SSE stream, pull feed, external stage decisions, intake, imports,
version exports, organization export.

Each resource has its own module under `routes/`; this router includes them in the order their
routes were first registered, which is the order they appear in the API description.
"""

from __future__ import annotations

from fastapi import APIRouter

from .routes import exports, inbound, live, reviews

router = APIRouter()
for _part in (live, reviews, inbound, exports):
    router.include_router(_part.router)
