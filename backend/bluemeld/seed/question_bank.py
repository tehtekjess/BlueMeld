"""The question bank a new organization starts with (SPEC 5): (kind, question) pairs the offline coach asks from.

A question may name placeholders (`agents/placeholders.py`) that the coach fills from the board; one it can't
fill is passed over for the next question of its kind, so each kind ends with a question that needs none. Kinds:
an observable type, a behaviour ("behavior: persistence-like"), a hunt step ("step: collect"), something missing
on the board ("gap: event without evidence"), and hypothesis-change, scope, remediation, ttp-discovery,
ttp-verify and report."""

from __future__ import annotations

from typing import Final

# What the coach asks when something is missing on the board, and about the hunt's next step. An organization
# made before these kinds existed is given them by migration 0021 (which keeps its own copy of the wording).
GAP_AND_STEP_QUESTIONS: Final[list[tuple[str, str]]] = [
    ("gap: event without evidence", "Which record shows {event} at {time}? It has no evidence yet."),
    ("gap: event without evidence", "Which record shows {event}? It has no evidence yet."),
    ("gap: event without time", "When did {event} happen, and which record sets that time?"),
    ("gap: event without host or account", "Which host or account was involved in {event}?"),
    (
        "gap: host without a role",
        "What is {host} for? Its role on the Environment page tells you what normal looks like for it.",
    ),
    (
        "gap: check not run",
        "You couldn't check {data_source}. Which other source in the data-source catalog could answer the same "
        "question?",
    ),
    (
        "gap: no hypothesis",
        "What do you think is happening, in one sentence? Record it as your hypothesis, with what would prove you "
        "wrong.",
    ),
    ("gap: report items open", "{report} still has {count} open template items. Which can your evidence close?"),
    (
        "gap: no management summary",
        "How would you tell a manager what happened, in three plain sentences? The management summary is still empty.",
    ),
    (
        "step: collect",
        "What raw record backs what you have so far? Paste or attach it, so the board has evidence to build on.",
    ),
    ("step: collect", "Where would the first sign of this show up, and which data source holds it?"),
    (
        "step: tag",
        "Which hosts, accounts and addresses in your evidence matter here? Tag them so the board can link them.",
    ),
    ("step: timeline", "What happened first, and what happened next? Put the first events on the timeline with times."),
    ("step: report", "Which behaviour does your evidence support best so far? Draft a TTP report for it."),
    ("step: submit", "What is still open on {report}, and which of it can your evidence close?"),
    ("scope", "Has any other host talked to {ip}? Which data source would show all of them?"),
    (
        "scope",
        "Which other hosts or accounts show the same activity, and over what period? Which source covers them all?",
    ),
]

QUESTION_BANK: Final[list[tuple[str, str]]] = [  # (trigger kind, question)
    ("ip (external)", "Which process on {host} first connected to {ip}, and is that expected for the host's role?"),
    ("ip (external)", "When did the host first talk to {ip}, and how often since? Is there a regular interval?"),
    ("ip (external)", "Are other hosts talking to {ip}? Which data source would show all of them?"),
    ("ip (external)", "Could this IP be associated with a domain? How would you check?"),
    ("ip (external)", "Which process on the host initiated the connection, and is that expected for the host's role?"),
    ("ip (internal)", "What is {ip}'s role, and should the source host be talking to it at all?"),
    ("ip (internal)", "What is this host's role, and should the source host be talking to it at all?"),
    ("domain", "How old is {domain}, and what has it resolved to?"),
    ("domain", "Was {domain} typed by a user, fetched by a process, or resolved by something else?"),
    ("hash", "What is the parent process of the file with hash {hash}, and under which account did it run?"),
    ("hash", "Is the file signed? Where on disk is it, and when was it written?"),
    ("hash", "Does {hash} appear on any other host?"),
    ("process", "What is the full parent chain of {process}, and does its command line tell you anything?"),
    ("process", "Did {process} make network connections or write files?"),
    ("process", "What is the full parent chain, and does the command line tell you anything?"),
    ("user", "What logon type and source host did {account} use, and is that normal for this account?"),
    ("user", "Did {account}'s privileges change, or did it authenticate anywhere unusual around the same time?"),
    ("user", "What logon type and source host were used, and is that normal for this account?"),
    ("host", "What else happened on {host} in the 30 minutes either side of {time}?"),
    ("host", "What does your Environment page say {host} is for, and does that fit what you are seeing?"),
    ("host", "Do any of your team's other investigations touch {host}?"),
    ("host", "What else happened on this host in the 30 minutes either side of your first event?"),
    ("url", "What did the host fetch from {url}, and what happened on the host right after?"),
    ("email", "Who else received a message from {email}, and did anyone open the attachment or click?"),
    ("email", "Who else received the same message, and did anyone open the attachment or click?"),
    ("hypothesis-change", "What evidence changed your mind, and does the new read still explain the earlier evidence?"),
    (
        "remediation",
        "What exactly would this action stop, and what else depends on the thing you would block or disable?",
    ),
    ("behavior: persistence-like", "Would it survive a reboot of {host}? What triggers it, and who created it?"),
    ("behavior: persistence-like", "Would this survive a reboot? What triggers it, and who created it?"),
    (
        "behavior: lateral-like",
        "Which account moved to or from {host}, and over what protocol? Was an admin share or remote service involved?",
    ),
    (
        "behavior: lateral-like",
        "What was the source, destination, protocol, and account? Was an admin share or remote service involved?",
    ),
    ("behavior: execution-like", "What launched it on {host}, and what did it launch next?"),
    ("behavior: execution-like", "What launched it, and what did it launch next?"),
    (
        "behavior: exfil-like",
        "How much data left {host}, where to, and over what protocol? Is that volume normal for this host?",
    ),
    (
        "behavior: exfil-like",
        "How much data moved, where to, and over what protocol? Is that volume normal for this host?",
    ),
    ("ttp-discovery", "What does this behavior let the adversary do next?"),
    (
        "ttp-discovery",
        "Which phase of an intrusion does that serve: getting in, running code, staying, moving, taking?",
    ),
    (
        "ttp-discovery",
        "Open that phase in the ATT&CK reference. Which entry's description matches the mechanics you observed?",
    ),
    ("ttp-verify", "What does the technique in {report} require, and which of your evidence shows each part?"),
    ("ttp-verify", "What does the technique you picked require, and which of your evidence shows each part?"),
    ("ttp-verify", "Is there a sub-technique that fits more precisely?"),
    ("report", "Which timeline entries have no evidence behind them yet?"),
    ("report", "Is every host and account in your narrative also in your affected-assets list?"),
    *GAP_AND_STEP_QUESTIONS,
]
