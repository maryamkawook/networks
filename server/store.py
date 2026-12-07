
"""
store.py - Person 1
Everything the server saves lives here, in one SQLite file (chat.db).

Tables:
    users     - one row per registered user (password is stored hashed, never plain)
    sessions  - login tokens, so a phone stays logged in after the server restarts
    messages  - every accepted message, each with a unique increasing id

Why ids matter:
    The server numbers every message (1, 2, 3, ...). A phone remembers the last
    id it has seen. When it reconnects it asks "send me everything after id X",
    so nothing is lost while it was offline.

Why client_msg_id is UNIQUE:
    The phone gives every message its own random id before sending. If the phone
    resends the same message (because it never got the ack), the database refuses
    the second copy, so there are never duplicates.
"""

import json
import sqlite3
import time

DB_PATH = "chat.db"


def _connect():
    """Open a new connection. One per call keeps it safe when several phones talk at once."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row  # rows behave like dicts: row["sender"]
    return conn


def init_db():
    """Create the tables if they don't exist yet. Called once when the server starts."""
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                username      TEXT PRIMARY KEY,
                password_hash TEXT NOT NULL,   -- scrypt(auth_hash), never the raw password
                salt          TEXT NOT NULL,   -- random, different for every user
                public_key    TEXT NOT NULL    -- for Person 2's encryption
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token    TEXT PRIMARY KEY,
                username TEXT NOT NULL REFERENCES users(username)
            );

            CREATE TABLE IF NOT EXISTS messages (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,  -- server's message number
                client_msg_id TEXT NOT NULL UNIQUE,               -- phone's id, blocks duplicates
                sender        TEXT NOT NULL,
                recipient     TEXT NOT NULL,
                body          TEXT NOT NULL,   -- encrypted body, stored as JSON text
                sent_at       INTEGER,         -- phone's clock (ms)
                server_ts     INTEGER NOT NULL -- server's clock (ms) when saved
            );

            CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient, id);
            CREATE INDEX IF NOT EXISTS idx_messages_sender    ON messages(sender, id);
            """
        )


# ---------------------------------------------------------------- messages

def _row_to_msg(row):
    """Turn a database row into a 'msg' in the shared message format."""
    return {
        "type": "msg",
        "id": row["id"],
        "client_msg_id": row["client_msg_id"],
        "from": row["sender"],
        "to": row["recipient"],
        "body": json.loads(row["body"]),
        "sent_at": row["sent_at"],
        "server_ts": row["server_ts"],
    }


def save_message(msg):
    """
    Save a message and return its id (the server's message number).

    `msg` is built by Person 3's router.py and has:
        client_msg_id, from, to, body, sent_at, server_ts

    The message is written to disk BEFORE the server acks it, so a server
    restart never loses an accepted message.

    If the same client_msg_id was already saved (the phone resent it),
    nothing new is stored and the existing id is returned instead.
    """
    with _connect() as conn:
        conn.execute(
            """INSERT OR IGNORE INTO messages
               (client_msg_id, sender, recipient, body, sent_at, server_ts)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (
                msg["client_msg_id"],
                msg["from"],
                msg["to"],
                json.dumps(msg["body"]),
                msg.get("sent_at"),
                msg.get("server_ts") or int(time.time() * 1000),
            ),
        )
        row = conn.execute(
            "SELECT id FROM messages WHERE client_msg_id = ?", (msg["client_msg_id"],)
        ).fetchone()
    return row["id"]


def messages_since(username, last_id):
    """
    All messages sent to OR by `username` with id > last_id, oldest first.

    Used for:
      - offline sync: phone reconnects and sends {"type":"sync","since":last_id}
      - full history after login on any device: since = 0
    """
    with _connect() as conn:
        rows = conn.execute(
            """SELECT * FROM messages
               WHERE id > ? AND (recipient = ? OR sender = ?)
               ORDER BY id""",
            (last_id, username, username),
        ).fetchall()
    return [_row_to_msg(r) for r in rows]


# ---------------------------------------------------------------- users

def create_user(username, password_hash, salt, public_key):
    """Add a user. Returns False if the username is already taken."""
    try:
        with _connect() as conn:
            conn.execute(
                "INSERT INTO users (username, password_hash, salt, public_key) VALUES (?, ?, ?, ?)",
                (username, password_hash, salt, public_key),
            )
        return True
    except sqlite3.IntegrityError:
        return False


def get_user(username):
    """Return the user's row as a dict, or None if they don't exist."""
    with _connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    return dict(row) if row else None


def list_usernames():
    """All registered usernames, for the contacts list."""
    with _connect() as conn:
        rows = conn.execute("SELECT username FROM users ORDER BY username").fetchall()
    return [r["username"] for r in rows]


# ---------------------------------------------------------------- sessions

def create_session(token, username):
    with _connect() as conn:
        conn.execute("INSERT INTO sessions (token, username) VALUES (?, ?)", (token, username))


def user_for_token(token):
    """Which user a login token belongs to, or None if the token is invalid."""
    with _connect() as conn:
        row = conn.execute("SELECT username FROM sessions WHERE token = ?", (token,)).fetchone()
    return row["username"] if row else None
