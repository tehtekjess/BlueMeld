"""The built-in observable types that rules single out by name.

Observable types are an open set: the built-in ones come from `taxonomy.json`, and organizations
add their own (`custom.py`), so `Observable.type` is a plain string and most code treats a type as
data. `BuiltinType` names the built-in keys that some rule depends on (the extractor, containment
targets, the coach), so each rule reads as words and a renamed taxonomy key has one place to change.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Final


class BuiltinType(StrEnum):
    """Built-in observable type keys (`taxonomy.json`) that code refers to by name."""

    IP = "ip"
    MAC = "mac"
    HOST = "host"
    DOMAIN = "domain"
    URL = "url"
    EMAIL = "email"
    EMAIL_SUBJECT = "email_subject"
    USER_AGENT = "user_agent"
    REGISTRY = "registry"
    USER = "user"
    HASH = "hash"
    FILE = "file"
    PROCESS = "process"
    COMMAND = "command"
    MESSAGE_ID = "message_id"
    CVE = "cve"


# Types that name an account or a program: a containment action on one records it as the
# event's principal rather than its target.
PRINCIPAL_TYPES: Final = frozenset({BuiltinType.USER, BuiltinType.PROCESS})
