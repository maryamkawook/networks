"""server/stability.py — heartbeat that finds and drops dead connections (Person 4).

Why: when a phone loses Wi-Fi or goes into airplane mode, it never sends a
"close" — the server's socket just goes silent. TCP alone can take minutes to
notice. So every INTERVAL seconds the server sends {"type":"ping"}; the phone
answers {"type":"pong"}. Any frame from the phone counts as "alive". A
connection silent for more than TIMEOUT seconds is dropped, which also takes it
out of the active-connection count.

The heartbeat doesn't know about WebSockets or protocols: each connection gives
it two functions, send_ping() and drop(), so the same code works for Protocol A
and Protocol B.
"""
import asyncio
import time


class Heartbeat:
    def __init__(self, metrics=None, interval=3.0, timeout=10.0):
        self.metrics = metrics
        self.interval = interval
        self.timeout = timeout
        self.conns = {}   # connection -> {"last_seen", "ping_sent", "send_ping", "drop"}

    def add(self, conn, send_ping, drop):
        """Start watching a connection. send_ping/drop are async functions."""
        self.conns[conn] = {"last_seen": time.monotonic(), "ping_sent": None,
                            "send_ping": send_ping, "drop": drop}

    def seen(self, conn):
        """Call on EVERY frame received from this connection."""
        c = self.conns.get(conn)
        if c:
            c["last_seen"] = time.monotonic()

    def pong(self, conn):
        """Call when a {"type":"pong"} arrives: records the round-trip latency."""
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
                    asyncio.create_task(self._quietly(c["drop"]()))
                    continue
                if c["ping_sent"] is None:          # time only one ping at a time
                    c["ping_sent"] = time.monotonic()
                # each ping runs separately, so one slow phone can't delay the others
                asyncio.create_task(self._quietly(c["send_ping"]()))

    @staticmethod
    async def _quietly(coro):
        try:
            await asyncio.wait_for(coro, timeout=2)
        except Exception:
            pass   # a failed ping just means the link is dead; the timeout will drop it
