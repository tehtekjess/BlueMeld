"""Admin: organization settings, archiving the incident, labels, the firm kit, pipeline, users,
workspaces, API clients, webhooks, action catalog, ATT&CK import, audit.

Each resource has its own module under `routes/`; this router includes them in the order their
routes were first registered, which is the order they appear in the API description.
"""

from __future__ import annotations

from fastapi import APIRouter

from .routes import api_clients, archive, audit_log, catalog, kit, organization, pipeline, users, webhooks, workspaces

router = APIRouter()
for _part in (organization, archive, pipeline, users, workspaces, api_clients, webhooks, catalog, audit_log, kit):
    router.include_router(_part.router)
