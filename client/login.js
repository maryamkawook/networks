// client/login.js - login and register screen (Person 1)
//
// Needs, loaded BEFORE this file:  sodium.js + crypto.js  (Person 2, for deriveKeys)
//
// What it does:
//   1. Shows a login screen over the page.
//   2. Turns the password into an auth_hash + key pair ON THE PHONE (Person 2's deriveKeys).
//      The raw password is never sent to the server.
//   3. Register: POST /register {username, auth_hash, public_key}, then logs in.
//      Log in:   POST /login    {username, auth_hash}  ->  {token, username}
//   4. On success it sets  window.session = {username, token, publicKey, privateKey}
//      and fires the event "logged-in". Person 4's ui.js listens for it and connects.
//
// The private key stays in this page's memory only: never sent, never saved.
// Reloading the page means logging in again (the key is re-derived from the password).

(function () {
  // ---------------------------------------------------------------- the screen
  const screen = document.createElement("div");
  screen.id = "login-screen";
  screen.innerHTML = `
    <form id="login-form" autocomplete="on">
      <h2>Chat</h2>
      <input id="login-user" placeholder="Username" autocomplete="username"
             autocapitalize="off" autocorrect="off" spellcheck="false">
      <input id="login-pass" type="password" placeholder="Password"
             autocomplete="current-password">
      <div class="login-buttons">
        <button type="submit" id="login-btn">Log in</button>
        <button type="button" id="register-btn">Register</button>
      </div>
      <p id="login-msg"></p>
    </form>`;

  const style = document.createElement("style");
  style.textContent = `
    #login-screen { position: fixed; inset: 0; z-index: 1000; display: flex;
                    align-items: center; justify-content: center; background: #f4f4f6;
                    font-family: system-ui, sans-serif; font-size: 16px; }
    #login-form   { display: flex; flex-direction: column; gap: 12px; width: min(90vw, 340px);
                    padding: 24px; background: #fff; border-radius: 12px;
                    box-shadow: 0 2px 12px rgba(0,0,0,.1); }
    #login-form h2 { margin: 0 0 4px; text-align: center; }
    #login-form input, #login-form button { font: inherit; min-height: 44px; padding: 0 12px; }
    .login-buttons { display: flex; gap: 8px; }
    .login-buttons button { flex: 1; }
    #login-msg { min-height: 1.4em; margin: 0; color: #9b1c1c; text-align: center; }
    #login-msg.info { color: #555; }`;

  document.head.appendChild(style);
  document.body.appendChild(screen);

  const userInput = document.getElementById("login-user");
  const passInput = document.getElementById("login-pass");
  const loginBtn = document.getElementById("login-btn");
  const registerBtn = document.getElementById("register-btn");
  const msg = document.getElementById("login-msg");

  // ---------------------------------------------------------------- helpers

  // Show a message under the buttons. textContent, never innerHTML, so text is shown as typed.
  function show(text, isInfo) {
    msg.textContent = text;
    msg.className = isInfo ? "info" : "";
  }

  // Disable the buttons while working (Argon2id takes about a second on a phone).
  function setBusy(busy, text) {
    loginBtn.disabled = registerBtn.disabled = busy;
    if (busy) show(text, true);
  }

  // POST JSON to the server and return the JSON reply, or throw with the server's error message.
  async function postJSON(path, data) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    let reply = null;
    try { reply = await res.json(); } catch (e) { /* empty or non-JSON reply */ }
    if (!res.ok) {
      const detail = reply && typeof reply.detail === "string" ? reply.detail : "Error " + res.status;
      throw new Error(detail);
    }
    return reply;
  }

  // ---------------------------------------------------------------- login / register

  async function submit(isRegister) {
    const username = userInput.value.trim();  // agreed: trim spaces, keep capitals
    const password = passInput.value;
    if (!username || !password) {
      show("Enter a username and password");
      return;
    }

    setBusy(true, isRegister ? "Creating account..." : "Logging in...");
    try {
      // Person 2: password -> {auth_hash, public_key, private_key}, all on the phone
      const keys = await deriveKeys(username, password);

      if (isRegister) {
        // Only the public key goes to the server, never the private key
        await postJSON("/register", {
          username: username,
          auth_hash: keys.auth_hash,
          public_key: keys.public_key,
        });
      }

      const reply = await postJSON("/login", { username: username, auth_hash: keys.auth_hash });

      window.session = {
        username: reply.username,
        token: reply.token,          // sent with every request so the server knows who we are
        publicKey: keys.public_key,
        privateKey: keys.private_key // memory only
      };

      passInput.value = "";
      screen.remove();
      window.dispatchEvent(new CustomEvent("logged-in", { detail: window.session }));
    } catch (err) {
      show(err.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  // Enter key or "Log in" button = log in; "Register" button = create account
  document.getElementById("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    submit(false);
  });
  registerBtn.addEventListener("click", function () { submit(true); });

  userInput.focus();
})();
