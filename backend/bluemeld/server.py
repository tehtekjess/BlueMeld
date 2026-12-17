"""How the HTTP server runs, for everything that starts it: `bluemeld serve`, the browser tests' server,
and the image (the Dockerfile's command, which a test holds to this)."""

from __future__ import annotations

from typing import Final

# How long an idle connection is kept. A reverse proxy keeps its connections to the app and uses them
# again: nginx for a minute, Caddy for two. One the app has just closed fails the request sent on it,
# so the app keeps a connection for longer than they do (uvicorn's own default is 5 s).
KEEP_ALIVE_SECONDS: Final = 130
