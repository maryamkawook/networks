
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse

app = FastAPI()
clients = set()  # all currently connected phones

@app.get("/")
def index():
    return FileResponse("client/index.html")

@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    clients.add(ws)
    try:
        while True:
            text = await ws.receive_text()
            for c in list(clients):          # send to everyone
                try:
                    await c.send_text(text)
                except Exception:
                    clients.discard(c)
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(ws)                  # one client leaving doesn't affect others
