"""Observables API: the tag menu's confirm, IOC vetting, relations, the classifier's known-value
index, IOC import, custom types, and Intel's IOC queue and cross-team overlaps.

The routes live in `observables/routes/`, one module per resource; this router assembles them
under `/v1`.
"""

from __future__ import annotations

from fastapi import APIRouter

from .routes import board, intel, observable, types, workspace

router = APIRouter(prefix="/v1", tags=["observables"])
router.include_router(board.router)
router.include_router(observable.router)
router.include_router(workspace.router)
router.include_router(types.router)
router.include_router(intel.router)
