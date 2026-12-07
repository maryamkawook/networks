"""
Entry point of the server. Run from the repo root with:
    uvicorn server.app:app --host 0.0.0.0 --port 8000

Creates the FastAPI app, registers both application-layer protocols,
and serves the phone client (HTML/JS files in client/).
"""
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from server.protocols import ws, http

app = FastAPI()

# Application-layer protocols (same message format, different transport)
app.include_router(ws.router)    # Protocol A: WebSocket at /ws
app.include_router(http.router)  # Protocol B: HTTP long-polling at /send and /poll


@app.get("/")
def index():
    """The page a phone opens: http://<laptop-IP>:8000"""
    return FileResponse("client/index.html")


# Serve the other client files (ui.js, crypto.js, transports/ws.js, ...).
# Mounted last so it never hides the routes above.
app.mount("/", StaticFiles(directory="client"), name="client")
