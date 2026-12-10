"""
Metric 2: WebSocket vs HTTP long-polling.

Runs two test users (sender + receiver) against the server, sends N messages of the
same size over each protocol, and measures:
  - latency: time from send to the receiver getting the msg (ms)
  - bytes per message on the wire, including HTTP headers / WebSocket frame header

Usage (server must be running, both users already registered):
  python bench/protocol_bench.py --host 192.168.x.x:8000 --sender-token T1 --receiver-token T2 --to bob
Requires: pip install httpx websockets
"""
import argparse
import asyncio
import json
import statistics
import time
import uuid

import httpx
import websockets

BODY = {"nonce": "A" * 32, "ciphertext": "B" * 120}  # fixed size, same for both protocols


def envelope(to):
    return {"type": "send", "client_msg_id": str(uuid.uuid4()), "to": to,
            "body": BODY, "sent_at": int(time.time() * 1000)}


def ws_frame_bytes(payload: str) -> int:
    n = len(payload.encode())
    header = 2 if n < 126 else 4  # client->server frames add 4-byte mask
    return n + header + 4


def http_request_bytes(req: httpx.Request) -> int:
    line = f"{req.method} {req.url.raw_path.decode()} HTTP/1.1\r\n"
    hdrs = "".join(f"{k}: {v}\r\n" for k, v in req.headers.items()) + "\r\n"
    return len(line) + len(hdrs) + len(req.content)


async def bench_ws(host, s_tok, r_tok, to, n):
    lat, size = [], []
    async with websockets.connect(f"ws://{host}/ws?token={s_tok}") as snd, \
               websockets.connect(f"ws://{host}/ws?token={r_tok}") as rcv:
        for _ in range(n):
            env = envelope(to)
            raw = json.dumps(env)
            t0 = time.perf_counter()
            await snd.send(raw)
            while True:
                m = json.loads(await rcv.recv())
                if m.get("type") == "msg":
                    break
            lat.append((time.perf_counter() - t0) * 1000)
            size.append(ws_frame_bytes(raw))
            await snd.recv()  # drain the ack
    return lat, size


async def bench_http(host, s_tok, r_tok, to, n):
    lat, size = [], []
    base = f"http://{host}"
    async with httpx.AsyncClient(timeout=30) as c:
        since = max([m["id"] for m in (await c.get(f"{base}/poll?since=0",
                     headers={"Authorization": f"Bearer {r_tok}"})).json()] or [0])
        for _ in range(n):
            env = envelope(to)
            poll = asyncio.create_task(c.get(f"{base}/poll?since={since}",
                                              headers={"Authorization": f"Bearer {r_tok}"}))
            await asyncio.sleep(0.05)  # let the poll start waiting
            t0 = time.perf_counter()
            req = c.build_request("POST", f"{base}/send", json=env,
                                  headers={"Authorization": f"Bearer {s_tok}"})
            await c.send(req)
            msgs = (await poll).json()
            lat.append((time.perf_counter() - t0) * 1000)
            size.append(http_request_bytes(req))
            since = max(m["id"] for m in msgs)
    return lat, size


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True)
    ap.add_argument("--sender-token", required=True)
    ap.add_argument("--receiver-token", required=True)
    ap.add_argument("--to", required=True, help="receiver username")
    ap.add_argument("-n", type=int, default=30)
    a = ap.parse_args()

    for name, fn in (("WebSocket", bench_ws), ("HTTP long-poll", bench_http)):
        lat, size = await fn(a.host, a.sender_token, a.receiver_token, a.to, a.n)
        print(f"{name:15} avg latency {statistics.mean(lat):7.1f} ms   "
              f"median {statistics.median(lat):7.1f} ms   avg bytes/msg {statistics.mean(size):6.0f}")


if __name__ == "__main__":
    asyncio.run(main())
