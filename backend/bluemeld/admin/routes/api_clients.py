"""Admin: API clients, the service accounts integrators sign in with (client credentials)."""

from __future__ import annotations

import secrets
from collections.abc import Iterable
from typing import Final

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core.audit import audit
from ...core.models import API_SCOPES, ApiClient
from ...core.principal import Principal, end_client_tokens, writable_when_archived
from ...core.scoping import not_found
from ...core.security import hash_password
from ...db import get_db
from ...serialize import iso
from ..access import admin

router = APIRouter(prefix="/v1/admin", tags=["admin"])

SECRET_BYTES: Final = 32


class ClientIn(BaseModel):
    """A new API client, or what to change about one; a missing field is left as it is."""

    name: str | None = None
    scopes: list[str] | None = None
    workspace_ids: list[str] | None = None
    active: bool | None = None


class ClientOut(TypedDict):
    """An API client; an empty `workspace_ids` means every workspace."""

    id: str
    name: str
    scopes: list[str]
    workspace_ids: list[str]
    active: bool
    created_at: str


class ClientCreatedOut(ClientOut):
    """A new API client with its secret, shown this once."""

    client_id: str
    client_secret: str


def _client_out(c: ApiClient) -> ClientOut:
    return {
        "id": c.id,
        "name": c.name,
        "scopes": c.scopes,
        "workspace_ids": c.workspace_ids,
        "active": c.active,
        "created_at": iso(c.created_at),
    }


def _check_scopes(scopes: Iterable[str]) -> None:
    bad = set(scopes) - set(API_SCOPES)
    if bad:
        raise HTTPException(422, f"These are not API client scopes: {', '.join(sorted(bad))}")


@router.get("/api-clients")
def clients(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[ClientOut]:
    """The organization's API clients, oldest first."""
    return [
        _client_out(c)
        for c in db.scalars(
            select(ApiClient).where(ApiClient.org_id == p.org_id).order_by(ApiClient.created_at, ApiClient.id)
        ).all()
    ]


@router.post("/api-clients", status_code=201)
@writable_when_archived
def create_client(body: ClientIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> ClientCreatedOut:
    """Register a service account. The response carries its secret, which is never shown again."""
    if not body.name:
        raise HTTPException(422, "Give the API client a name")
    _check_scopes(body.scopes or [])
    secret = secrets.token_urlsafe(SECRET_BYTES)
    c = ApiClient(
        org_id=p.org_id,
        name=body.name,
        scopes=body.scopes or [],
        workspace_ids=body.workspace_ids or [],
        secret_hash=hash_password(secret),
        created_by=p.id,
    )
    db.add(c)
    db.flush()  # assigns c.id, which the audit row names
    audit(db, p, "admin.api_client.created", target_type="api_client", target_id=c.id, scopes=c.scopes)
    db.commit()
    return {**_client_out(c), "client_id": c.id, "client_secret": secret}


@router.patch("/api-clients/{client_id}")
@writable_when_archived
def update_client(
    client_id: str, body: ClientIn, p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> ClientOut:
    """Change a service account's name, scopes, workspaces, or whether it is active. Deactivating it
    revokes its tokens, so reactivating it revives none."""
    c = db.get(ApiClient, client_id)
    if not c or c.org_id != p.org_id:
        raise not_found("The API client was not found")
    if body.scopes is not None:
        _check_scopes(body.scopes)
        c.scopes = body.scopes
    if body.workspace_ids is not None:
        c.workspace_ids = body.workspace_ids
    if body.active is not None:
        c.active = body.active
        if not body.active:
            end_client_tokens(db, c.id)
    if body.name:
        c.name = body.name
    audit(db, p, "admin.api_client.updated", target_type="api_client", target_id=c.id)
    db.commit()
    return _client_out(c)


@router.post("/api-clients/{client_id}/rotate")
@writable_when_archived
def rotate_client(client_id: str, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> dict[str, str]:
    """Issue a new secret; the old one stops working at once."""
    c = db.get(ApiClient, client_id)
    if not c or c.org_id != p.org_id:
        raise not_found("The API client was not found")
    secret = secrets.token_urlsafe(SECRET_BYTES)
    c.secret_hash = hash_password(secret)
    audit(db, p, "admin.api_client.rotated", target_type="api_client", target_id=c.id)
    db.commit()
    return {"client_id": c.id, "client_secret": secret}
