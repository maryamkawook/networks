// Protocol A transport: WebSocket.
// Same interface as http.js: connect(token, lastId), send(env), onMessage(cb)
// so ui.js never needs to know which protocol is in use.

const WsTransport = (() => {
  let sock = null;
  let handler = () => {};
  let lastId = 0;

  function connect(token, startId = 0) {
    lastId = startId;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    sock = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);

    sock.onopen = () => {
      // Catch up on anything missed while offline
      sock.send(JSON.stringify({ type: "sync", since: lastId }));
    };

    sock.onmessage = (event) => {
      const env = JSON.parse(event.data);
      if (env.type === "ping") {            // server heartbeat (Person 4)
        sock.send(JSON.stringify({ type: "pong" }));
        return;
      }
      if (env.type === "msg" && env.id > lastId) lastId = env.id;
      handler(env);
    };

    sock.onclose = () => handler({ type: "disconnected" }); // Person 4's reconnect logic listens for this
  }

  function send(env) {
    if (!sock || sock.readyState !== WebSocket.OPEN) return false; // caller keeps it unacked and retries
    sock.send(JSON.stringify(env));
    return true;
  }

  function onMessage(cb) { handler = cb; }

  return { connect, send, onMessage, name: "websocket" };
})();
