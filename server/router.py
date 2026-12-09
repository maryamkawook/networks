"""
Shared message handling used by BOTH protocols (WebSocket and HTTP long-polling).

Why this file exists: the rules for a message (save it, ack the sender, deliver it to
the recipient) are the same whatever protocol carried it. Keeping them here means
ws.py and http.py only deal with *transport*, not with message logic.

Message format (see README):
  phone -> server : {"type":"send","client_msg_id":uuid,"to":user,"body":{nonce,ciphertext},"sent_at":ms}
  server -> phone : {"type":"msg","id":int,"from":user,"to":user,"body":{...},"sent_at":ms,"server_ts":ms}
                    {"type":"ack","client_msg_id":uuid,"id":int}
"""
import asyncio
import time
import os

from server import store  # Person 1: save_message(msg) -> id, messages_since(user, last_id) -> list

REQUIRED_SEND_FIELDS = ("client_msg_id", "to", "body", "sent_at")

# username -> set of asyncio.Event, one per HTTP long-poll request currently waiting.
# When a new message for that user is saved, every waiting poll is woken up.
_poll_waiters: dict[str, set[asyncio.Event]] = {}

# Callbacks registered by protocols that push (WebSocket). Called as cb(username, msg).
_push_listeners = []


def register_push_listener(cb):
    """ws.py registers a function here so router can push to open sockets."""
    _push_listeners.append(cb)



def validate_send(env: dict) -> str | None:
    """Validate encrypted and controlled benchmark messages."""

    if env.get("type") != "send":
        return "type must be 'send'"

    for field in REQUIRED_SEND_FIELDS:
        if field not in env:
            return f"missing field: {field}"

    body = env["body"]

    if not isinstance(body, dict):
        return "body must be an object"

    # Normal encrypted messages.
    if (
        set(body.keys()) == {"nonce", "ciphertext"}
        and isinstance(body["nonce"], str)
        and isinstance(body["ciphertext"], str)
    ):
        return None

    # Unencrypted messages are allowed only during benchmarks.
    if (
        os.getenv("ALLOW_PLAINTEXT_BENCHMARK") == "1"
        and set(body.keys()) == {"plaintext"}
        and isinstance(body["plaintext"], str)
    ):
        return None

    return "Invalid message body"



async def handle_send(sender: str, env: dict) -> tuple[dict, dict]:
    """
    Save the message FIRST (so it is never lost), then build the ack and the msg.
    Returns (ack, msg). The caller sends the ack to the sender; delivery to the
    recipient (and the sender's other devices) happens here.
    """
        msg = {
        "client_msg_id": env["client_msg_id"],
        "from": sender,
        "to": env["to"],
        "body": env["body"],
        "sent_at": env["sent_at"],
        "server_ts": int(time.time() * 1000),
    }

    # Log encrypted message envelopes
    if "ciphertext" in msg["body"]:
        print("[SERVER MESSAGE]", msg, flush=True)

    # save_message returns the existing id if client_msg_id was already saved -> no duplicates
    msg_id = store.save_message(msg)
    # Same shape as store.messages_since, so live and synced messages look identical.
    # client_msg_id lets the sender's phone match its own message coming back.
    out = {"type": "msg", "id": msg_id,
           **{k: msg[k] for k in ("client_msg_id", "from", "to", "body", "sent_at", "server_ts")}}
    ack = {"type": "ack", "client_msg_id": env["client_msg_id"], "id": msg_id}

    for user in {env["to"], sender}:  # recipient + sender's other devices
        await notify(user, out)
    return ack, out


async def notify(username: str, msg: dict):
    """Push to open WebSockets and wake any HTTP long-polls waiting for this user."""
    for cb in _push_listeners:
        await cb(username, msg)
    for event in list(_poll_waiters.get(username, ())):
        event.set()


async def wait_for_message(username: str, timeout: float) -> bool:
    """Used by HTTP long-polling: block until a message arrives or timeout. True if woken."""
    event = asyncio.Event()
    _poll_waiters.setdefault(username, set()).add(event)
    try:
        await asyncio.wait_for(event.wait(), timeout)
        return True
    except asyncio.TimeoutError:
        return False
    finally:
        _poll_waiters[username].discard(event)


def history(username: str, since: int) -> list[dict]:
    """Messages to/from username with id > since, formatted as 'msg' envelopes."""
    return [{"type": "msg", **m} for m in store.messages_since(username, since)]
