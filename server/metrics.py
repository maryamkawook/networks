"""server/metrics.py — live server statistics for the /metrics page (Person 4).

How each number is counted:
  * active connections: +1 when a socket opens, -1 when it closes or the heartbeat
    drops it. Counted per protocol ("A", "B"). Keyed by the connection object, so
    closing the same connection twice never subtracts twice.
  * messages/s and bytes/s: every chat message the server receives is logged with
    its time and size. Rate = what arrived in the last WINDOW seconds / WINDOW.
  * average latency: round-trip time of the heartbeat ping -> pong, measured only
    on the server's clock (phone clocks differ from the laptop's, so subtracting a
    phone timestamp from a server timestamp would give wrong numbers).

Everything runs on one asyncio event loop, so no locks are needed.
"""
import time
from collections import deque

from fastapi import APIRouter
from fastapi.responses import FileResponse


class Metrics:
    WINDOW = 5.0              # seconds used for the per-second rates

    def __init__(self):
        self.conns = {}                       # connection -> protocol name
        self.events = deque()                 # (time, nbytes) of recent messages
        self.latencies = deque(maxlen=100)    # last 100 round-trip samples, in ms
        self.total_messages = 0
        self.started = time.time()

    # --- called by the server ---
    def connected(self, conn, proto="A"):
        self.conns[conn] = proto

    def disconnected(self, conn):
        self.conns.pop(conn, None)            # safe to call more than once

    def message(self, nbytes):
        self.events.append((time.monotonic(), nbytes))
        self.total_messages += 1

    def latency(self, ms):
        self.latencies.append(ms)

    # --- read by /metrics.json ---
    def snapshot(self):
        now = time.monotonic()
        while self.events and now - self.events[0][0] > self.WINDOW:
            self.events.popleft()             # forget events older than the window
        per_proto = {"A": 0, "B": 0}
        for proto in self.conns.values():
            per_proto[proto] = per_proto.get(proto, 0) + 1
        return {
            "active_total": len(self.conns),
            "active": per_proto,
            "msgs_per_sec": round(len(self.events) / self.WINDOW, 2),
            "bytes_per_sec": round(sum(b for _, b in self.events) / self.WINDOW, 1),
            "avg_latency_ms": round(sum(self.latencies) / len(self.latencies), 1)
                              if self.latencies else None,
            "total_messages": self.total_messages,
            "uptime_s": int(time.time() - self.started),
        }


# One shared instance: ws.py, http.py and server.py all import this same object.
metrics = Metrics()

# The /metrics page and its data. server.py only needs: app.include_router(metrics_router)
metrics_router = APIRouter()


@metrics_router.get("/metrics")
def metrics_page():
    return FileResponse("server/metrics.html")


@metrics_router.get("/metrics.json")
def metrics_json():
    return metrics.snapshot()
