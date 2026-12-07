// client/ui.js — chat UI + connection stability (Person 4)
//
// Message format (agreed by the team):
//   phone -> server  {"type":"send", "client_msg_id", "to", "body":{"nonce","ciphertext"}, "sent_at"}
//                    {"type":"sync", "since": <last message id seen>}
//                    {"type":"pong"}
//   server -> phone  {"type":"msg", "id", "from", "to", "body", "sent_at", "server_ts"}
//                    {"type":"ack", "client_msg_id", "id"}
//                    {"type":"ping"}

// =====================================================================
// HOOKS — the parts other teammates own. Replace these when theirs are ready.
// =====================================================================

// Who am I? For testing: open  http://<laptop-IP>:8000/?user=alice
// TODO(login teammate): take the username from the real login instead.
const ME = new URLSearchParams(location.search).get("user") || prompt("Your username") || "guest";

// WebSocket address. TODO(server teammate): change if the server identifies
// users another way (token, login message, ...).
function wsUrl() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws?user=${encodeURIComponent(ME)}`;
}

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
const chats   = new Map();   // contact name -> array of {text, mine, id, cmid, pending}
const unread  = new Map();   // contact name -> number of unread messages
const shown   = new Set();   // server ids already on screen -> no duplicates
const outbox  = new Map();   // client_msg_id -> frame, kept until the server acks it
let lastId    = 0;           // highest message id received; used for "sync since"
let current   = null;        // contact whose chat is open (null = contacts list)
let ws        = null;
let lastHeard = 0;           // time of the last frame from the server

const HEARTBEAT_TIMEOUT = 10000;  // server pings every ~3 s; 10 s of silence = dead link
const RETRY_DELAY       = 2000;

// =====================================================================
// CONNECTION: connect, heartbeat, reconnect
// =====================================================================
function connect() {
  // Don't open a second socket if one is already opening or open
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;

  ws = new WebSocket(wsUrl());

  ws.onopen = () => {
    lastHeard = Date.now();
    setStatus(true);
    // 1) Resend everything the server never acked (it ignores duplicates by client_msg_id).
    //    Sent BEFORE sync so the acks arrive first and our own synced copies are skipped.
    for (const frame of outbox.values()) ws.send(JSON.stringify(frame));
    // 2) Ask for everything we missed while offline.
    ws.send(JSON.stringify({ type: "sync", since: lastId }));
  };

  // Handle frames one at a time, in order (decrypting is async and could reorder them)
  let queue = Promise.resolve();
  ws.onmessage = e => {
    lastHeard = Date.now();
    queue = queue.then(() => handleFrame(e.data)).catch(err => console.error("bad frame", err));
  };

  ws.onclose = () => {
    setStatus(false);
    setTimeout(connect, RETRY_DELAY);    // keep trying until the server is back
  };
  ws.onerror = () => ws.close();          // onclose then schedules the retry
}

// Throw away the current socket and open a fresh one
function reconnectNow() {
  const old = ws;
  ws = null;
  if (old) { old.onclose = null; old.onmessage = null; try { old.close(); } catch {} }
  setStatus(false);
  connect();
}

// Phones often don't notice a dead connection (e.g. after airplane mode),
// so we also check: no ping for 10 s means the link is dead -> reconnect.
setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN && Date.now() - lastHeard > HEARTBEAT_TIMEOUT) {
    reconnectNow();
  }
}, 2000);

// Network came back (airplane mode off, Wi-Fi rejoined) -> reconnect + sync immediately
window.addEventListener("online", reconnectNow);
window.addEventListener("offline", () => setStatus(false));
// Phone unlocked / tab brought back -> make sure we're still connected
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" &&
      (!ws || ws.readyState !== WebSocket.OPEN || Date.now() - lastHeard > HEARTBEAT_TIMEOUT)) {
    reconnectNow();
  }
});

async function handleFrame(raw) {
  const m = JSON.parse(raw);

  if (m.type === "ping") {                       // heartbeat: answer straight away
    ws.send(JSON.stringify({ type: "pong" }));
    return;
  }

  if (m.type === "ack") {                        // server saved our message
    const frame = outbox.get(m.client_msg_id);
    outbox.delete(m.client_msg_id);
    shown.add(m.id);                             // so the synced copy isn't shown again
    if (frame) markDelivered(frame.to, m.client_msg_id, m.id);
    return;
  }

  if (m.type === "msg") {
    if (shown.has(m.id)) return;                 // already on screen -> ignore duplicate
    shown.add(m.id);
    lastId = Math.max(lastId, m.id);
    const mine = m.from === ME;
    const contact = mine ? m.to : m.from;
    let text;
    try { text = await decryptFrom(m); }
    catch { text = "[could not decrypt message]"; }
    addMessage(contact, { text, mine, id: m.id, pending: false });
  }
}

// =====================================================================
// SENDING
// =====================================================================
async function sendMessage() {
  const box = document.getElementById("msg");
  const text = box.value;                        // sent exactly as typed (no trimming)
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
  outbox.set(frame.client_msg_id, frame);        // kept until acked, resent after reconnect
  addMessage(current, { text, mine: true, cmid: frame.client_msg_id, pending: true });
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
}

// crypto.randomUUID() only works on https/localhost, not on phones over http://IP,
// so build the id from getRandomValues (which works everywhere).
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
}

// =====================================================================
// UI: contacts list, chat screens, rendering
// =====================================================================
const $ = id => document.getElementById(id);

function setStatus(online) {
  $("status").textContent = online ? "online" : "offline";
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
  $("title").textContent = `Chats (${ME})`;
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
