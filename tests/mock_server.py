"""tests/mock_server.py — TEST server for trying the app before the real one is finished.

Runs the team's REAL code (protocols/ws.py, server/protocols/http.py,
server/router.py, Person 4's metrics + heartbeat), with two temporary stand-ins
for Person 1's parts that don't exist yet:
  * store: messages kept in memory (lost when the server stops)
  * auth:  the token IS the username, so  ?user=alice  logs you in as alice

Run from the repo root (the folder with client/ and server/):
    uvicorn tests.mock_server:app --host 0.0.0.0 --port 8000
Then open:
    http://<laptop-IP>:8000/?user=alice                  Protocol A (WebSocket)
    http://<laptop-IP>:8000/?user=bob&protocol=http      Protocol B (HTTP long-polling)
    http://<laptop-IP>:8000/metrics
"""
import sys
import types

# ---------- temporary stand-ins for Person 1's store and auth ----------
_messages = []        # saved messages, in id order
_by_cmid = {}         # client_msg_id -> id, so a resent message is saved only once


def save_message(msg):
    if msg["client_msg_id"] in _by_cmid:
        return _by_cmid[msg["client_msg_id"]]
    new_id = len(_messages) + 1
    _messages.append({"id": new_id, **{k: msg[k] for k in ("from", "to", "body", "sent_at", "server_ts")}})
    _by_cmid[msg["client_msg_id"]] = new_id
    return new_id


def messages_since(user, last_id):
    return [m for m in _messages if m["id"] > last_id and user in (m["from"], m["to"])]


def user_from_token(token):
    return token or None


store = types.ModuleType("server.store")
store.save_message, store.messages_since = save_message, messages_since
auth = types.ModuleType("server.auth")
auth.user_from_token = user_from_token

import server  # noqa: E402  (the server/ folder)
sys.modules["server.store"], sys.modules["server.auth"] = store, auth
server.store, server.auth = store, auth

# ---------- the real app pieces ----------
from fastapi import FastAPI                                  # noqa: E402
from fastapi.staticfiles import StaticFiles                  # noqa: E402

from protocols import ws                                     # noqa: E402  Protocol A
from server.protocols import http                            # noqa: E402  Protocol B
from server.metrics import metrics_router                    # noqa: E402  /metrics page

app = FastAPI()
app.include_router(ws.router)
app.include_router(http.router)
app.include_router(metrics_router)
# Serve the client folder (index.html, ui.js, transports/). Must be added LAST.
app.mount("/", StaticFiles(directory="client", html=True), name="client")
