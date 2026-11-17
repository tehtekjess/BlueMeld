"""Environment API: the workspace's systems, subnets, services, trusts, baselines, uploads, the
network map, the system hub, and merges.

The routes live in `environment/routes/`, one module per resource; this router assembles them
under `/v1`. The plain-row routes take `{kind}` from the path, so they are included last and the
specific environment paths (uploads, systems/import, import-organization-map) match first.
"""

from __future__ import annotations

from fastapi import APIRouter

from .routes import network, overview, rows, systems, uploads

router = APIRouter(prefix="/v1", tags=["environment"])
router.include_router(overview.router)
router.include_router(systems.router)
router.include_router(uploads.router)
router.include_router(network.router)
router.include_router(rows.router)
