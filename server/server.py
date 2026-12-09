"""server/server.py — starts the whole app.

Run from the repo folder:
    uvicorn server.server:app --host 0.0.0.0 --port 8000
"""
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from server import store, auth                  # Person 1: database + register/login
from server.metrics import metrics_router       # Person 4: /metrics page
from protocols import ws                        # Protocol A: WebSocket at /ws
from server.protocols import http               # Protocol B: HTTP long-polling at /send, /poll

store.init_db()                    # create chat.db tables if they don't exist yet

app = FastAPI()
app.include_router(auth.router)    # /register, /login, /users, /pubkey
app.include_router(ws.router)
app.include_router(http.router)
app.include_router(metrics_router)

# Serve the client files (index.html, ui.js, login.js, ...). Keep this LAST.
app.mount("/", StaticFiles(directory="client", html=True), name="client")
