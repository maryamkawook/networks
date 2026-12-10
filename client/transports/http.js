// Protocol B transport: HTTP long-polling.
// Same interface as ws.js: connect(token, lastId), send(env), onMessage(cb), close()
//
// Events passed to the UI (besides server messages msg/ack):
//   {"type":"connected"}     a poll succeeded (first time, or after being offline)
//   {"type":"disconnected"}  a poll failed (offline); the loop keeps retrying by itself

const HttpTransport = (() => {
  let token = "";
  let handler = () => {};
  let lastId = 0;
  let generation = 0;   // each connect() starts a new poll loop; older loops see a newer number and stop
  let state = "unknown";   // "online" / "offline": events are sent only when it changes

  const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

  async function pollLoop(myGen) {
    while (myGen === generation) {
      try {
        const res = await fetch(`/poll?since=${lastId}`, { headers: headers() });
        if (res.status === 401) handler({ type: "error", error: "login token rejected" });
        if (!res.ok) throw new Error(res.status);
        const msgs = await res.json();
        if (myGen !== generation) return;            // replaced while waiting: drop this answer
        if (state !== "online") { state = "online"; handler({ type: "connected" }); }
        for (const env of msgs) {
          if (env.id > lastId) lastId = env.id;
          handler(env);
        }
        // loop immediately: next poll goes out as soon as this one answers
      } catch (e) {
        if (myGen !== generation) return;
        if (state !== "offline") { state = "offline"; handler({ type: "disconnected" }); }
        await new Promise((r) => setTimeout(r, 2000)); // offline: wait, then retry
      }
    }
  }

  function connect(tok, startId = 0) {
    token = tok;
    lastId = Math.max(lastId, startId);
    generation++;                       // stops any older loop
    state = "unknown";
    pollLoop(generation);
  }

  function close() { generation++; state = "unknown"; }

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

  return { connect, send, onMessage, close, name: "http" };
})();

// Protocol switch: ?protocol=http in the URL (or a setting on the login screen)
function pickTransport(choice) {
  const p = choice || new URLSearchParams(location.search).get("protocol");
  return p === "http" ? HttpTransport : WsTransport;
}
