## Application-layer protocols (Person 3)

Both protocols carry the **same JSON messages** (see README: `send`, `msg`, `ack`, `sync`, `ping`/`pong`) and share the same server logic (`server/router.py`): **save → ack the sender → deliver to the recipient**. Only the transport differs. Users switch with `?protocol=http` in the URL.

### Protocol A — WebSocket (`server/protocols/ws.py`, `client/transports/ws.js`)
- One long-lived TCP connection per phone: `ws://<laptop-IP>:8000/ws?token=...`
- **Full-duplex push:** the server sends a message the moment it is saved; no polling
- One JSON message per WebSocket frame
- Login token checked when the connection opens; invalid token → closed with code 4401
- Server keeps `username → set of open sockets`; a message goes only to its sender and recipient (and their other devices)
- On (re)connect the phone sends `{"type":"sync","since":lastId}` and receives everything it missed
- A dead socket is removed without affecting other connections

### Protocol B — HTTP long-polling (`server/protocols/http.py`, `client/transports/http.js`)
- No open connection; ordinary HTTP requests, token in the `Authorization: Bearer` header
- **Send:** `POST /send` with the same JSON as Protocol A; the response is the `ack`
- **Receive:** `GET /poll?since=ID` returns new messages immediately, or the server **holds the request open up to 25 s** until one arrives
- The phone sends the next poll as soon as each reply arrives → messages appear without refreshing
- After going offline, the next poll uses the last id, so missed messages arrive automatically

### How they differ
| | WebSocket | HTTP long-polling |
|---|---|---|
| Direction | Server **pushes** | Phone **pulls** (asks repeatedly) |
| Connection | One, kept open | New request per send and per poll |
| Overhead per message | 2–14 B frame header | Full HTTP request line + headers |
| Latency | Lowest: no new request | Higher: request/response each time |

### Metric 2 — WebSocket vs HTTP
Method: two test users, 30 messages per protocol, same message size, same server (`bench/protocol_bench.py`). Bytes = one sent message including its headers.

| Protocol | Avg latency (ms) | Avg bytes / message |
|---|---|---|
| WebSocket | 0.9 | 324 |
| HTTP long-polling | 7.3 | 571 |

- HTTP is **~8× slower**: each message needs a new HTTP request, and the receiver must answer the poll and then start a new one
- HTTP uses **~76% more bytes**: every request repeats the request line and headers (host, content type, token…), while a WebSocket frame adds only a few bytes to the JSON
- Conclusion: WebSocket is the better choice for real-time chat; HTTP long-polling is a fallback that works through networks that block WebSockets
