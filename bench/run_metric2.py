"""bench/run_metric2.py - one command for Metric 2 (WebSocket vs HTTP long-polling).

Registers two throwaway test users, logs them in, then runs bench/protocol_bench.py
with their tokens. The server must already be running.

Usage, from the repo root:
    python bench/run_metric2.py --host <laptop-IP>:8000
"""
import argparse
import os
import subprocess
import sys

import httpx

ap = argparse.ArgumentParser()
ap.add_argument("--host", default="localhost:8000")
ap.add_argument("-n", type=int, default=30, help="messages per protocol")
args = ap.parse_args()

base = f"http://{args.host}"
tokens = {}
for user in ("bench_sender", "bench_receiver"):
    # Register (409 = already registered, fine), then log in to get a token.
    httpx.post(f"{base}/register", json={"username": user, "auth_hash": "bench-" + user, "public_key": "bench"})
    r = httpx.post(f"{base}/login", json={"username": user, "auth_hash": "bench-" + user})
    r.raise_for_status()
    tokens[user] = r.json()["token"]

bench = os.path.join(os.path.dirname(os.path.abspath(__file__)), "protocol_bench.py")
sys.exit(subprocess.call([
    sys.executable, bench, "--host", args.host,
    "--sender-token", tokens["bench_sender"],
    "--receiver-token", tokens["bench_receiver"],
    "--to", "bench_receiver", "-n", str(args.n),
]))
