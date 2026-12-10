// Protocol A transport: WebSocket.
// Same interface as http.js: connect(token, lastId), send(env), onMessage(cb), close()
// so ui.js never needs to know which protocol is in use.
//
// Events passed to the UI (besides server messages msg/ack/error):
//   {"type":"connected"}     the socket opened
//   {"type":"disconnected"}  the socket closed or failed (UI decides when to reconnect)
//   {"type":"ping"}          server heartbeat; already answered with "pong" here

const WsTransport = (() => {
  let sock = null;
  let handler = () => {};
  let lastId = 0;

  function connect(token, startId = 0) {
    close();                                   // never keep two sockets open
    lastId = Math.max(lastId, startId);
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const s = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
    sock = s;

    s.onopen = () => {
      // Catch up on anything missed while offline, then tell the UI we're online
      s.send(JSON.stringify({ type: "sync", since: lastId }));
      handler({ type: "connected" });
    };

    s.onmessage = (event) => {
      const env = JSON.parse(event.data);
      if (env.type === "ping") {               // server heartbeat: answer, then let the UI know
        s.send(JSON.stringify({ type: "pong" }));
      }
      if (env.type === "msg" && env.id > lastId) lastId = env.id;
      handler(env);
    };

    s.onclose = (event) => {
      if (s !== sock) return;                  // an old socket we already replaced: ignore
      sock = null;
      if (event.code === 4401) handler({ type: "error", error: "login token rejected" });
      handler({ type: "disconnected" });
    };
  }

  function send(env) {
    if (!sock || sock.readyState !== WebSocket.OPEN) return false; // caller keeps it unacked and retries
    sock.send(JSON.stringify(env));
    return true;
  }

  // Close on purpose (UI reconnecting). No "disconnected" event for a socket we closed ourselves.
  function close() {
    if (!sock) return;
    const s = sock;
    sock = null;
    s.onopen = s.onmessage = s.onclose = s.onerror = null;
    try { s.close(); } catch {}
  }

  function onMessage(cb) { handler = cb; }

  return { connect, send, onMessage, close, name: "websocket" };
})();
