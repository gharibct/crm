"""Start the API on the port from settings (PORT / HOST in .env): python -m scripts.run [--reload]."""

import sys

import uvicorn

from app.core.config import settings

if __name__ == "__main__":
    uvicorn.run("app.main:app", host=settings.host, port=settings.port, reload="--reload" in sys.argv)
