## Application layer protocols

### Protocol A — WebSocket
- One long-lived TCP connection per phone: `ws://<laptop-IP>:8000/ws?token=...`
- Full-duplex: the server **pushes** new messages instantly, no polling
- Each frame carries one JSON message (format in README)
- Token checked when the connection opens; invalid → closed (code 4401)
- Server keeps username → set of open sockets; each message goes only to its sender and recipient
- On reconnect the phone sends `sync` with its last id and gets everything it missed

### Protocol B — HTTP long-polling
- No open connection; normal HTTP requests
- Send: `POST /send` with the same JSON as Protocol A; response is the `ack`
- Receive: `GET /poll?since=ID`; returns new messages at once, or the server **holds the request up to 25 s** until one arrives
- Phone sends the next poll right after each reply → no manual refresh
- Token in the `Authorization: Bearer` header on every request

### How they differ
- **Push vs pull:** WebSocket pushes over one open connection; HTTP keeps asking
- **Overhead:** every HTTP request repeats full headers (hundreds of bytes); a WebSocket frame adds only 2–14 bytes
- **Latency:** WebSocket needs no new request per message; HTTP needs a request/response for each send and poll
- Both use the same message format and the same server logic (`server/router.py`); only the transport differs

### Metric 2 — WebSocket vs HTTP (fill in Wednesday)
| Protocol | Avg latency (ms) | Avg bytes/message |
|---|---|---|
| WebSocket | | |
| HTTP long-poll | | |
- Why they differ: ...
