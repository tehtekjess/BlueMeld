"""What the extractor (`extractor.py`) reads text with: its regular expressions, the field names it
knows, and the checks that tell a value from something that only looks like one.

Fields are read as logs write them: `key=value` and `key: value`, JSON and ECS (`"user": "x"`,
`"host.name": "x"`, `"host": {"name": "x"}`), CEF (`suser=`, `shost=`, `cs1Label=ja3 cs1=…`) and
Windows event XML (`<Data Name="TargetUserName">x</Data>`, `<Computer>x</Computer>`).
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final

from ..observables import taxonomy as tx
from ..observables.constants import BuiltinType
from ..observables.taxonomy import LABEL_SEP
from ..observables.validation import is_ip
from .grids import ACCOUNT_COLUMNS, MACHINE_COLUMNS, UA_COLUMNS

# A chip's (type, subtype).
Kind = tuple[BuiltinType, str | None]

AT: Final = "@"
BACKSLASH: Final = "\\"
SLASH: Final = "/"
# A backslash inside a JSON string is written twice.
JSON_BACKSLASH: Final = BACKSLASH * 2
# How far before a hash its context (`ja3=`, `md5=`) is looked for.
HASH_CONTEXT_CHARS: Final = 40
# How far before DOMAIN\user a drive-letter path is looked for.
WIN_PATH_LOOKBACK_CHARS: Final = 160
# How far before a dotted quad a product name (`Chrome/`) or an XML namespace is looked for.
LOOKBACK_CHARS: Final = 40
MIN_DOMAIN_LABELS: Final = 2
# A known host shorter than this is too likely to be a word to find on its own.
MIN_KNOWN_HOST_CHARS: Final = 3
# key=value placeholders that name no user.
NO_USER: Final = frozenset({"-", "N/A"})
# Tokens that look like machine names but are protocols, zones, catalog ids, text encodings or ciphers.
STOP_HOSTS: Final = (
    "TLS-",
    "HTTP",
    "UTC",
    "GMT",
    "EST",
    "PST",
    "CEST",
    "N-A",
    "RFC",
    "CVE",
    "TLP",
    "UTF-",
    "ISO-",
    "AES-",
    "RSA-",
)
ATTACK_ID_PREFIXES: Final = ("T1", "TA0")
TRAILING_PUNCTUATION: Final = ".,;:"
# Characters before a name that make it a file in a path.
PATH_SEPARATORS: Final = (BACKSLASH, SLASH)
# Windows device enumerators: `USB\VID_0781&PID_5567` is a device path, not DOMAIN\user.
DEVICE_ENUMERATORS: Final = frozenset(
    {"USB", "USBSTOR", "PCI", "HID", "ACPI", "ROOT", "SWD", "STORAGE", "SCSI", "BTHENUM", "HDAUDIO", "DISPLAY", "IDE"}
)


def _alternation(exts: set[str]) -> str:
    """Extensions as a regex alternation, longest first so that `docm` is tried before `doc`, and
    alphabetical within a length so that the pattern is the same on every run."""
    return "|".join(sorted(exts, key=lambda e: (-len(e), e)))


# The taxonomy's extensions: a process's, and any other file's.
_PROCESS_EXT = _alternation(set(tx.taxonomy()["process_exts"]))
_FILE_EXT = _alternation(set(tx.taxonomy()["file_exts"]) - set(tx.taxonomy()["process_exts"]))
PUBLIC_TLDS: Final = frozenset(tx.taxonomy()["public_tlds"])
ALL_FILE_EXT: Final = frozenset(tx.taxonomy()["file_exts"])

# A dot and an at sign, as written or defanged (`[.]`, `(.)`, `[@]`, `(@)`).
_DOT = r"(?:\.|\[\.\]|\(\.\))"
_AT = r"(?:@|\[@\]|\(@\))"
RE_URL = re.compile(r"\b(?:https?|hxxps?|ftp|fxp)(?:\[://\]|(?:\[:\]|:)//)(?:\[\.\]|\(\.\)|[^\s<>\"'`()\[\]{}])+", re.I)
RE_EMAIL = re.compile(rf"\b[A-Za-z0-9._%+-]+{_AT}[A-Za-z0-9-]+(?:{_DOT}[A-Za-z0-9-]+)*{_DOT}[A-Za-z]{{2,24}}\b")
# The mail headers that name messages, a folded header's further lines included, and a mail log's
# `message-id=`: their `<…@…>` values are Message-IDs, never email addresses.
RE_MESSAGE_ID_FIELD = re.compile(
    r"^[ \t]*(?:Message-ID|In-Reply-To|References)[ \t]*:([^\n]*(?:\n[ \t]+[^\n]*)*)"
    r"|\bmessage[-_]id\s*[=:]\s*(<[^\n>]*>)",
    re.I | re.M,
)
RE_MESSAGE_ID = re.compile(r"<[^<>@\s]+@[^<>\s]+>")
_OCT = r"(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)"
RE_IPV4 = re.compile(rf"(?<![\d.]){_OCT}{_DOT}{_OCT}{_DOT}{_OCT}{_DOT}{_OCT}(?![\d]|\.\d)")
RE_IPV6 = re.compile(r"(?<![\w:.])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])")
# An address with a prefix length: a range (`10.4.0.0/16`, `2001:db8::/48`), not its network address.
_PREFIX = r"/\d{1,3}(?![\d/])"
RE_CIDR_V4 = re.compile(rf"(?<![\d.]){_OCT}{_DOT}{_OCT}{_DOT}{_OCT}{_DOT}{_OCT}{_PREFIX}")
RE_CIDR_V6 = re.compile(rf"(?<![\w:.])(?:[0-9A-Fa-f]{{0,4}}:){{2,7}}[0-9A-Fa-f]{{0,4}}{_PREFIX}")
# A MAC address: six pairs with one separator throughout (`00:1a:…`, `00-1A-…`), or Cisco's three
# dotted quartets (`001a.2b3c.4d5e`); never part of a longer run (IPv6, a fingerprint, a GUID).
RE_MAC = re.compile(
    r"(?<![\w:.-])(?:[0-9A-Fa-f]{2}([:-])[0-9A-Fa-f]{2}(?:\1[0-9A-Fa-f]{2}){4}"
    r"|[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4})(?![\w:.-])"
)
RE_CVE = re.compile(r"\bCVE-\d{4}-\d{4,7}\b", re.I)
RE_HASH = re.compile(
    r"(?<![0-9A-Fa-f])"
    r"(?:[0-9A-Fa-f]{128}|[0-9A-Fa-f]{64}|[0-9A-Fa-f]{62}|[0-9A-Fa-f]{40}|[0-9A-Fa-f]{32})"
    r"(?![0-9A-Fa-f])"
)
# A CEF custom field (`cs1=`) just before a hash, whose label (`cs1Label=ja3`) says what it is.
RE_CEF_CUSTOM = re.compile(r"\bcs(\d{1,2})=$")
RE_JA4 = re.compile(r"(?<![A-Za-z0-9_])[tqd]\d{2}[di]\d{4}[a-z0-9]{2}_[0-9a-f]{12}_[0-9a-f]{12}(?![A-Za-z0-9_])")
RE_DOMAIN = re.compile(
    rf"(?<![\w@.\\/-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{{0,61}}[A-Za-z0-9])?{_DOT})+[A-Za-z]{{2,24}}(?![\w-])"
)
RE_PROCESS = re.compile(rf"(?<![\w-])([\w.-]*[A-Za-z0-9_-]\.(?:{_PROCESS_EXT}))\b", re.I)
RE_FILENAME = re.compile(rf"(?<![\w.\\/-])([A-Za-z0-9_][\w.-]*\.(?:{_FILE_EXT}))(?![\w-])", re.I)
_HIVE = r"(?:HKLM|HKCU|HKCR|HKU|HKCC|HKEY_[A-Z_]+)"
# A character of a registry key's segment, unless a `reg.exe` switch (` /v`) or a further field
# (` Details=`) starts there.
_KEY_CHAR = r"(?:(?!\s/[A-Za-z](?:\s|$)|\s\w+=)[^\\\n\"'<>\]:])"
# A registry key standing free: segments with spaces while a backslash follows (`…\Windows Defender\…`),
# then a last one that runs to the end of the line, or else ends at a space.
RE_REGISTRY = re.compile(
    rf"(?<![\w\\]){_HIVE}(?:\\{_KEY_CHAR}+(?=\\))*\\(?:{_KEY_CHAR}+(?=[ \t]*\r?$)|[^\s\\\"'<>\]]+)", re.M
)
# Inside a registry key, which no DOMAIN\user is: a hive, then path characters up to here.
RE_IN_REGISTRY = re.compile(rf"{_HIVE}\\[^\n\"'<>\]]*$")
# A key in quotes or brackets runs to its closing one, spaces included.
_CLOSERS: Final = {'"': '"', "'": "'", "[": "]"}
# The longest email subject, and user agent, read.
SUBJECT_MAX_CHARS: Final = 300
UA_MAX_CHARS: Final = 500
RE_SUBJECT = re.compile(
    rf"(?:^|\b)(?:subject\s*=\s*\"([^\"\n]{{1,{SUBJECT_MAX_CHARS}}})\"|Subject:[ \t]*([^\n]{{1,{SUBJECT_MAX_CHARS}}}))",
    re.I | re.M,
)
# A user agent in double quotes, the value in a group.
_QUOTED_UA = rf"\"([^\"\n]{{1,{UA_MAX_CHARS}}})\""
# An Apache or NCSA access log line's bracketed time (`[01/Oct/2026:10:00:00 +0000]`), as a regex fragment.
ACCESS_LOG_TIME: Final = r"\[\d{1,2}/\w{3}/\d{4}:[^\]\n]+\]"
# A user agent: after a `User-Agent:` header; in a quoted field (`http_user_agent="…"`, Splunk's
# `useragent`, JSON's and ECS's `"user_agent": "…"`, `"user_agent.original": "…"`, `"user_agent":
# {"original": "…"}`); in an Apache or NCSA combined log line, its last quoted field; and CEF's
# `requestClientApplication=`, whose value runs, spaces and all, to the next `key=`.
RE_UA = re.compile(
    rf"User-Agent:[ \t]*([^\n]{{3,{UA_MAX_CHARS}}})"
    rf"|[\"']?\b(?:user_agent\.original|user_agent|useragent|http_user_agent)[\"']?\s*[=:]\s*{_QUOTED_UA}"
    rf"|\"user_agent\"\s*:\s*\{{[^{{}}]*?\"original\"\s*:\s*{_QUOTED_UA}"
    rf"|{ACCESS_LOG_TIME}\s+\"[^\"\n]*\"\s+\d{{3}}\s+(?:\d+|-)\s+\"[^\"\n]*\"\s+{_QUOTED_UA}"
    rf"|\brequestClientApplication=((?:(?!\s+[A-Za-z]\w*=)[^\n]){{1,{UA_MAX_CHARS}}})",
    re.I,
)
# A field value that says there is none.
EMPTY_VALUES: Final = frozenset({"", "-"})
# Windows' built-in accounts, which are no one's: `SYSTEM`, `LOCAL SERVICE`, `NETWORK SERVICE`, …
RE_BUILTIN_ACCOUNT = re.compile(
    r"(?:SYSTEM|LOCAL ?SYSTEM|LOCAL ?SERVICE|NETWORK ?SERVICE|ANONYMOUS LOGON)(?=[\"'<,;}\s]|$)", re.I
)
# DOMAIN\user (or DOMAIN\\user, its backslash escaped in JSON): not inside a host name, so not a share
# (`\\FS-PORT-03\Logistics$`), and not a device path (`USB\VID_0781&PID_5567`).
RE_DOMAIN_USER = re.compile(r"(?<![\\/:\w.-])([A-Za-z][A-Za-z0-9-]{1,14})(?:\\\\|\\)([A-Za-z0-9._$-]{2,64})(?![\\\w&])")
# Inside a Windows path that began with a drive letter (C:\Program Files\Microsoft Office\...):
# its segments are folders, not DOMAIN\user. A file name (a dot) or a key= ends the path.
RE_IN_WIN_PATH = re.compile(r"[A-Za-z]:\\[^=\n\"'.]*$")
# A product token just before a dotted quad: `Chrome/128.0.0.0` is a version, not an address.
RE_PRODUCT_BEFORE = re.compile(r"(?<![\w./])[A-Za-z][A-Za-z0-9_-]*/$")
# Inside a URL's path or query (`/track/HLC-4420`, `?c=HLC-4420`): a slash or a question mark
# earlier in the same run of text, with no space or quote since.
RE_URL_PATH_BEFORE = re.compile(r"[/?][^\s\"'<>]*$")
# The well-known Windows principals, whose "domains" name no domain (some with a space, which
# DOMAIN\user doesn't see): NT AUTHORITY\SYSTEM, NT SERVICE\…, BUILTIN\…, Window Manager\DWM-1.
_WELL_KNOWN_DOMAINS: Final = r"NT AUTHORITY|NT SERVICE|BUILTIN|Window Manager|Font Driver Host"
RE_WELL_KNOWN_DOMAIN = re.compile(rf"\b(?:{_WELL_KNOWN_DOMAINS})$", re.I)
# An XML namespace (`xmlns="http://schemas.microsoft.com/…"`) names a schema, not a place.
RE_XMLNS_BEFORE = re.compile(r"\bxmlns(?::[\w-]+)?\s*=\s*[\"']$")

# The field names that name a machine, and an account: plain, ECS (`host.name`, `user.name`, which
# also ends `source.user.name`), and CEF (`shost`, `dhost`, `suser`, `duser`).
_HOST_KEYS = (
    r"host\.name|host\.hostname|agent\.hostname|host|hostname|computer|computername|computer_name|device"
    r"|devicename|device_name|dvc|workstation|workstationname|src_host|dest_host|dst_host|machine|shost|dhost"
)
_USER_KEYS = (
    r"user\.name|user|username|user_name|account|accountname|account_name|targetusername|subjectusername"
    r"|target_user_name|src_user|dst_user|logon_user|uid|suser|duser"
)
# Host fields that only ever name a machine, so a public name there is one too (`<Computer>` in
# Windows XML, ECS's `host.name`); `host=` in a proxy log may be the HTTP Host, a web domain.
MACHINE_KEYS: Final = frozenset(
    {
        "computer",
        "computername",
        "computer_name",
        "workstation",
        "workstationname",
        "devicename",
        "device_name",
        "machine",
        "host.name",
        "host.hostname",
        "agent.hostname",
        "shost",
        "src_host",
    }
)
# Windows account fields, where a name with an @ is a user principal name, not a mailbox.
WINDOWS_USER_KEYS: Final = frozenset({"targetusername", "subjectusername"})
# Just before an address: a Windows account field, so the address is its user principal name.
RE_WINDOWS_ACCOUNT_BEFORE = re.compile(
    r"(?:<Data Name=[\"'](?:TargetUserName|SubjectUserName)[\"']>"
    r"|\b(?:TargetUserName|SubjectUserName)[\"']?\s*[=:]\s*[\"']?)$",
    re.I,
)
# How a field of Windows event XML, and an ECS object, open.
XML_TAG_OPEN: Final = "<"
OBJECT_OPEN: Final = "{"
RE_FIELD_KEY = re.compile(r"[A-Za-z_][\w.]*")


def _field(keys: str, nested: str, value: str) -> re.Pattern[str]:
    """A field named by one of `keys`, its value in group 1, as logs write it: `key=value` and `key:
    value` (quoted or not, JSON and Python dicts included), an ECS object whose `nested` key holds it
    (`"host": {"os": …, "name": "x"}`, `nested` naming the objects), and Windows event XML
    (`<Data Name="key">x</Data>`, `<Computer>x</Computer>`)."""
    return re.compile(
        rf"(?:\b(?:{keys})[\"']?\s*[=:]\s*[\"']?"
        rf"|\"(?:{nested})\"\s*:\s*\{{[^{{}}]*?\"(?:name|hostname)\"\s*:\s*\""
        rf"|<Data Name=[\"'](?:{keys})[\"']>"
        rf"|<(?:{keys})>)"
        rf"({value})",
        re.I,
    )


RE_KV_HOST = _field(_HOST_KEYS, "host|agent", r"[A-Za-z0-9][A-Za-z0-9._-]{1,62}")
RE_KV_USER = _field(_USER_KEYS, "user", r"[A-Za-z0-9._$\\@-]{2,80}")
# Hash algorithms are named like machines (SHA-256); they never are one.
RE_HASH_NAME = re.compile(r"(?:SHA3?|MD)-?\d{1,3}(?:-\d{3})?", re.I)
RE_SSH_USER = re.compile(
    r"\b(?:password|publickey|keyboard-interactive) for (?:invalid user )?([A-Za-z0-9._$-]{2,64})\b", re.I
)
RE_HOSTNAME_TOKEN = re.compile(r"(?<![\w.-])([A-Z]{2,}[A-Z0-9]*(?:-[A-Z0-9]+){1,4})(?![\w.-])")
RE_DIGIT = re.compile(r"\d")


def field_of(m: re.Match[str]) -> str:
    """The text of a field match before its value: `host=`, `"host.name": "`, `<Data Name="X">`."""
    return m.string[m.start() : m.start(1)]


def field_key(field: str) -> str:
    """The field's name, lower-cased (`host.name`); `data` for Windows XML's `<Data Name=…>`."""
    m = RE_FIELD_KEY.search(field)
    return m.group(0).lower() if m else ""


def names_a_machine(field: str) -> bool:
    """Whether a host field only ever names a machine: Windows event XML, an ECS object, or a key
    such as `computer` or `host.name`."""
    return field.startswith(XML_TAG_OPEN) or OBJECT_OPEN in field or field_key(field) in MACHINE_KEYS


def names_a_windows_account(field: str) -> bool:
    """Whether a user field is a Windows account field (Windows XML, `TargetUserName`), where a
    name with an @ is a user principal name."""
    return field.startswith(XML_TAG_OPEN) or field_key(field) in WINDOWS_USER_KEYS


# The field that gives each account field's domain, where logs split them (ECS, Windows, Splunk).
DOMAIN_FIELD_OF: Final = {
    "user.name": "user.domain",
    "user": "domain",
    "subjectusername": "subjectdomainname",
    "targetusername": "targetdomainname",
    "target_user_name": "target_domain_name",
    "account_name": "account_domain",
}
# How far around an account field its domain field is looked for (one log record).
DOMAIN_FIELD_WINDOW_CHARS: Final = 400
RE_XML_FIELD_NAME = re.compile(r"Name=[\"'](\w+)")


def account_field(field: str) -> str:
    """An account field's name, lower-cased: Windows XML's `Name`, `user` for an ECS object."""
    xml = RE_XML_FIELD_NAME.search(field) if field.startswith(XML_TAG_OPEN) else None
    return xml.group(1).lower() if xml else field_key(field)


def in_well_known_domain(text: str, start: int, field: str) -> bool:
    """Whether an account's own domain field, near it, names a well-known Windows domain (`user.name:
    SYSTEM` beside `user.domain: NT AUTHORITY`): the account is a built-in principal, no one's."""
    partner = DOMAIN_FIELD_OF.get(account_field(field))
    if partner is None:
        return False
    key = re.escape(partner)
    rx = re.compile(
        rf"(?:[\"']?\b{key}[\"']?\s*[=:]\s*[\"']?|<Data Name=[\"']{key}[\"']>)(?:{_WELL_KNOWN_DOMAINS})\b", re.I
    )
    return bool(rx.search(text, max(0, start - DOMAIN_FIELD_WINDOW_CHARS), start + DOMAIN_FIELD_WINDOW_CHARS))


def hash_context(text: str, start: int) -> str:
    """What comes before a hash at `start`, for its subtype: the text itself (`ja3=`), or, for a
    CEF custom field (`cs1=`), its label (`cs1Label=ja3`, anywhere on the line) as `ja3=`."""
    before = text[max(0, start - HASH_CONTEXT_CHARS) : start]
    custom = RE_CEF_CUSTOM.search(before)
    if not custom:
        return before
    line_start = text.rfind("\n", 0, start) + 1
    line_end = text.find("\n", start)
    line = text[line_start : line_end if line_end >= 0 else len(text)]
    label = re.search(rf"\bcs{custom.group(1)}Label=([\w.-]+)", line)
    return f"{label.group(1)}=" if label else before


def closing_delimiter(text: str, start: int) -> int | None:
    """Where a value that opens with a quote or a bracket just before `start` closes, on the same
    line; None when it opens with none, or never closes."""
    closer = _CLOSERS.get(text[start - 1]) if start > 0 else None
    if closer is None:
        return None
    end, line_end = text.find(closer, start), text.find("\n", start)
    if end <= start or 0 <= line_end < end:
        return None
    return end


def follows(rx: re.Pattern[str], text: str, start: int) -> bool:
    """Whether the text just before `start` matches `rx` (anchored at its end)."""
    return bool(rx.search(text[max(0, start - LOOKBACK_CHARS) : start]))


def user_subtype(v: str) -> str:
    """An account's subtype: DOMAIN\\user, a user principal name, or a bare user name."""
    if BACKSLASH in v:
        return "domain_account"
    if AT in v:
        return "upn"
    return "username"


def host_kind(field: str, v: str, internal: Sequence[str]) -> Kind:
    """`host=` names a machine, except a public name where the field may be the HTTP Host
    (host=cdn-update-service.net); a field that only names machines (`<Computer>`) always does."""
    tld = v.lower().rsplit(LABEL_SEP, 1)[-1] if LABEL_SEP in v else ""
    public = tld and tld in PUBLIC_TLDS and not tx.is_internal_name(v, internal)
    if public and not names_a_machine(field):
        return BuiltinType.DOMAIN, "fqdn"
    return BuiltinType.HOST, "fqdn" if LABEL_SEP in v else "hostname"


def grid_kind(column: str, value: str, internal: Sequence[str]) -> Kind | None:
    """What a pasted table's cell is by its column: a user agent, an account (not a built-in one),
    or a machine (not an address, which the address passes read); None for anything else."""
    if value in EMPTY_VALUES:
        return None
    if column in UA_COLUMNS:
        return BuiltinType.USER_AGENT, "ua"
    if column in ACCOUNT_COLUMNS and not RE_BUILTIN_ACCOUNT.fullmatch(value):
        return BuiltinType.USER, user_subtype(value)
    if column in MACHINE_COLUMNS and not is_ip(value):
        return host_kind(column, value, internal)
    return None
