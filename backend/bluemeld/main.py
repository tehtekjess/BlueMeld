"""ASGI entry point: `uvicorn bluemeld.main:app`."""

from .app import create_app

app = create_app()
