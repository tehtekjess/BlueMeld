"""Actions API: the action catalog, action requests across the four roles and the executor
groups' tasks, and Gold assistance requests.

The routes live in `actions/routes/`, one module per resource; this router assembles them
under `/v1`.
"""

from __future__ import annotations

from fastapi import APIRouter

from .routes import assistance, catalog, requests

router = APIRouter(prefix="/v1", tags=["actions"])
router.include_router(catalog.router)
router.include_router(requests.router)
router.include_router(assistance.router)
