// client/ui.js — chat UI + connection stability (Person 4)
//
// Talks to the server ONLY through the team's transports (transports/ws.js and
// transports/http.js), so the same UI works on Protocol A and Protocol B.
// Pick the protocol with ?protocol=http in the URL (default: WebSocket).
//
// Events the transport hands us:
//   {"type":"msg", "id", "from", "to", "body", "sent_at", "server_ts"}
//   {"type":"ack", "client_msg_id", "id"}
//   {"type":"ping"}            (WebSocket heartbeat; the transport already answered it)
//   {"type":"connected"} / {"type":"disconnected"}
//   {"type":"error", "error"}

// =====================================================================
// HOOKS — parts other teammates own. Replace these when theirs are ready.
// =====================================================================
const params = new URLSearchParams(location.search);

// TODO(login teammate): take both from the real login screen.
// For testing: http://<laptop-IP>:8000/?user=alice   (test server: token = username)
const ME    = params.get("user") || prompt("Your username") || "guest";
const TOKEN = params.get("token") || ME;

// TODO(encryption teammate): replace these two with the real E2E functions.
// Placeholder = base64 only (NOT encryption), so the UI can be tested now.
// Note: on phones over plain http, crypto.subtle does not exist (needs https),
// so the real encryption must use a JS library such as tweetnacl.
async function encryptFor(to, text) {
  return { nonce: "", ciphertext: b64encode(text) };
}
async function decryptFrom(msg) {
  return b64decode(msg.body.ciphertext);
}

// UTF-8 safe base64 (plain btoa() breaks on Arabic)
function b64encode(str) {
  let bin = "";
  for (const byte of new TextEncoder().encode(str)) bin += String.fromCharCode(byte);
  return btoa(bin);
}
function b64decode(b64) {
  return new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
}

// =====================================================================
// STATE
// =====================================================================
const transport = pickTransport();   // from transports/http.js: WsTransport or HttpTransport
const chats   = new Map();   // contact name -> array of {text, mine, id, cmid, pending}
const unread  = new Map();   // contact name -> number of unread messages
const shown   = new Set();   // server ids already on screen -> no duplicates
const outbox  = new Map();   // client_msg_id -> {frame, lastTry}; kept until the server acks it
let lastId    = 0;           // highest message id received; used for "sync since"
let current   = null;        // contact whose chat is open (null = contacts list)
let lastHeard = 0;           // time of the last ping/message from the server
let gotPings  = false;       // only WebSocket sends pings; the dead-link check needs them
let retryTimer = null;

const HEARTBEAT_TIMEOUT = 10000;  // server pings every ~3 s; 10 s of silence = dead link
const RETRY_DELAY       = 2000;
const RESEND_AFTER      = 3000;   // resend an unacked message if 3 s passed with no ack

// =====================================================================
// CONNECTION: connect, notice dead links, reconnect, resend
// =====================================================================
function connect() {
  clearTimeout(retryTimer);
  retryTimer = null;
  setStatus(false, "connecting…");
  transport.connect(TOKEN, lastId);   // the transport sends "sync since lastId" for us
  if (transport.name === "http") setStatus(true);   // HTTP has no handshake; its errors set offline
}

// Throw away the current connection and open a fresh one
function reconnectNow() {
  if (transport.close) transport.close();
  connect();
}

// After a drop, try again in RETRY_DELAY (only one retry waiting at a time)
function scheduleReconnect() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; connect(); }, RETRY_DELAY);
}

// Every 2 s: (1) dead-link check, (2) resend anything still unacked.
setInterval(() => {
  // Phones often don't notice a dead WebSocket (e.g. airplane mode), so if pings
  // stopped arriving for 10 s, treat the link as dead and reconnect.
  if (gotPings && Date.now() - lastHeard > HEARTBEAT_TIMEOUT) {
    gotPings = false;           // wait for pings on the new connection before checking again
    reconnectNow();
  }
  flushOutbox();
}, 2000);

// Network came back (airplane mode off, Wi-Fi rejoined) -> reconnect + sync immediately
window.addEventListener("online", reconnectNow);
window.addEventListener("offline", () => setStatus(false));
// Phone unlocked / tab brought back -> reconnect if the link went quiet meanwhile
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && gotPings &&
      Date.now() - lastHeard > HEARTBEAT_TIMEOUT) {
    reconnectNow();
  }
});

// Send every unacked message that hasn't been tried in the last RESEND_AFTER ms.
// The server ignores a client_msg_id it already saved, so resending is always safe.
async function flushOutbox(force = false) {
  const now = Date.now();
  for (const item of outbox.values()) {
    if (!force && now - item.lastTry < RESEND_AFTER) continue;
    item.lastTry = now;
    await transport.send(item.frame);   // false = not connected yet; we'll try again later
  }
}

// Handle events one at a time, in order (decrypting is async and could reorder them)
let queue = Promise.resolve();
transport.onMessage(env => {
  queue = queue.then(() => handleEvent(env)).catch(err => console.error("bad event", err));
});

async function handleEvent(env) {
  switch (env.type) {
    case "connected":
      setStatus(true);
      lastHeard = Date.now();
      flushOutbox(true);                 // resend everything unacked straight away
      return;

    case "disconnected":
      setStatus(false);
      gotPings = false;
      if (transport.name !== "http") scheduleReconnect();   // HTTP retries by itself
      return;

    case "ping":                         // heartbeat (already answered by the transport)
      gotPings = true;
      lastHeard = Date.now();
      setStatus(true);
      return;

    case "ack":                          // server saved our message
      lastHeard = Date.now();
      setStatus(true);
      confirmSent(env.client_msg_id, env.id);
      return;

    case "msg":
      lastHeard = Date.now();
      setStatus(true);
      if (shown.has(env.id)) return;     // already on screen -> ignore duplicate
      lastId = Math.max(lastId, env.id);
      if (env.from === ME && matchOwnMessage(env)) return;   // our own message coming back
      shown.add(env.id);
      const mine = env.from === ME;
      let text;
      try { text = await decryptFrom(env); }
      catch { text = "[could not decrypt message]"; }
      addMessage(mine ? env.to : env.from, { text, mine, id: env.id, pending: false });
      return;

    case "error":
      console.warn("server error:", env.error);
      return;
  }
}

// The server sends our own message back to us (for our other devices), sometimes
// before the ack. If it's one we're still waiting on, just mark it delivered
// instead of showing it a second time.
function matchOwnMessage(env) {
  for (const [cmid, item] of outbox) {
    const f = item.frame;
    if (cmid === env.client_msg_id ||
        (f.to === env.to && f.body.ciphertext === env.body.ciphertext)) {
      confirmSent(cmid, env.id);
      return true;
    }
  }
  return false;
}

function confirmSent(cmid, id) {
  const item = outbox.get(cmid);
  outbox.delete(cmid);
  shown.add(id);                         // so a later synced copy isn't shown again
  if (item) markDelivered(item.frame.to, cmid, id);
}

// =====================================================================
// SENDING
// =====================================================================
async function sendMessage() {
  const box = document.getElementById("msg");
  const text = box.value;                // sent exactly as typed (no trimming)
  if (!current || text.trim() === "") return;
  box.value = "";
  box.focus();

  const frame = {
    type: "send",
    client_msg_id: newId(),
    to: current,
    body: await encryptFor(current, text),
    sent_at: Date.now(),
  };
  outbox.set(frame.client_msg_id, { frame, lastTry: Date.now() });   // kept until acked
  addMessage(current, { text, mine: true, cmid: frame.client_msg_id, pending: true });
  await transport.send(frame);           // if offline, flushOutbox() resends it later
}

// crypto.randomUUID() only works on https/localhost, not on phones over http://IP,
// so build the id from getRandomValues (which works everywhere).
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  const h = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// =====================================================================
// UI: contacts list, chat screens, rendering
// =====================================================================
const $ = id => document.getElementById(id);

function setStatus(online, label) {
  $("status").textContent = label || (online ? "online" : "offline");
  $("status").className = online ? "online" : "offline";
}

function ensureContact(name) {
  if (!chats.has(name)) { chats.set(name, []); renderContacts(); }
}

// Every message is stored under its own contact, so it only ever appears in that chat
function addMessage(contact, msg) {
  ensureContact(contact);
  chats.get(contact).push(msg);
  if (contact === current) {
    $("log").appendChild(bubble(msg));
    scrollToBottom();
  } else if (!msg.mine) {
    unread.set(contact, (unread.get(contact) || 0) + 1);
    renderContacts();
  }
}

function markDelivered(contact, cmid, id) {
  const msg = (chats.get(contact) || []).find(x => x.cmid === cmid);
  if (msg) { msg.pending = false; msg.id = id; }
  const el = document.querySelector(`[data-cmid="${cmid}"]`);
  if (el) el.classList.remove("pending");
}

function bubble(msg) {
  const div = document.createElement("div");
  div.className = "bubble " + (msg.mine ? "mine" : "theirs") + (msg.pending ? " pending" : "");
  div.dir = "auto";                 // Arabic lines go right-to-left automatically
  div.textContent = msg.text;       // NEVER innerHTML: text is shown, never run as HTML
  if (msg.cmid) div.dataset.cmid = msg.cmid;
  return div;
}

function renderContacts() {
  const ul = $("contacts");
  ul.replaceChildren();
  const names = [...chats.keys()].filter(n => n !== ME).sort();
  if (names.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No chats yet. Add a contact below.";
    ul.appendChild(li);
    return;
  }
  for (const name of names) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = name;
    li.appendChild(label);
    const n = unread.get(name) || 0;
    if (n > 0) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = n;
      li.appendChild(badge);
    }
    li.onclick = () => openChat(name);
    ul.appendChild(li);
  }
}

function openChat(name) {
  current = name;
  unread.delete(name);
  $("title").textContent = name;
  $("back").classList.remove("hidden");
  $("contacts-screen").classList.add("hidden");
  $("chat-screen").classList.remove("hidden");
  $("log").replaceChildren(...chats.get(name).map(bubble));
  scrollToBottom();
}

function showContacts() {
  current = null;
  $("title").textContent = `Chats (${ME}, ${transport.name})`;
  $("back").classList.add("hidden");
  $("chat-screen").classList.add("hidden");
  $("contacts-screen").classList.remove("hidden");
  renderContacts();
}

function scrollToBottom() { $("log").scrollTop = $("log").scrollHeight; }

// --- wire up buttons ---
$("send").onclick = sendMessage;
$("back").onclick = showContacts;
// Enter = new line (multi-line messages). Ctrl+Enter / Cmd+Enter = send on a laptop.
$("msg").addEventListener("keydown", e => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(); }
});
$("add-contact").onsubmit = e => {
  e.preventDefault();
  const name = $("new-contact").value.trim();
  $("new-contact").value = "";
  if (name && name !== ME) { ensureContact(name); openChat(name); }
};

showContacts();
connect();
