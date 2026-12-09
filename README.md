# networks

## Run it

From the repo folder (`networks`), on the server laptop:

**First time only**
```
python -m venv .venv
.venv\Scripts\Activate.ps1          (Mac/Linux: source .venv/bin/activate)
python -m pip install -r requirements.txt
```
If Windows says "running scripts is disabled": `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

**Network:** connect the laptop and all phones to the same hotspot. Find the laptop's address with
`ipconfig` (IPv4 Address under "Wireless LAN adapter Wi-Fi"). On Windows, allow port 8000 once
(PowerShell as administrator):
```
New-NetFirewallRule -DisplayName "Chat app port 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private,Public
```

**Start the server**
```
uvicorn server.server:app --host 0.0.0.0 --port 8000
```

**Open it:** `http://<laptop-IP>:8000` (WebSocket), `http://<laptop-IP>:8000/?protocol=http` (HTTP long-polling),
`http://<laptop-IP>:8000/metrics` (live metrics). Register on each phone, then tap a contact.
Accounts and messages are kept in `chat.db`.

**Scalability test** (server running): `python tests/scalability.py --host <laptop-IP>:8000`
→ `results/scalability.csv` and `results/scalability.png`
