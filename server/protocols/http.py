"""
Protocol B: HTTP long-polling.

No open connection. The phone SENDS with POST /send and RECEIVES with GET /poll.
A poll returns immediately if there are new messages, otherwise the server holds the
request open for up to POLL_TIMEOUT seconds and answers as soon as one arrives.
The client sends the next poll right after each reply, so messages still appear
without a manual refresh.

Auth: header  Authorization: Bearer <session token>

Lines marked [P4] are Person 4's: metrics and connection counting.
"""
import json                                                       # [P4]

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from server import auth, router as core
from server.metrics import metrics                                # [P4]
from server.stability import presence                             # [P4]

router = APIRouter()
POLL_TIMEOUT = 25  # seconds; below typical proxy/browser idle limits


def current_user(authorization: str = Header("")) -> str:
    token = authorization.removeprefix("Bearer ").strip()
    user = auth.user_from_token(token)
    if not user:
        raise HTTPException(status_code=401, detail="invalid token")
    return user


@router.post("/send")
async def send(env: dict, user: str = Depends(current_user)):
    """Same JSON as the WebSocket 'send' envelope. Returns the ack."""
    metrics.message(len(json.dumps(env, ensure_ascii=False).encode("utf-8")))   # [P4]
    error = core.validate_send(env)
    if error:
        raise HTTPException(status_code=400, detail=error)
    ack, _ = await core.handle_send(user, env)
    return ack


@router.get("/poll")
async def poll(request: Request, since: int = 0, user: str = Depends(current_user)):
    """Return messages with id > since. Waits up to POLL_TIMEOUT s if there are none yet."""
    client = request.headers.get("authorization", user)          # [P4] one entry per logged-in device
    presence.poll_started(client)                                  # [P4] counts as connected
    try:
        msgs = core.history(user, since)
        if msgs:
            return msgs
        # [P4] wait in short slices so a closed tab stops counting within seconds, not 25 s
        #      (re-checking history each slice also catches a message that arrived just before we started waiting)
        for _ in range(POLL_TIMEOUT // 2):
            await core.wait_for_message(user, 2)
            msgs = core.history(user, since)
            if msgs:
                return msgs
            if await request.is_disconnected():
                return []
        return []  # empty list on timeout -> client just polls again
    finally:
        presence.poll_ended(client)                                # [P4]
