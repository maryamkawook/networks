# networks
A real-time messaging web app for CSEN 503. One laptop runs the server (FastAPI); team members' phones join as browser clients over the same Wi-Fi.

## Run it

From the repo folder (`networks`), on the server laptop:

**First time only**
```
python -m venv .venv
.venv\Scripts\Activate.ps1          (Mac/Linux: source .venv/bin/activate)
python -m pip install -r requirements.txt
```
If Windows says "running scripts is disabled": `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

**Network:** connect the laptop and all phones to the same hotspot. Find the laptop's address with
`ipconfig` (IPv4 Address under "Wireless LAN adapter Wi-Fi"). On Windows, allow port 8000 once
(PowerShell as administrator):
```
New-NetFirewallRule -DisplayName "Chat app port 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private,Public
```

**Start the server**
```
uvicorn server.app:app --host 0.0.0.0 --port 8000
```

**Open it:** `http://<laptop-IP>:8000` (WebSocket), `http://<laptop-IP>:8000/?protocol=http` (HTTP long-polling),
`http://<laptop-IP>:8000/metrics` (live metrics). Register on each phone, then tap a contact.
Accounts and messages are kept in `chat.db`.

**Scalability test** (server running): `python tests/scalability.py --host <laptop-IP>:8000`
→ `results/scalability.csv` and `results/scalability.png`

## Who did what

| Person | Part | Main files |
|---|---|---|
| 1 | Database, register/login | `server/store.py`, `server/auth.py`, `client/login.js` |
| 2 | End-to-end encryption | `client/crypto.js`, `client/sodium.js`, `docs/encryption.md` |
| 3 | Protocols A and B, message format | `server/protocols/`, `server/router.py`, `client/transports/`, `server/app.py` |
| 4 | Metrics, stability, UI, scalability | `server/metrics.py`, `server/stability.py`, `client/ui.js`, `client/index.html`, `tests/scalability.py` |


## Message format

All messages are JSON. The same format is used on both protocols (WebSocket and HTTP long-polling). Only `body` is encrypted; the server never sees plaintext.

### Phone → server

```json
{"type": "send", "client_msg_id": "uuid", "to": "bob",
 "body": {"nonce": "b64", "ciphertext": "b64"}, "sent_at": 1733570000000}
```

```json
{"type": "sync", "since": 41}
```

```json
{"type": "ping"}
```

### Server → phone

```json
{"type": "msg", "id": 42, "from": "alice", "to": "bob",
 "body": {"nonce": "b64", "ciphertext": "b64"},
 "sent_at": 1733570000000, "server_ts": 1733570000050}
```

```json
{"type": "ack", "client_msg_id": "uuid", "id": 42}
```

```json
{"type": "pong"}
```

### Message types

| Type | Direction | When it is sent |
|---|---|---|
| `send` | phone → server | User presses Send |
| `ack` | server → sender | Message was saved; sender can mark it as delivered |
| `msg` | server → recipient (and sender's other devices) | A saved message is delivered |
| `sync` | phone → server | Phone (re)connects; asks for every message after the last id it has |
| `ping` / `pong` | both ways | Heartbeat to detect dead connections |

### Fields

| Field | Meaning |
|---|---|
| `type` | Which kind of message this is (see table above) |
| `client_msg_id` | Unique ID (UUID) made by the phone. If the phone resends after a drop, the server sees the same ID and does not save it twice (no duplicates) |
| `to` / `from` | Usernames of recipient and sender (`from` is set by the server from the login token, never trusted from the phone) |
| `body` | Encrypted message: `nonce` (random, base64) and `ciphertext` (base64) |
| `sent_at` | Time the phone sent it, in milliseconds (used for latency) |
| `id` | Number the server gives each saved message, increasing in order. Used for ordering, duplicate checks on screen, and `sync` |
| `server_ts` | Time the server saved it, in milliseconds |
| `since` | In `sync`: "send me every message with id greater than this" |

### Rules

- The server saves a message **before** sending the `ack`, so an acked message is never lost.
- The phone keeps a message as "unsent" until it receives the `ack`, and resends it after reconnecting.
- The phone ignores any `msg` whose `id` it already shows (no duplicates on screen).
- After every (re)connect, the phone sends `sync` with the last `id` it has.
