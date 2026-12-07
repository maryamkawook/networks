"""
Protocol B: HTTP long-polling.

No open connection. The phone SENDS with POST /send and RECEIVES with GET /poll.
A poll returns immediately if there are new messages, otherwise the server holds the
request open for up to POLL_TIMEOUT seconds and answers as soon as one arrives.
The client sends the next poll right after each reply, so messages still appear
without a manual refresh.

Auth: header  Authorization: Bearer <session token>
"""
from fastapi import APIRouter, Depends, Header, HTTPException

from server import auth, router as core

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
    error = core.validate_send(env)
    if error:
        raise HTTPException(status_code=400, detail=error)
    ack, _ = await core.handle_send(user, env)
    return ack


@router.get("/poll")
async def poll(since: int = 0, user: str = Depends(current_user)):
    """Return messages with id > since. Waits up to POLL_TIMEOUT s if there are none yet."""
    msgs = core.history(user, since)
    if msgs:
        return msgs
    await core.wait_for_message(user, POLL_TIMEOUT)
    return core.history(user, since)  # empty list on timeout -> client just polls again
