"""Password hashing, the policy for new passwords, and token helpers."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from functools import cache
from pathlib import Path
from typing import Final

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

_ph = PasswordHasher()

# A new local password needs this many characters at least, and must not be a common one (SPEC 6.4).
MIN_PASSWORD_CHARS: Final = 12
# Common passwords, one per line in lower case; where the list comes from is in its header.
COMMON_PASSWORDS_PATH: Final = Path(__file__).resolve().parent / "common_passwords.txt"
COMMENT_PREFIX: Final = "#"
PASSWORD_TOO_SHORT: Final = f"A password needs at least {MIN_PASSWORD_CHARS} characters"
PASSWORD_TOO_COMMON: Final = "That password is on a list of common passwords; choose another"


@cache
def _common_passwords() -> frozenset[str]:
    """The bundled common passwords, read once."""
    lines = COMMON_PASSWORDS_PATH.read_text(encoding="utf-8").splitlines()
    return frozenset(line for line in lines if line and not line.startswith(COMMENT_PREFIX))


def password_problem(password: str) -> str | None:
    """Why a new password is refused, as a sentence to show; None when it may be used.

    It needs `MIN_PASSWORD_CHARS` characters and must not be on the bundled list of common
    passwords, whatever its case. Passwords already set are never checked again.
    """
    if len(password) < MIN_PASSWORD_CHARS:
        return PASSWORD_TOO_SHORT
    if password.lower() in _common_passwords():
        return PASSWORD_TOO_COMMON
    return None


def hash_password(password: str) -> str:
    """An Argon2 hash of `password`."""
    return _ph.hash(password)


@cache
def _unmatchable_hash() -> str:
    """An Argon2 hash of a random secret nobody knows, made once per process."""
    return _ph.hash(secrets.token_urlsafe(32))


def verify_password(password: str, hashed: str | None) -> bool:
    """Whether `password` matches `hashed`; False for no hash or a malformed one.

    With no hash (no such account, or one that signs in only with SSO) it still checks against a
    hash nothing matches, so the time taken doesn't tell whether there was an account to check.
    """
    try:
        _ph.verify(hashed or _unmatchable_hash(), password)  # True, or it raises
    except (VerificationError, InvalidHashError):  # a mismatch is a VerificationError
        return False
    return bool(hashed)


def token_hash(token: str) -> str:
    """The SHA-256 of a session token, as stored (the token itself is never stored)."""
    return hashlib.sha256(token.encode()).hexdigest()


def new_session_token() -> str:
    """A new random session token."""
    return secrets.token_urlsafe(32)


def constant_eq(a: str, b: str) -> bool:
    """String equality in constant time, for secrets."""
    return hmac.compare_digest(a.encode(), b.encode())


def hmac_sha256(secret: str, body: bytes) -> str:
    """The HMAC-SHA256 of `body` under `secret`, as hex (webhook signatures)."""
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
