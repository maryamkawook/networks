"""server/stability.py — finding and dropping dead connections (Person 4).

Protocol A (WebSocket) — Heartbeat:
  When a phone loses Wi-Fi or goes into airplane mode, it never sends a "close";
  the server's socket just goes silent, and TCP alone can take minutes to notice.
  So every INTERVAL seconds the server sends {"type":"ping"} and the phone answers
  {"type":"pong"}. Any frame from the phone counts as "alive". A connection silent
  for more than TIMEOUT seconds is dropped, which also lowers the connection count.
  The ping -> pong round trip is also our latency measurement.

Protocol B (HTTP long-polling) — HttpPresence:
  There is no open connection to ping. A phone counts as connected while it has a
  /poll request waiting, or finished one less than TIMEOUT seconds ago (the client
  sends the next poll straight away, so a live phone is never idle for long).

Both start their background loop by themselves the first time a client connects,
so server.py needs no extra setup.
"""
import asyncio
import time

from server.metrics import metrics as shared_metrics


class Heartbeat:
    def __init__(self, metrics=None, interval=3.0, timeout=10.0):
        self.metrics = metrics
        self.interval = interval
        self.timeout = timeout
        self.conns = {}   # connection -> {"last_seen", "ping_sent", "send_ping", "drop"}
        self._task = None

    def add(self, conn, send_ping, drop):
        """Start watching a connection. send_ping() and drop() are async functions."""
        self.conns[conn] = {"last_seen": time.monotonic(), "ping_sent": None,
                            "send_ping": send_ping, "drop": drop}
        if self._task is None or self._task.done():        # start the loop once
            self._task = asyncio.get_running_loop().create_task(self.run())

    def seen(self, conn):
        """Call on EVERY frame received from this connection."""
        c = self.conns.get(conn)
        if c:
            c["last_seen"] = time.monotonic()

    def pong(self, conn):
        """Call when {"type":"pong"} arrives: records the round-trip latency."""
        c = self.conns.get(conn)
        if c and c["ping_sent"] is not None:
            rtt_ms = (time.monotonic() - c["ping_sent"]) * 1000
            c["ping_sent"] = None
            if self.metrics:
                self.metrics.latency(rtt_ms)

    def remove(self, conn):
        self.conns.pop(conn, None)

    async def run(self):
        """Background task: ping everyone, drop anyone silent for too long."""
        while True:
            await asyncio.sleep(self.interval)
            now = time.monotonic()
            for conn, c in list(self.conns.items()):
                if now - c["last_seen"] > self.timeout:
                    print(f"[heartbeat] no reply for {self.timeout:.0f}s -> dropping connection")
                    self.conns.pop(conn, None)
                    asyncio.create_task(_quietly(c["drop"]()))
                    continue
                if c["ping_sent"] is None:          # time one ping at a time
                    c["ping_sent"] = time.monotonic()
                # each ping runs on its own, so one slow phone can't delay the others
                asyncio.create_task(_quietly(c["send_ping"]()))


class HttpPresence:
    def __init__(self, metrics=None, timeout=10.0):
        self.metrics = metrics
        self.timeout = timeout
        self.waiting = {}     # client key -> number of /poll requests currently open
        self.last_seen = {}   # client key -> time its last request finished
        self._task = None

    def _key(self, client):
        return ("http", client)     # kept apart from WebSocket objects in metrics

    def poll_started(self, client):
        self.waiting[client] = self.waiting.get(client, 0) + 1
        if self.metrics:
            self.metrics.connected(self._key(client), "B")
        if self._task is None or self._task.done():
            self._task = asyncio.get_running_loop().create_task(self.run())

    def poll_ended(self, client):
        self.waiting[client] = max(0, self.waiting.get(client, 0) - 1)
        self.last_seen[client] = time.monotonic()

    async def run(self):
        while True:
            await asyncio.sleep(2)
            now = time.monotonic()
            for client in list(self.waiting):
                idle = now - self.last_seen.get(client, now)
                if self.waiting[client] == 0 and idle > self.timeout:
                    del self.waiting[client]
                    self.last_seen.pop(client, None)
                    if self.metrics:
                        self.metrics.disconnected(self._key(client))


async def _quietly(coro):
    try:
        await asyncio.wait_for(coro, timeout=2)
    except Exception:
        pass   # a failed ping just means the link is dead; the timeout will drop it


# Shared instances used by protocols/ws.py and server/protocols/http.py
heartbeat = Heartbeat(shared_metrics, interval=3, timeout=10)
presence = HttpPresence(shared_metrics, timeout=10)
