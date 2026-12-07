// Protocol A transport: WebSocket.
// Same interface as http.js: connect(token, lastId), send(env), onMessage(cb)
// so ui.js never needs to know which protocol is in use.
// Lines marked [P4] are Person 4's, needed for reconnecting after a dead link.

const WsTransport = (() => {
  let sock = null;
  let handler = () => {};
  let lastId = 0;

  function connect(token, startId = 0) {
    close();                                // [P4] never leave an old socket running
    lastId = startId;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    sock = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);

    sock.onopen = () => {
      // Catch up on anything missed while offline
      sock.send(JSON.stringify({ type: "sync", since: lastId }));
      handler({ type: "connected" });       // [P4] lets the UI show "online" and resend unacked
    };

    sock.onmessage = (event) => {
      const env = JSON.parse(event.data);
      if (env.type === "ping") {            // server heartbeat (Person 4)
        sock.send(JSON.stringify({ type: "pong" }));
        handler(env);                       // [P4] UI uses pings to notice a dead link
        return;
      }
      if (env.type === "msg" && env.id > lastId) lastId = env.id;
      handler(env);
    };

    sock.onclose = () => handler({ type: "disconnected" }); // Person 4's reconnect logic listens for this
  }

  // [P4] close the current socket without reporting "disconnected" (we're replacing it)
  function close() {
    if (!sock) return;
    sock.onclose = sock.onmessage = sock.onopen = null;
    try { sock.close(); } catch {}
    sock = null;
  }

  function send(env) {
    if (!sock || sock.readyState !== WebSocket.OPEN) return false; // caller keeps it unacked and retries
    sock.send(JSON.stringify(env));
    return true;
  }

  function onMessage(cb) { handler = cb; }

  return { connect, send, onMessage, close, name: "websocket" };
})();
