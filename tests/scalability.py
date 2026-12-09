"""tests/scalability.py — Metric 3: scalability (Person 4).

Simulates 1, 5, 10 and 20 clients chatting at the same time over Protocol A
(WebSocket) and measures how long each message takes to reach its recipient.

How it works, per level N:
  * N simulated users connect (user i sends to user i+1, the last one to the first;
    with N = 1 the user messages itself).
  * Every client sends MESSAGES messages, one every INTERVAL seconds, all clients
    at the same time. So the server's load grows with N (N x 1/INTERVAL msg/s).
  * Latency = time from a client sending a message to the recipient receiving it.
    Sender and recipient are in this one script, so both times come from the same
    clock (no phone-clock differences).
  * Results: average, median, 95th percentile, worst, and lost messages.

Each simulated user registers and logs in like a phone would (throwaway "test_load..."
test accounts). Messages carry a dummy body, so encryption cost is not included here
(Person 2 measures that separately).

Run it with the server running (uvicorn server.server:app ...), from the repo root:
    python tests/scalability.py                              # server on this laptop
    python tests/scalability.py --host 172.20.10.8:8000      # from another laptop on the hotspot
Outputs: results/scalability.csv and results/scalability.png (chart for the report).
"""
import argparse
import asyncio
import csv
import json
import os
import random
import statistics
import time
import urllib.request
import uuid

import websockets


def login_test_user(host, username):
    """Register + log in a throwaway test user (Person 1's /register and /login). Returns its token."""
    secret = uuid.uuid4().hex          # stands in for the auth_hash a phone would derive
    def post(path, data):
        req = urllib.request.Request(f"http://{host}{path}", data=json.dumps(data).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.load(r)
    post("/register", {"username": username, "auth_hash": secret, "public_key": "test"})
    return post("/login", {"username": username, "auth_hash": secret})["token"]


async def run_level(host, n, messages, interval, timeout):
    users = [f"test_load{n}_{i}_{uuid.uuid4().hex[:4]}" for i in range(n)]  # fresh names each run
    sent = {}          # message tag -> time it was sent
    latencies = []     # ms, one per delivered message
    expected = n * messages
    all_in = asyncio.Event()

    tokens = [await asyncio.to_thread(login_test_user, host, u) for u in users]
    socks = [await websockets.connect(f"ws://{host}/ws?token={t}") for t in tokens]

    async def reader(me, ws):
        """Receive frames: answer heartbeats, time messages addressed to this user."""
        try:
            async for raw in ws:
                m = json.loads(raw)
                if m.get("type") == "ping":
                    await ws.send('{"type":"pong"}')
                elif m.get("type") == "msg" and m.get("to") == me:
                    tag = m["body"]["ciphertext"]
                    if tag in sent:
                        latencies.append((time.perf_counter() - sent.pop(tag)) * 1000)
                        if len(latencies) >= expected:
                            all_in.set()
        except websockets.ConnectionClosed:
            pass

    async def writer(i, ws):
        to = users[(i + 1) % n]
        await asyncio.sleep(random.uniform(0, interval))   # don't all fire in lockstep
        for k in range(messages):
            tag = f"{users[i]}#{k}"
            env = {"type": "send", "client_msg_id": str(uuid.uuid4()), "to": to,
                   "body": {"nonce": "", "ciphertext": tag}, "sent_at": int(time.time() * 1000)}
            sent[tag] = time.perf_counter()
            await ws.send(json.dumps(env))
            await asyncio.sleep(interval)

    readers = [asyncio.create_task(reader(u, ws)) for u, ws in zip(users, socks)]
    started = time.perf_counter()
    await asyncio.gather(*(writer(i, ws) for i, ws in enumerate(socks)))
    try:
        await asyncio.wait_for(all_in.wait(), timeout)      # wait for stragglers
    except asyncio.TimeoutError:
        pass
    duration = time.perf_counter() - started

    for ws in socks:
        await ws.close()
    for r in readers:
        r.cancel()

    lat = sorted(latencies)
    return {
        "clients": n,
        "messages_sent": expected,
        "delivered": len(lat),
        "lost": expected - len(lat),
        "msgs_per_sec": round(expected / duration, 1),
        "avg_ms": round(statistics.mean(lat), 2) if lat else None,
        "median_ms": round(statistics.median(lat), 2) if lat else None,
        "p95_ms": round(lat[int(0.95 * (len(lat) - 1))], 2) if lat else None,
        "max_ms": round(lat[-1], 2) if lat else None,
    }


def save_csv(rows, path):
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def save_chart(rows, path):
    import matplotlib
    matplotlib.use("Agg")                     # draw to a file, no window
    import matplotlib.pyplot as plt

    BLUE, ORANGE = "#257de0", "#f47230"       # validated colour-blind-safe pair
    TEXT, MUTED, GRID = "#191919", "#666666", "#e6e6e6"
    x = [r["clients"] for r in rows]
    avg = [r["avg_ms"] for r in rows]
    p95 = [r["p95_ms"] for r in rows]

    fig, ax = plt.subplots(figsize=(6.4, 3.6), dpi=200)
    ax.plot(x, p95, color=ORANGE, lw=2, marker="o", ms=6, label="95th percentile")
    ax.plot(x, avg, color=BLUE, lw=2, marker="o", ms=6, label="Average")
    # direct labels at the right end of each line (text in text colour, not series colour)
    for series, name in ((avg, "Average"), (p95, "95th percentile")):
        ax.annotate(f"{name}: {series[-1]:.1f} ms", (x[-1], series[-1]), xytext=(8, 0),
                    textcoords="offset points", va="center", fontsize=8, color=TEXT)

    ax.set_xticks(x)
    ax.set_xlabel("Simultaneous clients", color=MUTED, fontsize=9)
    ax.set_ylabel("Delivery latency (ms)", color=MUTED, fontsize=9)
    ax.set_ylim(bottom=0)
    ax.set_xlim(0, x[-1] * 1.35)              # room for the end labels
    ax.set_title("Message delivery latency vs number of clients", color=TEXT, fontsize=11,
                 loc="left", pad=26)
    ax.grid(axis="y", color=GRID, lw=0.8)
    ax.tick_params(colors=MUTED, labelsize=8)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(GRID)
    # legend in one row above the plot, so it can never cover a line
    ax.legend(frameon=False, fontsize=8, loc="lower left", bbox_to_anchor=(0, 1.0), ncol=2,
              labelcolor=TEXT, borderaxespad=0.2)
    fig.tight_layout()
    fig.savefig(path)


async def main():
    ap = argparse.ArgumentParser(description="Scalability test: latency vs number of clients")
    ap.add_argument("--host", default="localhost:8000", help="server address, e.g. 172.20.10.8:8000")
    ap.add_argument("--levels", default="1,5,10,20", help="client counts to test")
    ap.add_argument("--messages", type=int, default=30, help="messages each client sends")
    ap.add_argument("--interval", type=float, default=0.2, help="seconds between a client's messages")
    args = ap.parse_args()

    rows = []
    for n in [int(v) for v in args.levels.split(",")]:
        print(f"Testing {n:>2} client(s)...", end=" ", flush=True)
        r = await run_level(args.host, n, args.messages, args.interval, timeout=10)
        rows.append(r)
        print(f"avg {r['avg_ms']} ms | p95 {r['p95_ms']} ms | lost {r['lost']}/{r['messages_sent']}")
        await asyncio.sleep(2)                # let the server settle between levels

    os.makedirs("results", exist_ok=True)
    save_csv(rows, "results/scalability.csv")
    save_chart(rows, "results/scalability.png")

    print("\nclients | msgs/s | avg ms | median ms | p95 ms | max ms | lost")
    for r in rows:
        print(f"{r['clients']:>7} | {r['msgs_per_sec']:>6} | {r['avg_ms']:>6} | {r['median_ms']:>9} | "
              f"{r['p95_ms']:>6} | {r['max_ms']:>6} | {r['lost']}")
    print("\nSaved results/scalability.csv and results/scalability.png")


if __name__ == "__main__":
    asyncio.run(main())
