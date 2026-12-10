# Real-Time Messaging System — CSEN 503
 
A real-time chat web app. One laptop runs the server (FastAPI + SQLite); each team member's phone opens a web page over the same Wi-Fi/hotspot and chats with the others.
 
**What it does**
- One-to-one chat between registered users, delivered in real time
- Two application-layer protocols carrying the same JSON messages: **WebSocket** (Protocol A) and **HTTP long-polling** (Protocol B)
- **Message history:** every message is saved in SQLite, so it survives a server restart and appears on any device the user logs into
- **Offline sync:** a phone that was offline gets the messages it missed as soon as it reconnects — no loss, no duplicates, no manual refresh
- **End-to-end encryption:** messages are encrypted on the phone; the server only stores and forwards ciphertext
- **Live server metrics:** active connections, messages/s, bytes/s and latency at `/metrics`
 
---
 
## How to run
 
**Requirements:** Python 3.15, Git, and a laptop + phones on the same Wi-Fi or hotspot.
 
**First time only** (from the `networks` folder on the server laptop):
```
python -m venv .venv
.venv\Scripts\activate              (Command Prompt)
source .venv/Scripts/activate       (Git Bash)
.venv\Scripts\Activate.ps1          (PowerShell)
python -m pip install -r requirements.txt
```
If PowerShell says "running scripts is disabled": run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.
 
**Network setup**
1. Connect the laptop and all phones to the same hotspot.
2. Find the laptop's address with `ipconfig` (IPv4 Address under "Wireless LAN adapter Wi-Fi").
3. Allow port 8000 through Windows Firewall once (PowerShell as administrator):
   ```
   New-NetFirewallRule -DisplayName "Chat app port 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private,Public
   ```
 
**Start the server**
```
uvicorn server.app:app --host 0.0.0.0 --port 8000
```
 
**Open it on each phone**
 
| Address | What it opens |
|---|---|
| `http://<laptop-IP>:8000` | Chat over Protocol A (WebSocket) |
| `http://<laptop-IP>:8000/?protocol=http` | Chat over Protocol B (HTTP long-polling) |
| `http://<laptop-IP>:8000/metrics` | Live server metrics |
 
Register a username and password on each phone, then start a chat by typing a contact's username. Accounts and messages are kept in `chat.db`, created automatically on first run (not stored in Git).
 
**Troubleshooting**
- Phones can't load the page: check the firewall rule above and that the hotspot connection is set to *Private*.
- Some hotspots block devices from reaching each other (client isolation): try a different phone as the hotspot.
- Set each phone's auto-lock to 10 minutes during the demo, so the screen locking doesn't drop the connection.
 
---
 
## Folder structure
 
```
networks/
├── server/
│   ├── app.py              entry point: creates the app and connects every part
│   ├── server.py           re-exports app.py (so "server.server:app" also works)
│   ├── store.py            SQLite database: users, sessions, messages           (Person 1)
│   ├── auth.py             /register, /login, /users, /pubkey                    (Person 1)
│   ├── router.py           shared message logic used by both protocols           (Person 3)
│   ├── protocols/
│   │   ├── ws.py           Protocol A: WebSocket at /ws                          (Person 3)
│   │   └── http.py         Protocol B: HTTP long-polling at /send and /poll      (Person 3)
│   ├── metrics.py          live statistics + /metrics page data                  (Person 4)
│   ├── metrics.html        the /metrics page                                     (Person 4)
│   └── stability.py        heartbeat: drops dead connections within ~10 s        (Person 4)
├── client/
│   ├── index.html          the page the phones open                              (Person 4)
│   ├── ui.js               chat screens, reconnect, resend, no duplicates        (Person 4)
│   ├── login.js            login / register screen                               (Person 1)
│   ├── crypto.js           key derivation, encrypt, decrypt                      (Person 2)
│   ├── sodium.js           libsodium library (sumo build), stored locally        (Person 2)
│   └── transports/
│       ├── ws.js           Protocol A client                                     (Person 3)
│       └── http.js         Protocol B client                                     (Person 3)
├── bench/                  protocol benchmark (run_metric2.py runs it)           (Person 3)
├── tests/scalability.py    latency vs number of clients                          (Person 4)
├── docs/                   report.pdf (design document), notes, charts
└── requirements.txt        Python dependencies
```
 
---
 
## Message format
 
All messages are JSON. Both protocols use exactly the same format; only `body` is encrypted.
 
**Phone → server**
```json
{"type": "send", "client_msg_id": "uuid", "to": "bob",
 "body": {"nonce": "b64", "ciphertext": "b64"}, "sent_at": 1733570000000}
{"type": "sync", "since": 41}
{"type": "ping"}
```
 
**Server → phone**
```json
{"type": "msg", "id": 42, "from": "alice", "to": "bob",
 "body": {"nonce": "b64", "ciphertext": "b64"},
 "sent_at": 1733570000000, "server_ts": 1733570000050}
{"type": "ack", "client_msg_id": "uuid", "id": 42}
{"type": "pong"}
```
 
| Type | Direction | When it is sent |
|---|---|---|
| `send` | phone → server | User presses Send |
| `ack` | server → sender | Message was saved; the sender marks it delivered |
| `msg` | server → recipient (and sender's other devices) | A saved message is delivered |
| `sync` | phone → server | Phone (re)connects; asks for every message after the last id it has |
| `ping` / `pong` | both ways | Heartbeat to detect dead connections |
 
| Field | Meaning |
|---|---|
| `client_msg_id` | Unique ID made by the phone. A resent message has the same ID, so the server never saves it twice |
| `to` / `from` | Usernames. `from` is set by the server from the login token, never trusted from the phone |
| `body` | Encrypted message: random `nonce` and `ciphertext`, both Base64 |
| `sent_at` / `server_ts` | Milliseconds since 1970, from the phone and from the server |
| `id` | Increasing number the server gives each saved message; used for ordering, duplicate checks and `sync` |
| `since` | In `sync`: "send me every message with id greater than this" |
 
**Rules**
- The server saves a message **before** sending the `ack`, so an acked message is never lost.
- The phone keeps a message as unsent until its `ack` arrives, and resends it after reconnecting.
- The phone ignores any `msg` whose `id` it already shows.
- After every (re)connect, the phone sends `sync` with the last `id` it has.
 
---
 
## HTTP endpoints
 
| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/register` | `{username, auth_hash, public_key}` | `{ok: true}` |
| POST | `/login` | `{username, auth_hash}` | `{token, username}` |
| GET | `/users` | — | list of usernames |
| GET | `/pubkey/{username}` | — | `{username, public_key}` |
| WS | `/ws?token=...` | `send` / `sync` / `ping` frames | `msg` / `ack` / `pong` frames (Protocol A) |
| POST | `/send` | a `send` message, header `Authorization: Bearer <token>` | `ack` (Protocol B) |
| GET | `/poll?since=ID` | header `Authorization: Bearer <token>` | list of `msg`, waits up to 25 s (Protocol B) |
| GET | `/metrics` | — | live metrics page |
 
---
 
## Login and passwords
 
- The raw password **never leaves the phone.** `crypto.js` derives two values from it with **Argon2id**: an `auth_hash` for login and a seed for the user's X25519 key pair.
- Registration sends only the `auth_hash` and the **public** key. The private key stays in the page's memory and is never sent or saved.
- The server hashes the `auth_hash` again with **scrypt** and a random per-user salt before storing it, so `chat.db` never holds anything that can be used to log in.
- A wrong username and a wrong password give the same error, so usernames can't be probed.
- Usernames are trimmed of spaces and case-sensitive.
- Because the keys come from the password, logging in on a second device recreates the same keys and decrypts the full history.
 
---
 
## Performance scripts
 
Run from the repo root while the server is running:
```
python tests/scalability.py --host <laptop-IP>:8000        # latency vs 1, 5, 10, 20 clients
python bench/run_metric2.py --host <laptop-IP>:8000       # WebSocket vs HTTP
```
The design document is `docs/report.pdf`; charts and detailed results are in `docs/`.
 
---
 
## Team
 
| Person | Part |
|---|---|
| Haya ElHayssam | Database, register/login, offline sync, message history |
| Maryam Kawook | End-to-end encryption |
| Jannah Mohamed | WebSocket and HTTP protocols, message format |
| Malak Hatem | Metrics, connection stability, user interface, scalability |
 
