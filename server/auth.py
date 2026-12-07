"""
auth.py - Person 1
Register, log in, and look up users.

Password flow (agreed with Person 2):
    The phone NEVER sends the raw password. Person 2's crypto.js turns the
    password into an `auth_hash` on the phone. The server hashes that again
    with scrypt and a random salt before storing it, so the database never
    holds anything that could be used to log in directly.

Endpoints:
    POST /register   {username, auth_hash, public_key}  -> {ok}
    POST /login      {username, auth_hash}              -> {token, username}
    GET  /users                                          -> [usernames]
    GET  /pubkey/{username}                              -> {username, public_key}
"""

import hashlib
import hmac
import secrets

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from server import store

router = APIRouter()


class RegisterRequest(BaseModel):
    username: str
    auth_hash: str
    public_key: str


class LoginRequest(BaseModel):
    username: str
    auth_hash: str


def _hash(auth_hash, salt_hex):
    """scrypt: a slow, standard password hash. Slow on purpose, so guessing is expensive."""
    return hashlib.scrypt(
        auth_hash.encode(), salt=bytes.fromhex(salt_hex), n=2**14, r=8, p=1
    ).hex()


@router.post("/register")
def register(req: RegisterRequest):
    username = req.username.strip()
    if not username or not req.auth_hash:
        raise HTTPException(400, "Username and password are required")

    salt = secrets.token_hex(16)  # new random salt for every user
    ok = store.create_user(username, _hash(req.auth_hash, salt), salt, req.public_key)
    if not ok:
        raise HTTPException(409, "Username already taken")
    return {"ok": True}


@router.post("/login")
def login(req: LoginRequest):
    user = store.get_user(req.username.strip())
    # Same error for "no such user" and "wrong password", so attackers can't tell which.
    if user is None or not hmac.compare_digest(
        _hash(req.auth_hash, user["salt"]), user["password_hash"]
    ):
        raise HTTPException(401, "Wrong username or password")

    token = secrets.token_urlsafe(32)  # random session token
    store.create_session(token, user["username"])
    return {"token": token, "username": user["username"]}


@router.get("/users")
def users():
    return store.list_usernames()


@router.get("/pubkey/{username}")
def pubkey(username: str):
    user = store.get_user(username)
    if user is None:
        raise HTTPException(404, "No such user")
    return {"username": username, "public_key": user["public_key"]}


def user_from_token(token):
    """For Person 3's protocols: check a token and return the username (or None)."""
    return store.user_for_token(token) if token else None
  
