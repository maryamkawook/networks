// client/ui.js — chat UI + connection stability (Person 4)
//
// Talks to the server ONLY through the team's transports (transports/ws.js and
// transports/http.js), so the same UI works on Protocol A and Protocol B.
// Pick the protocol with ?protocol=http in the URL (default: WebSocket).
// Load order in index.html: sodium.js + crypto.js (needed by login.js), transports, login.js, ui.js.
//
// Events the transport hands us:
//   {"type":"msg", "id", "from", "to", "body", "sent_at", "server_ts"}
//   {"type":"ack", "client_msg_id", "id"}
//   {"type":"ping"}            (WebSocket heartbeat; the transport already answered it)
//   {"type":"connected"} / {"type":"disconnected"}
//   {"type":"error", "error"}

// =====================================================================
// HOOKS — how the UI uses the other team members' parts
// =====================================================================
// Login (Person 1, client/login.js): shows the login screen, then fires "logged-in"
//   with window.session = {username, token, publicKey, privateKey}. The UI starts then.
//   Contacts come from Person 1's GET /users.
let ME = null;      // my username, from the login
let TOKEN = null;   // session token from POST /login, sent when connecting

// Encryption (Person 2, client/crypto.js): every message is encrypted on the phone before
// it is sent, and decrypted on the phone before it is shown. The server only sees ciphertext.
//   encryptForUser(to, text) -> {nonce, ciphertext}   (uses to's public key + my private key)
//   decryptMessage(msg)      -> text                  (works for received, sent and history)
async function encryptFor(to, text) {
  return encryptForUser(to, text);
}
async function decryptFrom(msg) {
  return decryptMessage(msg);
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
let connectTimer = null;     // gives up on a connection attempt that hangs
let isOnline  = false;

const HEARTBEAT_TIMEOUT = 10000;  // server pings every ~3 s; 10 s of silence = dead link
const RETRY_DELAY       = 2000;
const RESEND_AFTER      = 3000;   // resend an unacked message if 3 s passed with no ack
const CONNECT_TIMEOUT   = 5000;   // a connection attempt that hasn't opened in 5 s is retried

// =====================================================================
// CONNECTION: connect, notice dead links, reconnect, resend
// =====================================================================
function connect() {
  if (!TOKEN) return;                 // not logged in yet
  clearTimeout(retryTimer);
  retryTimer = null;
  setStatus(false, "connecting…");
  transport.connect(TOKEN, lastId);   // the transport sends "sync since lastId" for us
  if (transport.name === "http") { setStatus(true); return; }   // HTTP has no handshake; its errors set offline
  // Right after airplane mode the phone may still be on mobile data, and a WebSocket
  // attempt can hang for up to a minute before failing. Don't wait: retry after 5 s.
  clearTimeout(connectTimer);
  connectTimer = setTimeout(() => { if (!isOnline) reconnectNow(); }, CONNECT_TIMEOUT);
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
      addMessage(mine ? env.to : env.from, { text, mine, id: env.id, pending: false, time: env.server_ts || Date.now() });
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
  const to = current;                    // fix the recipient now: the user may switch chats while we encrypt
  if (!to || text.trim() === "") return;
  box.value = "";
  autoGrow();
  box.focus();

  let body;
  try {
    body = await encryptFor(to, text);
  } catch (err) {
    // e.g. no such user, so there's no public key to encrypt for
    box.value = text;
    autoGrow();
    $("log").appendChild(note(`Couldn't send: ${err.message}. Check the username.`, "error"));
    scrollToBottom();
    return;
  }
  const frame = {
    type: "send",
    client_msg_id: newId(),
    to: to,
    body,
    sent_at: Date.now(),
  };
  outbox.set(frame.client_msg_id, { frame, lastTry: Date.now() });   // kept until acked
  addMessage(to, { text, mine: true, cmid: frame.client_msg_id, pending: true, time: Date.now() });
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
const LINK_NAME = transport.name === "http" ? "HTTP long-polling" : "WebSocket";

// Connection state shown with the signal bars: online / connecting / offline
function setStatus(online, label) {
  isOnline = online;
  if (online) clearTimeout(connectTimer);
  const state = online ? "online" : (label ? "connecting" : "offline");
  const text = { online: "Online", connecting: "Connecting…", offline: "Offline" }[state];
  for (const el of document.querySelectorAll(".status")) {
    el.className = "status " + state;
    el.querySelector(".label").textContent = text;
    el.title = `${text} (${LINK_NAME})`;
  }
  $("banner").hidden = state !== "offline";
}

// Same name -> same colour every time
const AVATAR_COLORS = ["#2f6fed", "#0f8a6c", "#b4527a", "#a86a12", "#6a4ce2", "#1f7fa8"];
function paintAvatar(el, name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  el.style.background = AVATAR_COLORS[h % AVATAR_COLORS.length];
  el.textContent = [...name][0] || "?";
}

function clock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function ensureContact(name) {
  if (!chats.has(name)) { chats.set(name, []); renderContacts(); }
}

// Every message is stored under its own contact, so it only ever appears in that chat
function addMessage(contact, msg) {
  ensureContact(contact);
  chats.get(contact).push(msg);
  if (contact === current) {
    const list = chats.get(contact);
    if (list.length === 1) $("log").replaceChildren();   // remove "no messages yet"
    $("log").append(...withHeader(msg, list[list.length - 2]));
    scrollToBottom();
  } else if (!msg.mine) {
    unread.set(contact, (unread.get(contact) || 0) + 1);
  }
  renderContacts();                       // update the preview line and order
}

function markDelivered(contact, cmid, id) {
  const msg = (chats.get(contact) || []).find(x => x.cmid === cmid);
  if (msg) { msg.pending = false; msg.id = id; }
  const el = document.querySelector(`[data-cmid="${cmid}"]`);
  if (el) {
    el.classList.remove("pending");
    el.querySelector(".meta").textContent = "";
  }
}

// Messages are grouped: a "name  time" line starts a new group when the sender
// changes or 5 minutes have passed since the previous message.
function withHeader(msg, prev) {
  const startsGroup = !prev || prev.mine !== msg.mine || msg.time - prev.time > 5 * 60 * 1000;
  if (!startsGroup) return [bubble(msg)];
  const head = document.createElement("div");
  head.className = "group-head";
  const who = document.createElement("span");
  who.className = "who-said";
  who.textContent = msg.mine ? "You" : current;
  const when = document.createElement("time");
  when.textContent = friendlyTime(msg.time);
  head.append(who, when);
  return [head, bubble(msg)];
}

function friendlyTime(ms) {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? clock(ms)
                 : d.toLocaleDateString([], { weekday: "long" }) + " " + clock(ms);
}

function bubble(msg) {
  const div = document.createElement("div");
  div.className = "bubble " + (msg.mine ? "mine" : "theirs") + (msg.pending ? " pending" : "");
  const text = document.createElement("span");
  text.className = "text";
  text.dir = "auto";                // Arabic lines go right-to-left automatically
  text.textContent = msg.text;      // NEVER innerHTML: text is shown, never run as HTML
  const meta = document.createElement("span");
  meta.className = "meta";
  meta.textContent = msg.pending ? "Sending…" : "";
  div.append(text, meta);
  if (msg.cmid) div.dataset.cmid = msg.cmid;
  return div;
}

function renderContacts() {
  const ul = $("contacts");
  ul.replaceChildren();
  // most recent conversation first
  const names = [...chats.keys()].filter(n => n !== ME).sort((a, b) => {
    const la = chats.get(a).at(-1), lb = chats.get(b).at(-1);
    return (lb ? lb.time : 0) - (la ? la.time : 0) || a.localeCompare(b);
  });
  if (names.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No chats yet. Type a username above to start one.";
    ul.appendChild(li);
    return;
  }
  for (const name of names) {
    const last = chats.get(name).at(-1);
    const li = document.createElement("li");
    if (name === current) li.className = "active";

    const avatar = document.createElement("span");
    avatar.className = "avatar";
    paintAvatar(avatar, name);

    const row = document.createElement("div");
    row.className = "row";
    const top = document.createElement("div");
    top.className = "top";
    const nm = document.createElement("span");
    nm.className = "contact-name";
    nm.textContent = name;
    const when = document.createElement("span");
    when.className = "when";
    when.textContent = last ? clock(last.time) : "";
    top.append(nm, when);
    const preview = document.createElement("div");
    preview.className = "preview";
    preview.dir = "auto";
    preview.textContent = last ? (last.mine ? "You: " : "") + last.text.split("\n")[0] : "No messages yet";
    row.append(top, preview);

    li.append(avatar, row);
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
  $("app").classList.add("in-chat");
  $("title").textContent = name;
  paintAvatar($("peer-avatar"), name);
  $("peer-avatar").hidden = false;
  $("composer").hidden = false;
  $("msg").placeholder = `Message ${name}`;
  const msgs = chats.get(name);
  if (msgs.length) {
    $("log").replaceChildren(...msgs.flatMap((m, i) => withHeader(m, msgs[i - 1])));
  } else {
    $("log").replaceChildren(note(`No messages with ${name} yet. Say hello.`));
  }
  renderContacts();
  scrollToBottom();
  if (window.matchMedia("(min-width: 760px)").matches) $("msg").focus();
}

function showContacts() {
  current = null;
  $("app").classList.remove("in-chat");
  $("title").textContent = "";
  $("peer-avatar").hidden = true;
  $("composer").hidden = true;
  $("log").replaceChildren(note("Pick a chat, or start a new one by username."));
  renderContacts();
}

function note(text, kind) {
  const div = document.createElement("div");
  if (kind === "error") div.className = "error-note";
  else div.id = "empty-chat";
  div.textContent = text;
  return div;
}

function scrollToBottom() { $("log").scrollTop = $("log").scrollHeight; }

// The message box grows with the text, up to a limit
function autoGrow() {
  const box = $("msg");
  box.style.height = "auto";
  box.style.height = Math.min(box.scrollHeight, 140) + "px";
  $("send").classList.toggle("ready", box.value.trim() !== "");   // send button darkens when there's text
}

// --- wire up buttons ---
$("composer").onsubmit = e => { e.preventDefault(); sendMessage(); };
$("back").onclick = showContacts;
$("msg").addEventListener("input", autoGrow);
// Enter = new line (multi-line messages). Ctrl+Enter / Cmd+Enter = send on a laptop.
$("msg").addEventListener("keydown", e => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(); }
});
$("add-contact").onsubmit = e => {
  e.preventDefault();
  const name = $("new-contact").value.trim();
  $("new-contact").value = "";
  if (name && name !== ME) { ensureContact(name); openChat(name); }
  loadUsers();
};

// Login screen touches (Person 1's login.js builds the form; we only add a logo and a hint line)
(function decorateLogin() {
  const form = document.getElementById("login-form");
  if (!form) return;
  const logo = document.createElement("div");
  logo.className = "login-logo";
  logo.innerHTML = '<svg width="22" height="18" viewBox="0 0 14 12" aria-hidden="true" fill="currentColor">' +
    '<rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5.5" y="4.5" width="3" height="7.5" rx="1"/>' +
    '<rect x="11" y="0" width="3" height="12" rx="1"/></svg>';   // fixed icon, no user text
  const sub = document.createElement("p");
  sub.className = "login-sub";
  sub.textContent = "Log in or create an account.";
  form.prepend(logo);
  form.querySelector("h2").after(sub);
})();

// Everyone registered on the server shows up as a contact, so you can tap and chat.
// Accounts made by the test scripts (tests/scalability.py, bench/protocol_bench.py) are hidden.
const USERS_REFRESH = 5000;   // check for newly registered people every 5 s
const isTestAccount = name => name.startsWith("test_") || name.startsWith("bench_");
async function loadUsers() {
  try {
    const res = await fetch("/users");
    if (res.ok) for (const name of await res.json()) if (name !== ME && !isTestAccount(name)) ensureContact(name);
  } catch { /* offline: contacts still come from messages and "Start" */ }
}

// Start only after Person 1's login screen has logged us in
window.addEventListener("logged-in", e => {
  ME = e.detail.username;
  TOKEN = e.detail.token;
  $("me-name").textContent = ME;
  paintAvatar($("me-avatar"), ME);
  $("link").textContent = `Connected via ${LINK_NAME}`;
  showContacts();
  loadUsers();
  connect();
  // People who register after we logged in show up by themselves
  setInterval(loadUsers, USERS_REFRESH);
});
