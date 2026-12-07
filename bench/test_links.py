"""
Testing helper (Person 3): create test users and print links that log a phone straight in.

Until the real login screen exists, ui.js reads ?user=...&token=... from the address.
This script registers the test users (if needed), logs each one in to get a real
session token, and prints one WebSocket link and one HTTP link per user.

Usage (server must be running):
    python bench/test_links.py                 # users alice, bob
    python bench/test_links.py alice bob carol dana
"""
import socket
import sys

import httpx

PORT = 8000


def laptop_ip():
    """The laptop's address on the Wi-Fi/hotspot (the one phones must use)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # no packet is sent; this just picks the right interface
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def main():
    users = sys.argv[1:] or ["alice", "bob"]
    base = f"http://127.0.0.1:{PORT}"
    ip = laptop_ip()
    for user in users:
        creds = {"username": user, "auth_hash": "test-only-" + user}
        httpx.post(f"{base}/register", json={**creds, "public_key": "test"})  # 409 if it exists: fine
        r = httpx.post(f"{base}/login", json=creds)
        r.raise_for_status()
        token = r.json()["token"]
        print(f"\n{user}")
        print(f"  WebSocket: http://{ip}:{PORT}/?user={user}&token={token}")
        print(f"  HTTP:      http://{ip}:{PORT}/?user={user}&token={token}&protocol=http")
    print(f"\nMetrics page: http://{ip}:{PORT}/metrics.html")


if __name__ == "__main__":
    main()
