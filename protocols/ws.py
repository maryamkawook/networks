"""
Protocol A: WebSocket.

One long-lived, full-duplex TCP connection per phone. The server PUSHES messages the
moment they are saved; no polling. Each frame carries one JSON envelope.

Endpoint: ws://<laptop-ip>:8000/ws?token=<session token>
"""
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from server import auth, router as core

router = APIRouter()

# username -> set of open sockets (a user may have the app open on two devices)
connections: dict[str, set[WebSocket]] = {}


async def push(username: str, msg: dict):
    """Send msg to every open socket of username. Dead sockets are removed, never crash others."""
    for sock in list(connections.get(username, ())):
        try:
            await sock.send_json(msg)
        except Exception:
            connections[username].discard(sock)


core.register_push_listener(push)


@router.websocket("/ws")
async def ws_endpoint(sock: WebSocket, token: str = ""):
    user = auth.user_from_token(token)  # agree this function name with Person 1
    if not user:
        await sock.close(code=4401)  # 4401 = our custom "unauthorized" close code
        return

    await sock.accept()
    connections.setdefault(user, set()).add(sock)
    try:
        while True:
            env = await sock.receive_json()
            kind = env.get("type")

            if kind == "send":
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
            # "pong" from client (reply to Person 4's heartbeat) needs no answer

    except WebSocketDisconnect:
        pass
    finally:
        connections[user].discard(sock)
