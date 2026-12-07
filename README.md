# networks
A real-time messaging web app for CSEN 503. One laptop runs the server (FastAPI); team members' phones join as browser clients over the same Wi-Fi.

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
