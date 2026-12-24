"""The kind of timeline event a line of a log or a detection reads as: from the ATT&CK tactic it states,
else from the words it uses (`suggestions`). A guess: the person who adds the event can change it."""

from __future__ import annotations

import re
from typing import Final

from .models import EventKind

# The kind of event each ATT&CK tactic stands for: how a report's replay step is drawn, and what a record
# that states its tactic is read as.
TACTIC_KIND: Final = {
    "reconnaissance": EventKind.CONNECTION,
    "resource-development": EventKind.OTHER,
    "initial-access": EventKind.DELIVERY,
    "execution": EventKind.EXECUTION,
    "persistence": EventKind.PERSISTENCE,
    "privilege-escalation": EventKind.EXECUTION,
    "defense-evasion": EventKind.EXECUTION,
    "credential-access": EventKind.CREDENTIAL,
    "discovery": EventKind.DISCOVERY,
    "lateral-movement": EventKind.MOVEMENT,
    "collection": EventKind.EXECUTION,
    "command-and-control": EventKind.CONNECTION,
    "exfiltration": EventKind.EXFIL,
    "impact": EventKind.EXECUTION,
}
# A tactic as a detection states it: `Tactic: Credential Access`, `Tactic / Technique: Impact / …`, ECS's
# `threat.tactic.name`.
RE_STATED_TACTIC = re.compile(
    r"(?<![a-z])tactic(?:\.name|s)?(?: / tech\w*)?[\"']?\s*[=:]\s*[\"'\[]{0,3}("
    + "|".join(t.replace("-", "[ _-]") for t in TACTIC_KIND)
    + r")\b",
    re.I,
)
# How far from LSASS's name the words that say its memory was read may be, in characters.
LSASS_WORD_GAP: Final = 40

_KIND_RULES: Final[list[tuple[EventKind, re.Pattern[str]]]] = [
    # A system cut off the network. A connection a firewall blocked is a connection, and a container none.
    (EventKind.CONTAINMENT, re.compile(r"\b(isolat\w*|containment|contained|quarantin\w*)\b", re.I)),
    (
        EventKind.EXFIL,
        re.compile(r"\b(exfil|rclone|mega\.nz|upload(ed)? to|bytes_out=\d{7,}|staged .* archive)", re.I),
    ),
    (
        EventKind.MOVEMENT,
        re.compile(
            r"\b(psexec|wmic? .*/node|winrm|rdp|remote desktop|lateral|smbexec|remote service|4648)\b"
            r"|\b(admin|c|ipc)\$",
            re.I,
        ),
    ),
    (
        EventKind.PERSISTENCE,
        re.compile(
            r"\b(schtasks|scheduled task|service install|7045|4698|run ?key|currentversion\\run|startup folder"
            r"|crontab|systemd unit|wmi subscription)",
            re.I,
        ),
    ),
    # Credentials taken, not used: LSASS's memory read or dumped, never a sign-in that LSASS handled.
    (
        EventKind.CREDENTIAL,
        re.compile(
            r"\bcredential[ _-]?(access|dump|theft|harvest)"
            r"|\b(mimikatz|kerberoast|as-?rep[ -]?roast|dcsync|ntds\.dit)"
            rf"|(memory|dump|handle)\b.{{0,{LSASS_WORD_GAP}}}\blsass\b"
            rf"|\blsass\b.{{0,{LSASS_WORD_GAP}}}\b(memory|\w*dump)"
            r"|\btarget_?image[\"'>=:\s]{1,4}\S*\blsass\b",
            re.I,
        ),
    ),
    (
        EventKind.AUTH,
        re.compile(
            r"\b(logon|log-on|login|logged on|authenticat|4624|4625|4768|4769|4771|kerberos|ntlm"
            r"|accepted password|failed password|sign-?in)",
            re.I,
        ),
    ),
    (
        EventKind.DISCOVERY,
        re.compile(
            r"\b(whoami|net (user|group|view)|nltest|ipconfig|systeminfo|adfind|bloodhound|sharphound|nmap|scan"
            r"|enumerat|discovery)\b",
            re.I,
        ),
    ),
    (
        EventKind.DELIVERY,
        re.compile(r"\b(accepted message|delivered|attachment=|mail from|rcpt to|smtp|message-id)", re.I),
    ),
    (
        EventKind.EXECUTION,
        re.compile(
            r"\b(process ?create|spawn|executed|4688|sysmon.*(event ?id|eid)[ =:]*1\b|command ?line|cmdline"
            r"|powershell|cmd\.exe|rundll32|regsvr32|mshta|wscript|cscript|image=|parent)",
            re.I,
        ),
    ),
    (
        EventKind.CONNECTION,
        re.compile(
            r"(\b(connect\w*|conn|dst_?port|dest_port|dport|dpt|proxy|firewall|outbound|inbound|https?|tls|ssl|dns"
            r"|query|beacon\w*|sni|ja3|flow|bytes_(?:in|out))\b|get /|post /|->)",
            re.I,
        ),
    ),
]
CONNECTION_RULE: Final = _KIND_RULES[-1][1]


def _stated_kind(line: str) -> EventKind | None:
    """The kind of the tactic the line states, if it states one."""
    stated = RE_STATED_TACTIC.search(line)
    return TACTIC_KIND[re.sub(r"[ _]", "-", stated.group(1).lower())] if stated else None


def guess_kind(line: str) -> str:
    """The event kind a line reads as: that of the tactic it states, else the first kind whose words it
    uses, else `other`."""
    return _stated_kind(line) or next((kind for kind, rx in _KIND_RULES if rx.search(line)), EventKind.OTHER)
