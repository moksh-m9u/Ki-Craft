# The FastAPI backend image.
#
# Render runs this image from Docker Hub (CONTRIBUTING.md, "Deploying"). The
# server binds the `PORT` variable the platform sets (default 8000).
#
# Build:   docker build -t multimodal-rag-api .
# Run:     docker run --rm -p 8000:8000 --env-file .env multimodal-rag-api

FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Backend-only dependencies (ingestion libs stay out of the image).
# Embeddings are a watsonx.ai API call, so no ML framework runs in this image.
# Copy requirements first so layer caching kicks in on code-only changes.
# requirements.txt names the packages; constraints.txt (exported from uv.lock)
# fixes the version of each one installed, so the image runs the versions the
# tests ran, not whatever is newest on the day of the build.
COPY api/requirements.txt api/constraints.txt api/
RUN pip install --no-cache-dir -r api/requirements.txt -c api/constraints.txt

# .dockerignore is an allowlist, so this copies only the backend code (api/,
# src/, config/) and the figure files (dbv2/images); the chunks live in Postgres.
COPY . .

# Run as an unprivileged user, so a flaw in the app cannot change the code or
# the figure files (they stay owned by root). The one folder the app writes
# is logs/ (src/logger.py), so only that belongs to it.
RUN useradd --system --no-create-home --uid 10001 app \
    && mkdir logs && chown app logs
USER app

ENV PORT=8000
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.getenv('PORT', '8000'), timeout=5)"

# Single worker: one database pool and one embedding client per process are enough here.
CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
