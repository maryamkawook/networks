"""tests/mock_server.py — TEST server that speaks the team's JSON format.

Lets Person 4 test the UI, reconnect, metrics and heartbeat before the real
server is finished. Keeps messages in memory only (lost on restart), no
encryption, no login. NOT the real server.

Run from the repo root (the folder with client/ and server/):
    uvicorn tests.mock_server:app --host 0.0.0.0 --port 8000
Then open  http://<laptop-IP>:8000/?user=alice   and   /metrics
"""
import asyncio
import json
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse

from server.metrics import Metrics
from server.stability import Heartbeat

metrics = Metrics()
heartbeat = Heartbeat(metrics, interval=3, timeout=10)


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(heartbeat.run())   # start the heartbeat with the server
    yield
    task.cancel()

app = FastAPI(lifespan=lifespan)

messages = []   # every stored message, in id order
by_cmid = {}    # client_msg_id -> stored message (so a resend isn't stored twice)
online = {}     # username -> set of that user's open sockets
owner = {}      # socket -> username


@app.get("/")
def index():
    return FileResponse("client/index.html")

@app.get("/ui.js")
def ui_js():
    return FileResponse("client/ui.js", media_type="text/javascript")

@app.get("/metrics")
def metrics_page():
    return FileResponse("server/metrics.html")

@app.get("/metrics.json")
def metrics_json():
    return metrics.snapshot()


async def safe_send(ws, obj):
    """Send to one socket; if it's dead, drop it without affecting anyone else."""
    try:
        await asyncio.wait_for(ws.send_text(json.dumps(obj, ensure_ascii=False)), timeout=2)
    except Exception:
        await drop(ws)


async def drop(ws):
    """Remove a connection everywhere. Safe to call more than once."""
    user = owner.pop(ws, None)
    if user is not None:
        online.get(user, set()).discard(ws)
    heartbeat.remove(ws)
    metrics.disconnected(ws)
    try:
        await ws.close()
    except Exception:
        pass


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket, user: str = "guest"):
    await ws.accept()
    owner[ws] = user
    online.setdefault(user, set()).add(ws)
    metrics.connected(ws, "A")
    heartbeat.add(ws, send_ping=lambda: ws.send_text('{"type":"ping"}'),
                  drop=lambda: drop(ws))
    try:
        while True:
            raw = await ws.receive_text()
            heartbeat.seen(ws)
            try:
                await handle(ws, user, raw)
            except Exception as e:          # one bad message never kills the connection
                print(f"[server] bad frame from {user}: {e}")
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        await drop(ws)                      # one client leaving doesn't affect others


async def handle(ws, user, raw):
    m = json.loads(raw)
    kind = m.get("type")

    if kind == "pong":
        heartbeat.pong(ws)

    elif kind == "send":
        metrics.message(len(raw.encode("utf-8")))
        cmid = m["client_msg_id"]
        stored = by_cmid.get(cmid)
        if stored is None:                  # first time we see this message
            stored = {"type": "msg", "id": len(messages) + 1, "from": user, "to": m["to"],
                      "body": m["body"], "sent_at": m.get("sent_at", 0),
                      "server_ts": int(time.time() * 1000)}
            messages.append(stored)
            by_cmid[cmid] = stored
            for c in list(online.get(m["to"], ())):     # recipient's devices only
                await safe_send(c, stored)
            for c in list(online.get(user, ())):        # sender's other devices
                if c is not ws:
                    await safe_send(c, stored)
        await safe_send(ws, {"type": "ack", "client_msg_id": cmid, "id": stored["id"]})

    elif kind == "sync":
        since = int(m.get("since", 0))
        for s in messages:
            if s["id"] > since and user in (s["from"], s["to"]):
                await safe_send(ws, s)
