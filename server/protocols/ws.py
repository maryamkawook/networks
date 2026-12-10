"""
Protocol A: WebSocket.

One long-lived, full-duplex TCP connection per phone. The server PUSHES messages the
moment they are saved; no polling. Each frame carries one JSON envelope.

Endpoint: ws://<laptop-ip>:8000/ws?token=<session token>

Lines marked [P4] are Person 4's: metrics, heartbeat, and making sure one bad or
dead socket never affects the others.
"""
import asyncio                                        # [P4]
import json                                           # [P4]

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from server import auth, router as core
from server.metrics import metrics                    # [P4]
from server.stability import heartbeat                # [P4]

router = APIRouter()

# username -> set of open sockets (a user may have the app open on two devices)
connections: dict[str, set[WebSocket]] = {}


async def push(username: str, msg: dict):
    """Send msg to every open socket of username. Dead sockets are removed, never crash others."""
    for sock in list(connections.get(username, ())):
        try:
            # [P4] timeout: a phone with a frozen connection can't block delivery to everyone else
            await asyncio.wait_for(sock.send_json(msg), timeout=2)
        except Exception:
            await drop(username, sock)                # [P4] also fixes the connection count


core.register_push_listener(push)


async def drop(user: str, sock: WebSocket):           # [P4]
    """Remove a socket everywhere. Safe to call more than once."""
    connections.get(user, set()).discard(sock)
    heartbeat.remove(sock)
    metrics.disconnected(sock)
    try:
        await sock.close()
    except Exception:
        pass


@router.websocket("/ws")
async def ws_endpoint(sock: WebSocket, token: str = ""):
    user = auth.user_from_token(token)  # agree this function name with Person 1
    if not user:
        await sock.close(code=4401)  # 4401 = our custom "unauthorized" close code
        return

    await sock.accept()
    connections.setdefault(user, set()).add(sock)
    metrics.connected(sock, "A")                                         # [P4]
    heartbeat.add(sock,                                                  # [P4]
                  send_ping=lambda: sock.send_json({"type": "ping"}),
                  drop=lambda: drop(user, sock))
    try:
        while True:
            raw = await sock.receive_text()           # [P4] raw text, so we can count bytes
            heartbeat.seen(sock)                      # [P4] any frame = phone is alive
            try:                                      # [P4] one bad frame never kills the connection
                env = json.loads(raw)
                kind = env.get("type")

                if kind == "send":
                    metrics.message(len(raw.encode("utf-8")))           # [P4]
                    error = core.validate_send(env)
                    if error:
                        await sock.send_json({"type": "error", "error": error})
                        continue
                    ack, _ = await core.handle_send(user, env)
                    await sock.send_json(ack)

                elif kind == "sync":  # client reconnected: send everything after its last id
                    for m in core.history(user, int(env.get("since", 0))):
                        await sock.send_json(m)

                elif kind == "ping":
                    await sock.send_json({"type": "pong"})

                elif kind == "pong":                  # [P4] reply to our heartbeat
                    heartbeat.pong(sock)              # [P4] records round-trip latency

            except (ValueError, KeyError, TypeError) as e:              # [P4]
                await sock.send_json({"type": "error", "error": f"bad message: {e}"})

    except (WebSocketDisconnect, RuntimeError):       # [P4] RuntimeError = socket already closed
        pass
    finally:
        await drop(user, sock)                        # [P4] was: connections[user].discard(sock)
