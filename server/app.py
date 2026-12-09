"""
Entry point of the server. Run from the repo root with:
    uvicorn server.app:app --host 0.0.0.0 --port 8000

Creates the FastAPI app, creates the database tables, registers the login
routes and both application-layer protocols, and serves the phone client.
"""
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from server import auth, store
from server.metrics import metrics_router   # /metrics page (Person 4)
from server.protocols import ws, http

store.init_db()  # create chat.db tables if they don't exist yet (Person 1)

app = FastAPI()

app.include_router(auth.router)  # /register, /login, /users, /pubkey (Person 1)

# Application-layer protocols (same message format, different transport)
app.include_router(ws.router)    # Protocol A: WebSocket at /ws
app.include_router(http.router)  # Protocol B: HTTP long-polling at /send and /poll
app.include_router(metrics_router)  # live server metrics at /metrics (Person 4)


@app.get("/")
def index():
    """The page a phone opens: http://<laptop-IP>:8000"""
    return FileResponse("client/index.html")


# Serve the other client files (ui.js, crypto.js, transports/ws.js, ...).
# Mounted last so it never hides the routes above.
app.mount("/", StaticFiles(directory="client"), name="client")
