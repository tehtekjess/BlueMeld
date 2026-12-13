# BlueMeld: one image with the API, the embedded worker, and the built front end.

FROM node:22-alpine AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# The replay build writes into backend/bluemeld/static/replay
RUN mkdir -p ../backend/bluemeld/static/replay && npm run build

FROM python:3.13-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY backend/pyproject.toml backend/constraints.txt ./backend/
COPY backend/bluemeld ./backend/bluemeld
COPY --from=web /src/backend/bluemeld/static/replay ./backend/bluemeld/static/replay
# The versions the tests ran on (backend/constraints.txt)
RUN pip install -c backend/constraints.txt "./backend[postgres,s3]"
COPY --from=web /src/frontend/dist ./frontend/dist
# The license travels with every copy of the image (LICENSE.md, "Notices"). So do the bundled npm packages'
# licenses (frontend/dist/third-party-licenses.txt and the replay player's first comment) and the Python
# packages' (installed with each).
COPY LICENSE.md NOTICE.md ./
RUN useradd --system --uid 10001 bluemeld && mkdir -p /data && chown bluemeld /data
USER bluemeld
ENV BLUEMELD_FRONTEND_DIST=/app/frontend/dist \
    BLUEMELD_STORAGE_DIR=/data/objects
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/v1/health').status==200 else 1)"
# An open live-update stream never ends by itself, so on `docker stop` uvicorn would wait for it
# until Docker kills the process (after 10 s), and the app would never shut down (the worker
# stopped mid-round). After 3 s, uvicorn closes what is still open and shuts the app down.
CMD ["python", "-m", "uvicorn", "bluemeld.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--timeout-graceful-shutdown", "3"]
