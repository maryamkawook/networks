"""server/server.py: kept so "uvicorn server.server:app" still works.
The real entry point is server/app.py (Person 3), which this simply re-exports.
"""
from server.app import app  # noqa: F401
