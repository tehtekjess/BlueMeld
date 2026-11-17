"""Extractor: observable chips from pasted or typed text.

Deterministic and fast; runs on every card save. Handles defanged indicators (hxxp, [.], [@]).
Every chip carries the same (type, subtype) pair the tag menu's classifier would pick, so a hash
after `ja3=` is a JA3 and a 32-hex value elsewhere is an MD5 (observables/taxonomy.json). What it
reads text with, and the field forms it knows (JSON, ECS, CEF, Windows event XML), are in
`extractor_patterns`. Timestamps are found by `timestamps`, and event suggestions made by `suggestions`.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Final

from ..observables import taxonomy as tx
from ..observables.constants import BuiltinType
from ..observables.taxonomy import LABEL_SEP, refang
from ..observables.validation import is_ip
from .extractor_patterns import (
    ALL_FILE_EXT,
    AT,
    ATTACK_ID_PREFIXES,
    BACKSLASH,
    DEVICE_ENUMERATORS,
    EMPTY_VALUES,
    JSON_BACKSLASH,
    MIN_DOMAIN_LABELS,
    MIN_KNOWN_HOST_CHARS,
    NO_USER,
    PATH_SEPARATORS,
    PUBLIC_TLDS,
    RE_BUILTIN_ACCOUNT,
    RE_CIDR_V4,
    RE_CIDR_V6,
    RE_CVE,
    RE_DIGIT,
    RE_DOMAIN,
    RE_DOMAIN_USER,
    RE_EMAIL,
    RE_FILENAME,
    RE_HASH,
    RE_HASH_NAME,
    RE_HOSTNAME_TOKEN,
    RE_IN_REGISTRY,
    RE_IN_WIN_PATH,
    RE_IPV4,
    RE_IPV6,
    RE_JA4,
    RE_KV_HOST,
    RE_KV_USER,
    RE_MAC,
    RE_MESSAGE_ID,
    RE_MESSAGE_ID_FIELD,
    RE_PROCESS,
    RE_PRODUCT_BEFORE,
    RE_REGISTRY,
    RE_SSH_USER,
    RE_SUBJECT,
    RE_UA,
    RE_URL,
    RE_URL_PATH_BEFORE,
    RE_WELL_KNOWN_DOMAIN,
    RE_WINDOWS_ACCOUNT_BEFORE,
    RE_XMLNS_BEFORE,
    SLASH,
    STOP_HOSTS,
    TRAILING_PUNCTUATION,
    WIN_PATH_LOOKBACK_CHARS,
    Kind,
    closing_delimiter,
    field_of,
    follows,
    grid_kind,
    hash_context,
    host_kind,
    in_well_known_domain,
    names_a_windows_account,
    user_subtype,
)
from .grids import grid_rows

__all__ = ["Found", "extract_observables", "normalize", "overlaps", "unique_observables"]


@dataclass
class Found:
    """An observable in the text: its span, and its type, subtype and normalized value."""

    start: int
    end: int
    type: str
    subtype: str | None
    value: str


def normalize(type_: str, value: str) -> str:
    """The stored form of a value of this type (`taxonomy.normalize`)."""
    return tx.normalize(type_, value)


def overlaps(spans: list[tuple[int, int]], s: int, e: int) -> bool:
    """Whether the span `s`..`e` overlaps any of `spans`."""
    return any(s < b and e > a for a, b in spans)


@dataclass
class _Scan:
    """One text being scanned, and the chips found so far; a later pass never takes text an
    earlier one took."""

    text: str
    known: set[str]  # lowercased machine names from the workspace
    internal: tuple[str, ...] = ()  # the organization's internal DNS suffixes
    found: list[Found] = field(default_factory=list)
    taken: list[tuple[int, int]] = field(default_factory=list)

    def free(self, s: int, e: int) -> bool:
        """Whether no chip covers any of `s`..`e` yet."""
        return not overlaps(self.taken, s, e)

    def add(self, kind: Kind, value: str, span: tuple[int, int]) -> None:
        """Add a chip, unless its value normalizes to nothing."""
        nv = normalize(kind[0], value)
        if not nv:
            return
        self.found.append(Found(start=span[0], end=span[1], type=kind[0], subtype=kind[1], value=nv))
        self.taken.append(span)

    def skip(self, span: tuple[int, int]) -> None:
        """Keep later passes off text that only looks like a value (an XML namespace, a version)."""
        self.taken.append(span)


# ---- the passes, most specific first ------------------------------------------------------


def _add_matches(scan: _Scan, rx: re.Pattern[str], kind: Kind, *, strip: str = "") -> None:
    """Every free match of `rx`, without the trailing characters in `strip`."""
    for m in rx.finditer(scan.text):
        v = m.group(0).rstrip(strip)
        span = (m.start(), m.start() + len(v))
        if scan.free(*span):
            scan.add(kind, v, span)


def _first_group(m: re.Match[str]) -> int:
    """The number of the alternative that matched: the first group that took part."""
    return next(g for g in range(1, (m.re.groups or 1) + 1) if m.group(g) is not None)


def _find_subjects(scan: _Scan) -> None:
    for m in RE_SUBJECT.finditer(scan.text):
        g = _first_group(m)
        s, e = m.span(g)
        val = m.group(g).strip()
        if val and scan.free(s, e):
            scan.add((BuiltinType.EMAIL_SUBJECT, "subject"), val, (s, s + len(m.group(g).rstrip())))


def _find_user_agents(scan: _Scan) -> None:
    """User agents, in each form `RE_UA` knows; a `-` or empty field names none."""
    for m in RE_UA.finditer(scan.text):
        g = _first_group(m)
        s, e = m.span(g)
        if scan.free(s, e) and m.group(g).strip() not in EMPTY_VALUES:
            scan.add((BuiltinType.USER_AGENT, "ua"), m.group(g).strip(), (s, s + len(m.group(g).rstrip())))


def _find_grid_cells(scan: _Scan) -> None:
    """A pasted table's cells under a user-agent, account or machine column (`grids`), read as
    those fields are; other cells are left to the passes that follow."""
    for row in grid_rows(scan.text):
        for c in row.cells:
            kind = grid_kind(c.key, c.value, scan.internal) if scan.free(c.start, c.end) else None
            if kind is not None:
                scan.add(kind, c.value, (c.start, c.end))


def _find_urls(scan: _Scan) -> None:
    """URLs, except an XML namespace's (`xmlns="http://schemas…"`), which names no place."""
    for m in RE_URL.finditer(scan.text):
        v = m.group(0).rstrip(TRAILING_PUNCTUATION)
        span = (m.start(), m.start() + len(v))
        if not scan.free(*span):
            continue
        if follows(RE_XMLNS_BEFORE, scan.text, m.start()):
            scan.skip(span)
        else:
            scan.add((BuiltinType.URL, "url"), v, span)


def _find_message_ids(scan: _Scan) -> None:
    """The `<…@…>` values of Message-ID, In-Reply-To and References headers (and a mail log's
    `message-id=`): Message-IDs, which the email pass would otherwise read as addresses."""
    for field_m in RE_MESSAGE_ID_FIELD.finditer(scan.text):
        g = _first_group(field_m)
        for m in RE_MESSAGE_ID.finditer(scan.text, *field_m.span(g)):
            if scan.free(*m.span()):
                scan.add((BuiltinType.MESSAGE_ID, "message_id"), m.group(0), m.span())


def _find_emails(scan: _Scan) -> None:
    """Email addresses; one in a Windows account field (`TargetUserName`) is a user principal name."""
    for m in RE_EMAIL.finditer(scan.text):
        if not scan.free(*m.span()):
            continue
        upn = follows(RE_WINDOWS_ACCOUNT_BEFORE, scan.text, m.start())
        scan.add((BuiltinType.USER, "upn") if upn else (BuiltinType.EMAIL, "address"), m.group(0), m.span())


def _find_registry(scan: _Scan) -> None:
    """Registry keys. A key in quotes or brackets (`reg add "HKLM\\…\\Windows Defender"`, a .reg
    file's `[HKEY_…]`) runs to its closing quote or bracket, spaces included; one standing free runs
    while backslashes follow, and ends before a `reg.exe` switch."""
    for m in RE_REGISTRY.finditer(scan.text):
        end = closing_delimiter(scan.text, m.start())
        if end is None:
            end = m.start() + len(m.group(0).rstrip(TRAILING_PUNCTUATION))
        if scan.free(m.start(), end):
            scan.add((BuiltinType.REGISTRY, "key"), scan.text[m.start() : end], (m.start(), end))


def _find_cves(scan: _Scan) -> None:
    _add_matches(scan, RE_CVE, (BuiltinType.CVE, "cve"))


def _find_ja4(scan: _Scan) -> None:
    _add_matches(scan, RE_JA4, (BuiltinType.HASH, "ja4"))


def _find_hashes(scan: _Scan) -> None:
    for m in RE_HASH.finditer(scan.text):
        if scan.free(m.start(), m.end()):
            subtype = tx.detect_subtype(BuiltinType.HASH, m.group(0), hash_context(scan.text, m.start()))
            scan.add((BuiltinType.HASH, subtype), m.group(0), m.span())


def _find_cidrs(scan: _Scan) -> None:
    """An address with a prefix length is a range: one chip, its type's range subtype (an IPv4
    range is `cidr`, an IPv6 one `ipv6`), and never the network address alone."""
    for rx, subtype in ((RE_CIDR_V4, "cidr"), (RE_CIDR_V6, "ipv6")):
        for m in rx.finditer(scan.text):
            v = refang(m.group(0))
            if scan.free(m.start(), m.end()) and is_ip(v):
                scan.add((BuiltinType.IP, subtype), v, m.span())


def _find_ipv4(scan: _Scan) -> None:
    """Dotted quads, except a product's version (`Chrome/128.0.0.0`)."""
    for m in RE_IPV4.finditer(scan.text):
        v = refang(m.group(0))
        if not scan.free(m.start(), m.end()) or not is_ip(v):
            continue
        if follows(RE_PRODUCT_BEFORE, scan.text, m.start()):
            scan.skip(m.span())
        else:
            scan.add((BuiltinType.IP, "ipv4"), v, m.span())


def _find_ipv6(scan: _Scan) -> None:
    for m in RE_IPV6.finditer(scan.text):
        if scan.free(m.start(), m.end()) and is_ip(m.group(0)):
            scan.add((BuiltinType.IP, "ipv6"), m.group(0), m.span())


def _find_macs(scan: _Scan) -> None:
    _add_matches(scan, RE_MAC, (BuiltinType.MAC, "mac"))


def _is_domain_account(scan: _Scan, m: re.Match[str]) -> bool:
    """DOMAIN\\user, unless it is a folder in a drive-letter path, a segment of a registry key, or a
    Windows device path (`USB\\VID_0781`)."""
    lookback = (max(0, m.start() - WIN_PATH_LOOKBACK_CHARS), m.start())
    if RE_IN_WIN_PATH.search(scan.text, *lookback) or RE_IN_REGISTRY.search(scan.text, *lookback):
        return False
    return m.group(1).upper() not in DEVICE_ENUMERATORS


def _find_domain_users(scan: _Scan) -> None:
    """DOMAIN\\user; a well-known Windows principal (`NT AUTHORITY\\SYSTEM`, `Window Manager\\DWM-1`)
    names no account, and its text is left to no other pass."""
    for m in RE_DOMAIN_USER.finditer(scan.text):
        if not scan.free(m.start(), m.end()):
            continue
        if follows(RE_WELL_KNOWN_DOMAIN, scan.text, m.end(1)):
            scan.skip(m.span())
        elif _is_domain_account(scan, m):
            value = m.group(0).replace(JSON_BACKSLASH, BACKSLASH)
            scan.add((BuiltinType.USER, "domain_account"), value, m.span())


def _kv_user_kind(field_text: str, val: str) -> Kind:
    """`user=` holds an account; an address there is an email, except in a Windows account field,
    where it is the user principal name (`TargetUserName` r.lopez@CORP.EXAMPLE)."""
    if AT in val and LABEL_SEP in val.split(AT)[-1] and not names_a_windows_account(field_text):
        return BuiltinType.EMAIL, "address"
    return BuiltinType.USER, user_subtype(val)


def _find_kv_users(scan: _Scan) -> None:
    """`user=` and its kin; a placeholder names nobody, and neither does a built-in Windows account
    (`TargetUserName: SYSTEM`) or one whose domain its own field gives (`user.domain: NT AUTHORITY`)."""
    for m in RE_KV_USER.finditer(scan.text):
        span = m.span(1)
        val = m.group(1).replace(JSON_BACKSLASH, BACKSLASH)
        if not scan.free(*span) or val in NO_USER:
            continue
        if RE_BUILTIN_ACCOUNT.match(scan.text, span[0]) or in_well_known_domain(scan.text, m.start(), field_of(m)):
            scan.skip(span)
        else:
            scan.add(_kv_user_kind(field_of(m), val), val, span)


def _find_ssh_users(scan: _Scan) -> None:
    for m in RE_SSH_USER.finditer(scan.text):
        if scan.free(*m.span(1)):
            scan.add((BuiltinType.USER, "username"), m.group(1), m.span(1))


def _find_kv_hosts(scan: _Scan) -> None:
    for m in RE_KV_HOST.finditer(scan.text):
        v = m.group(1)
        # host=10.0.0.1 is already an ip
        if scan.free(*m.span(1)) and not is_ip(v):
            scan.add(host_kind(field_of(m), v, scan.internal), v, m.span(1))


def _is_process_name(text: str, start: int, name: str) -> bool:
    """A name with a program's extension is a process, unless it stands alone and the tag menu
    reads it as something else: `evil.com` is a domain, `C:\\Windows\\command.com` a process."""
    if start > 0 and text[start - 1] in PATH_SEPARATORS:
        return True
    best = tx.best(name)
    return best is not None and best["type"] == BuiltinType.PROCESS


def _find_processes(scan: _Scan) -> None:
    for m in RE_PROCESS.finditer(scan.text):
        if scan.free(*m.span(1)) and _is_process_name(scan.text, m.start(1), m.group(1)):
            image = m.group(1).split(BACKSLASH)[-1].split(SLASH)[-1]
            scan.add((BuiltinType.PROCESS, "image"), image, m.span(1))


def _find_filenames(scan: _Scan) -> None:
    for m in RE_FILENAME.finditer(scan.text):
        if scan.free(*m.span(1)):
            scan.add((BuiltinType.FILE, "filename"), m.group(1), m.span(1))


def _domain_kind(v: str, scan: _Scan) -> Kind | None:
    """A dotted name is a machine when the workspace knows it, or it is under an internal TLD or one
    of the organization's internal DNS suffixes; a domain when its TLD is public; and nothing when it
    is a file name."""
    parts = v.lower().split(LABEL_SEP)
    tld = parts[-1]
    if len(parts) < MIN_DOMAIN_LABELS or tld in ALL_FILE_EXT:
        return None
    if v.lower() in scan.known or tx.is_internal_name(v, scan.internal):
        return BuiltinType.HOST, "fqdn"
    if tld in PUBLIC_TLDS:
        return BuiltinType.DOMAIN, "fqdn"
    return None


def _find_domains(scan: _Scan) -> None:
    for m in RE_DOMAIN.finditer(scan.text):
        v = refang(m.group(0)).rstrip(LABEL_SEP)
        kind = _domain_kind(v, scan) if scan.free(m.start(), m.end()) else None
        if kind:
            scan.add(kind, v, m.span())


def _is_hostname(tok: str, known: set[str]) -> bool:
    """An upper-case token with a dash is a machine name (WKS-FIN-07, DC-01) when it has a digit
    or the workspace knows it, and is not a protocol, zone, ATT&CK id, text encoding (UTF-16) or
    hash algorithm (SHA-256)."""
    if tok.startswith(STOP_HOSTS) or tok.startswith(ATTACK_ID_PREFIXES) or RE_HASH_NAME.fullmatch(tok):
        return False
    return bool(RE_DIGIT.search(tok)) or tok.lower() in known


def _find_hostname_tokens(scan: _Scan) -> None:
    """Upper-case machine names, except in a URL's path or query (`/track/HLC-4420`, `?c=HLC-4420`),
    where such a token is a code."""
    for m in RE_HOSTNAME_TOKEN.finditer(scan.text):
        in_url = follows(RE_URL_PATH_BEFORE, scan.text, m.start())
        if scan.free(m.start(), m.end()) and not in_url and _is_hostname(m.group(1), scan.known):
            scan.add((BuiltinType.HOST, "hostname"), m.group(1), m.span())


def _find_known_hosts(scan: _Scan) -> None:
    """The workspace's own machine names wherever they appear, digits or not, in any case. (Matched
    in the text itself: lower-casing it first would move offsets where a letter such as İ becomes
    two characters.)"""
    for h in scan.known:
        if LABEL_SEP in h or len(h) < MIN_KNOWN_HOST_CHARS:
            continue
        for m in re.finditer(rf"(?<![\w-]){re.escape(h)}(?![\w-])", scan.text, re.IGNORECASE):
            if scan.free(m.start(), m.end()):
                scan.add((BuiltinType.HOST, "hostname"), scan.text[m.start() : m.end()], m.span())


_PASSES: Final[tuple[Callable[[_Scan], None], ...]] = (
    _find_subjects,
    _find_user_agents,
    _find_grid_cells,
    _find_urls,
    _find_message_ids,
    _find_emails,
    _find_registry,
    _find_cves,
    _find_ja4,
    _find_hashes,
    _find_cidrs,
    _find_ipv4,
    _find_ipv6,
    _find_macs,
    _find_domain_users,
    _find_kv_users,
    _find_ssh_users,
    _find_kv_hosts,
    _find_processes,
    _find_filenames,
    _find_domains,
    _find_hostname_tokens,
    _find_known_hosts,
)


def extract_observables(
    text: str, known_hosts: set[str] | None = None, *, internal_domains: Sequence[str] = ()
) -> list[Found]:
    """Typed observables with character spans, most specific first. Spans never overlap.

    Args:
        text: The text to scan.
        known_hosts: The workspace's machine names, found even without a digit.
        internal_domains: The organization's internal DNS suffixes: a name under one is a machine.

    Returns:
        The chips in text order.
    """
    if not text:
        return []
    scan = _Scan(text, {h.lower() for h in (known_hosts or set())}, tuple(internal_domains))
    for find in _PASSES:
        find(scan)
    scan.found.sort(key=lambda f: f.start)
    return scan.found


def unique_observables(found: list[Found]) -> list[tuple[str, str | None, str]]:
    """Each (type, value) once, with the subtype of its first chip."""
    seen: dict[tuple[str, str], str | None] = {}
    for f in found:
        seen.setdefault((f.type, f.value), f.subtype)
    return [(t, st, v) for (t, v), st in seen.items()]
