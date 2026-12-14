"""FastAPI application: API under /v1, the built front-end bundles, and the embedded worker."""

from __future__ import annotations

import csv
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from http import HTTPStatus
from pathlib import Path
from typing import Final

from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import DataError, IntegrityError, OperationalError
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .actions.router import router as actions_router
from .admin.router import router as admin_router
from .admission import AdmissionLimit
from .agents.router import router as agents_router
from .api_errors import API_ERRORS, BlueMeldAPI
from .boards.router import router as boards_router
from .body_limit import BodyLimit
from .bulletins.router import router as bulletins_router
from .config import get_settings
from .cop.router import router as cop_router
from .core.models import Organization
from .core.request_errors import InputError, StateError, status_sentence, validation_detail, value_error_detail
from .core.router_auth import router as auth_router
from .core.router_me import router as me_router
from .core.router_pictures import router as pictures_router
from .core.stored_text import REFUSED_TEXT, refused_text
from .core.stored_text import register as check_stored_text
from .core.unique import SAVED_MEANWHILE, concurrency_failure, unique_violation
from .db import configure, database_unavailable, new_session
from .environment.router import router as env_router
from .firstrun.router import router as setup_router
from .firstrun.start import offer_setup
from .integrations.router import router as integrations_router
from .linkchart.router import router as chart_router
from .observables import custom as custom_types
from .observables.router import router as observables_router
from .plan.router import router as plan_router
from .reports.router import router as reports_router
from .requirements.router import router as requirements_router
from .schema import migrate
from .seed.attack import seed_bundled
from .seed.defaults import seed_org_defaults
from .seed.demo import seed_demo
from .ttp.router import router as ttp_router
from .worker import Worker

log = logging.getLogger("bluemeld")

BUNDLES = ("app", "intel", "management", "gold", "admin")
# Every module's API, in the order its routes are registered (and listed in the API description).
ROUTERS: Final[tuple[APIRouter, ...]] = (
    auth_router,
    setup_router,
    me_router,
    pictures_router,
    boards_router,
    observables_router,
    ttp_router,
    reports_router,
    actions_router,
    bulletins_router,
    env_router,
    agents_router,
    integrations_router,
    cop_router,
    chart_router,
    requirements_router,
    plan_router,
    admin_router,
)
API_ROOT: Final = "v1"
CONTENT_SECURITY_POLICY: Final = (
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
)
# Built assets have content hashes in their names, so they can be cached for good.
ASSETS_DIR: Final = "/assets/"
IMMUTABLE: Final = {"Cache-Control": "public, max-age=31536000, immutable"}
NO_CACHE: Final = {"Cache-Control": "no-cache"}
# Sent on every answer to an HTTPS request: the browser then uses HTTPS for a year, whatever the link says.
STRICT_TRANSPORT_SECURITY: Final = "max-age=31536000; includeSubDomains"
HTTPS: Final = "https"
# CORS's "any origin": never allowed to carry the person's cookie (see `_add_middleware`).
ANY_ORIGIN: Final = "*"
FRONTEND_NOT_BUILT: Final = "The front end is not built. Run `npm run build` in frontend/ or use the Vite dev server."
# The answer while the database can't be reached, and when to try again.
DATABASE_UNAVAILABLE: Final = "The database is not answering; try again in a moment"
RETRY_AFTER_SECONDS: Final = 5


def _frontend_dist() -> Path | None:
    s = get_settings()
    candidates = [s.frontend_dist] if s.frontend_dist else []
    here = Path(__file__).resolve()
    candidates += [here.parent / "static" / "web", here.parents[2] / "frontend" / "dist", Path("/app/frontend/dist")]
    for c in candidates:
        if (Path(c) / "index.html").exists():
            return Path(c)
    return None


def bootstrap() -> None:
    """Migrate the database, seed the bundled ATT&CK data and each live organization's defaults (an
    archived one is read-only, SPEC 2.20), load custom observable types, and seed the demo
    organization in demo mode (BLUEMELD_DEMO_MODE)."""
    migrate()
    db = new_session()
    try:
        seed_bundled(db)
        for org in db.scalars(select(Organization).where(Organization.archived_at.is_(None))).all():
            seed_org_defaults(db, org)
        db.commit()
        custom_types.load(db)
        if get_settings().demo_mode and seed_demo(db):
            log.info("Seeded the demo organization (password: bluemeld)")
    finally:
        db.close()


def _lifespan(worker_on: bool) -> Callable[[FastAPI], AbstractAsyncContextManager[None]]:
    """Start the embedded worker with the app and stop it on shutdown, when `worker_on`."""

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        w = Worker() if worker_on else None
        if w:
            w.start()
        yield
        if w:
            w.stop()

    return lifespan


async def _security_headers(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    if request.url.scheme == HTTPS:
        resp.headers.setdefault("Strict-Transport-Security", STRICT_TRANSPORT_SECURITY)
    if not request.url.path.startswith(f"/{API_ROOT}/"):
        resp.headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
    return resp


def _add_middleware(app: FastAPI) -> None:
    s = get_settings()
    # Innermost: a request waits for its turn (admission.py) only once nothing else has refused it.
    app.add_middleware(AdmissionLimit)
    if s.cors_origins:
        # With "*", Starlette would echo any site's origin with credentials allowed, letting every
        # site read a signed-in person's answers; a wildcard therefore never carries cookies.
        app.add_middleware(
            CORSMiddleware,
            allow_origins=s.cors_origins,
            allow_credentials=ANY_ORIGIN not in s.cors_origins,
            allow_methods=["*"],
            allow_headers=["*"],
        )
    # Inside the headers middleware, whose task group would wrap the 413 the cap raises while a
    # route reads a streamed body (the last middleware added is the outermost).
    app.add_middleware(BodyLimit)
    app.middleware("http")(_security_headers)


def health() -> dict[str, bool | str]:
    """Liveness: the server answers, and which version it runs."""
    return {"ok": True, "version": __version__}


async def value_error(request: Request, exc: ValueError) -> JSONResponse:
    """A ValueError that reaches the edge is bad input: 422, with a sentence for the user
    (`request_errors.value_error_detail`). A message that is not BlueMeld's own is only logged."""
    if not isinstance(exc, InputError):
        log.warning("%s %s refused as bad input: %s: %s", request.method, request.url.path, type(exc).__name__, exc)
    return JSONResponse(status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": value_error_detail(exc)})


async def state_error(_: Request, exc: StateError) -> JSONResponse:
    """A change the thing's state doesn't allow, refused below the HTTP layer: 409 with its sentence."""
    return JSONResponse(status_code=HTTPStatus.CONFLICT, content={"detail": str(exc)})


async def invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
    """A body or parameter of the wrong shape: 422 with FastAPI's list of errors, each `msg` a
    sentence naming the field (`request_errors.validation_detail`)."""
    detail = jsonable_encoder(validation_detail(exc.errors()))
    return JSONResponse(status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": detail})


async def http_error(request: Request, exc: StarletteHTTPException) -> Response:
    """An HTTP error: as FastAPI answers it, but Starlette's bare status phrases ("Method Not
    Allowed") become sentences (`request_errors.status_sentence`)."""
    exc.detail = status_sentence(exc.status_code, exc.detail, request.method)
    return await http_exception_handler(request, exc)


async def csv_error(_: Request, exc: csv.Error) -> JSONResponse:
    """An uploaded CSV file the csv module can't read (a cell over its field limit, a stray NUL):
    422, naming why, rather than a server error."""
    return JSONResponse(
        status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": f"The file could not be read as CSV: {exc}."}
    )


async def unique_conflict(request: Request, exc: IntegrityError) -> JSONResponse:
    """A write that a unique key refused lost a race to someone saving the same thing at the same
    moment (the code checks before it writes, so nothing else reaches the key): 409, and the
    request's changes are rolled back with its session. Any other integrity error is a bug and
    stays a 500."""
    key = unique_violation(exc)
    if key is None:
        raise exc
    log.warning("%s %s: refused by %s", request.method, request.url.path, key)
    return JSONResponse(status_code=HTTPStatus.CONFLICT, content={"detail": SAVED_MEANWHILE})


async def concurrent_abort(request: Request, exc: OperationalError) -> JSONResponse:
    """PostgreSQL aborted the request's transaction to end a deadlock with another request (each
    held a row the other needed): the other one went through, so this one is a 409 to try again,
    with its changes rolled back. A database that is not there to answer (restarting, say;
    `db.database_unavailable`) is a 503 with `Retry-After`, at once; once it is back, the next
    request gets a fresh connection (`pool_pre_ping`). Any other operational error stays a 500."""
    if database_unavailable(exc):
        log.warning("%s %s: the database is unavailable: %s", request.method, request.url.path, exc.orig)
        return JSONResponse(
            status_code=HTTPStatus.SERVICE_UNAVAILABLE,
            content={"detail": DATABASE_UNAVAILABLE},
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )
    cause = concurrency_failure(exc)
    if cause is None:
        raise exc
    log.warning("%s %s: aborted by %s", request.method, request.url.path, cause)
    return JSONResponse(status_code=HTTPStatus.CONFLICT, content={"detail": SAVED_MEANWHILE})


async def text_refused(request: Request, exc: DataError) -> JSONResponse:
    """PostgreSQL refused text it can't hold, in a statement the stored-text check doesn't see (a
    lookup by text with the NUL character, say; `core/stored_text.py`): 422. Any other data error
    stays a 500."""
    if not refused_text(exc):
        raise exc
    log.warning("%s %s: the database refused text: %s", request.method, request.url.path, exc.orig)
    return JSONResponse(status_code=HTTPStatus.UNPROCESSABLE_ENTITY, content={"detail": REFUSED_TEXT})


def _serve_built(dist: Path, path: str) -> Response:
    """A built file, else the bundle's page for a client-side route, else the main page."""
    target = (dist / path).resolve()
    # Whole path components, not a string prefix: `../dist-old/x` must not pass.
    if path and target.is_relative_to(dist.resolve()) and target.is_file():
        return FileResponse(target, headers=IMMUTABLE if ASSETS_DIR in f"/{path}" else NO_CACHE)
    first = path.split("/", 1)[0]
    if first in BUNDLES and (dist / first / "index.html").exists():
        return FileResponse(dist / first / "index.html", headers=NO_CACHE)
    return FileResponse(dist / "index.html", headers=NO_CACHE)


def _frontend_route(dist: Path | None) -> Callable[[str], Response]:
    """The catch-all route: unknown API paths are 404; everything else is the front end."""

    def frontend(path: str) -> Response:
        if path.startswith(f"{API_ROOT}/") or path == API_ROOT:
            return JSONResponse(
                status_code=HTTPStatus.NOT_FOUND, content={"detail": "There is nothing at this address"}
            )
        if dist is None:
            return JSONResponse(
                status_code=HTTPStatus.OK,
                content={"bluemeld": __version__, "api": f"/{API_ROOT}/docs", "note": FRONTEND_NOT_BUILT},
            )
        return _serve_built(dist, path)

    return frontend


def create_app(database_url: str | None = None, run_worker: bool | None = None) -> FastAPI:
    """The application on `database_url` (default: the settings'), bootstrapped and ready.

    Args:
        database_url: The database to use; the configured one when None.
        run_worker: Run the background worker in this process; the settings decide when None.
    """
    prepare_database(database_url)
    return build_app(run_worker)


def prepare_database(database_url: str | None = None) -> None:
    """Point the process at `database_url` (default: the settings') and bootstrap it. The database
    is the process's, not an app's, so an app built before serves it too (the tests do that).

    While the server has no organization, the start also makes a new setup code and writes it to the
    log (`firstrun.start.offer_setup`; SPEC 7). The command line bootstraps without it, so a command
    run beside the server never replaces the code its log shows."""
    configure(database_url)
    check_stored_text()
    bootstrap()
    offer_setup()


def build_app(run_worker: bool | None = None) -> FastAPI:
    """The application, on whichever database `prepare_database` set up.

    Args:
        run_worker: Run the background worker in this process; the settings decide when None.
    """
    worker_on = get_settings().run_worker if run_worker is None else run_worker
    app = BlueMeldAPI(
        title="BlueMeld",
        version=__version__,
        openapi_url=f"/{API_ROOT}/openapi.json",
        docs_url=f"/{API_ROOT}/docs",
        redoc_url=None,
        lifespan=_lifespan(worker_on),
    )
    _add_middleware(app)
    for r in ROUTERS:
        app.include_router(r, responses=API_ERRORS)
    app.get(f"/{API_ROOT}/health", tags=["meta"])(health)
    app.exception_handler(ValueError)(value_error)
    app.exception_handler(StateError)(state_error)
    app.exception_handler(IntegrityError)(unique_conflict)
    app.exception_handler(OperationalError)(concurrent_abort)
    app.exception_handler(DataError)(text_refused)
    app.exception_handler(RequestValidationError)(invalid_request)
    app.exception_handler(StarletteHTTPException)(http_error)
    app.exception_handler(csv.Error)(csv_error)
    # Last, so every API route matches first.
    app.get("/{path:path}", include_in_schema=False)(_frontend_route(_frontend_dist()))
    return app
