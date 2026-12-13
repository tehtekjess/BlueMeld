"""Deployment settings. Everything per-organization lives in the database; this is per-deployment."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Deployment settings, read from `BLUEMELD_*` environment variables or a `.env` file."""

    # An empty value is unset, so its default applies: docker-compose passes every variable it lists,
    # as "" when `.env` leaves it out (an empty S3 endpoint would otherwise break every upload).
    model_config = SettingsConfigDict(env_prefix="BLUEMELD_", env_file=".env", extra="ignore", env_ignore_empty=True)

    # Storage
    database_url: str = "sqlite:///./bluemeld.db"
    # How long opening a PostgreSQL connection may take before it fails, rather than hanging.
    database_connect_timeout_seconds: int = 10
    storage_backend: str = "local"  # local | s3
    storage_dir: Path = Path("./data/objects")
    s3_endpoint: str | None = None
    s3_bucket: str = "bluemeld-evidence"
    s3_access_key: str | None = None
    s3_secret_key: str | None = None
    s3_region: str = "us-east-1"
    object_lock_days: int = 0  # S3 object lock retention (COMPLIANCE mode) when > 0

    # Web
    base_url: str = "http://localhost:8000"
    frontend_dist: Path | None = None  # built frontend to serve; auto-detected when unset
    session_hours: int = 12
    cookie_secure: bool = False
    cors_origins: list[str] = []
    max_upload_mb: int = 25
    # The hard cap on any request body; None: max_upload_mb plus room for a form's other fields.
    max_request_mb: int | None = None
    # The ATT&CK import's own cap (MITRE's Enterprise bundle is about 45 MB, more than the cap above);
    # a larger bundle is imported on the server with `bluemeld import-attack`.
    max_attack_import_mb: int = 100

    # Sign-in throttling: after this many failed sign-ins (or client-secret checks) within the window,
    # for one account or from one address, further attempts answer 429 until the window passes.
    sign_in_failure_limit: int = Field(default=10, ge=1)
    sign_in_window_minutes: int = Field(default=15, ge=1)

    # Webhooks reach only public addresses; true lets them reach private, loopback and link-local ones.
    webhook_allow_private: bool = False

    # Background worker embedded in the API process
    run_worker: bool = True
    worker_poll_seconds: float = 1.0

    # OIDC (one identity provider across the services)
    oidc_issuer: str | None = None
    oidc_client_id: str | None = None
    oidc_client_secret: str | None = None
    oidc_scopes: str = "openid email profile"
    oidc_org_slug: str | None = None  # organization OIDC users land in

    # Models (organization policy decides whether any of these is used)
    anthropic_api_key: str | None = None
    local_model_base_url: str | None = None  # OpenAI-compatible endpoint (vLLM etc.)
    local_model_api_key: str | None = None
    routing_file: Path | None = None  # YAML/JSON routing override

    # Demo mode: the demo organization at start, and its accounts listed on the sign-in page
    demo_mode: bool = False


@lru_cache
def get_settings() -> Settings:
    """The settings, read once per process."""
    return Settings()
