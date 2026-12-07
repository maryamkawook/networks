// Protocol B transport: HTTP long-polling.
// Same interface as ws.js: connect(token, lastId), send(env), onMessage(cb)

const HttpTransport = (() => {
  let token = "";
  let handler = () => {};
  let lastId = 0;
  let running = false;

  const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

  async function pollLoop() {
    while (running) {
      try {
        const res = await fetch(`/poll?since=${lastId}`, { headers: headers() });
        if (!res.ok) throw new Error(res.status);
        const msgs = await res.json();
        for (const env of msgs) {
          if (env.id > lastId) lastId = env.id;
          handler(env);
        }
        // loop immediately: next poll goes out as soon as this one answers
      } catch (e) {
        handler({ type: "disconnected" });
        await new Promise((r) => setTimeout(r, 2000)); // offline: wait, then retry
      }
    }
  }

  function connect(tok, startId = 0) {
    token = tok;
    lastId = startId;
    if (!running) { running = true; pollLoop(); }
  }

  async function send(env) {
    try {
      const res = await fetch("/send", { method: "POST", headers: headers(), body: JSON.stringify(env) });
      if (!res.ok) return false;
      handler(await res.json()); // the ack, same shape as on WebSocket
      return true;
    } catch {
      return false; // caller keeps it unacked and retries
    }
  }

  function onMessage(cb) { handler = cb; }

  return { connect, send, onMessage, name: "http" };
})();

// Protocol switch: ?protocol=http in the URL (or a setting on the login screen)
function pickTransport(choice) {
  const p = choice || new URLSearchParams(location.search).get("protocol");
  return p === "http" ? HttpTransport : WsTransport;
}
