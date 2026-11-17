"""Chat messages for Slack and Teams subscribers: one sentence and a link per webhook event, worded
with the organization's labels, and escaped so people's words in it stay text (SPEC 4.18).

`integrations/webhooks.py` sends them; every event in `WEBHOOK_EVENTS` has a template here."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, Final

from ..actions.models import Urgency
from ..core.models import DEFAULT_LABELS
from ..core.wording import plural
from .models import WebhookKind

# An outbox payload, or an object inside one: JSON that outbox.emit() wrote and the database returns.
Payload = Mapping[str, Any]
# Display labels (DEFAULT_LABELS with the organization's overrides).
Labels = Mapping[str, str]


# ---- chat messages (Slack, Teams): one sentence and a link per event ----------------------------


def _inv_ref(inv: Payload) -> str:
    """#12 Beacon from WKS-OPS-11"""
    return (
        " ".join(x for x in (f"#{inv['number']}" if inv.get("number") is not None else "", inv.get("title") or "") if x)
        or "an investigation"
    )


def _ttp_ref(t: Payload) -> str:
    """BLUE1-T5 "Archive via Utility on FS-01" (T1560.001), with whatever the payload carries."""
    head = t.get("key") or (f"#{t['number']}" if t.get("number") is not None else "")
    title = f'"{t["title"]}"' if t.get("title") else ""
    tech = f"({t['attack_id']})" if t.get("attack_id") else ""
    return " ".join(x for x in (head, title, tech) if x) or "(no key)"


def _ver(p: Payload) -> str:
    n = (p.get("version") or {}).get("number")
    return f"v{n}" if n is not None else "a version"


def _tlp(obj: Payload) -> str:
    return f" (TLP:{obj['tlp']})" if obj.get("tlp") else ""


def _board(inv_id: str | None, ttp_id: str | None = None) -> str:
    """The investigator bundle opens a board by id and finds its workspace (/app/i/:invId)."""
    if not inv_id:
        return "/app/"
    return f"/app/i/{inv_id}" + (f"?ttp={ttp_id}" if ttp_id else "")


def _action(ar: Payload) -> str:
    return f"{ar.get('label') or ar.get('action') or 'an action'} on {ar.get('target') or 'an unnamed target'}"


def _t(p: Payload) -> Payload:
    return p.get("ttp_report") or {}


def _inv(p: Payload) -> Payload:
    return p.get("investigation") or {}


def _ar(p: Payload) -> Payload:
    return p.get("action_request") or {}


def _stage(p: Payload) -> str:
    return (p.get("stage") or {}).get("label") or "review"


def _urgent(p: Payload) -> str:
    return "URGENT: " if p.get("urgent") or _ar(p).get("urgency") == Urgency.URGENT else ""


def _returned(p: Payload, labels: Labels) -> str:
    if p.get("after_accept"):
        return f"{labels['management']} asked for an update to TTP report {_ttp_ref(_t(p))}"
    return f"TTP report {_ttp_ref(_t(p))} was returned by {_stage(p)}" + (
        f" with {plural(p['questions'], 'question')}" if p.get("questions") else ""
    )


def _cop(p: Payload, labels: Labels) -> str:
    r = p.get("release") or {}
    head = f"Common operating picture release {r.get('number', '')}".rstrip() + " published"
    if r.get("management_only"):
        return f"{head} for {labels['management']} only"
    n = r.get("workspaces")
    return head + (f" to {plural(n, labels['workspace'].lower(), labels['workspaces'].lower())}" if n else "")


def _reattributed(p: Payload) -> str:
    was = (p.get("from") or {}).get("name") or "no actor"
    now = (p.get("to") or {}).get("name") or "another actor"
    text = f"TTP report {_ttp_ref(_t(p))} was re-attributed from {was} to {now}"
    return text + (f"; {_ver(p)} replaces the earlier version" if p.get("version") else "")


def _bulletin(p: Payload, labels: Labels) -> str:
    b = p.get("bulletin") or {}
    return f"{labels['bulletin']} published: {b.get('title') or 'untitled'}{_tlp(b)}"


def _actor_brief(p: Payload) -> str:
    actor = (p.get("threat_actor") or {}).get("name") or "an actor"
    brief = p.get("brief_version") or {}
    return f"Threat actor brief published: {actor} v{brief.get('number', '?')}{_tlp(brief)}"


def _action_raised(p: Payload) -> str:
    verb = "resubmitted" if p.get("resubmitted") else "raised"
    return f"{_urgent(p)}Action request {verb}: {_action(_ar(p))} ({_inv_ref(_inv(p))})"


def _action_endorsed(p: Payload, labels: Labels) -> str:
    return (
        f"{_urgent(p)}The {labels['intel_cell']} endorsed an action request; it awaits {labels['management']}: "
        f"{_action(_ar(p))} ({_inv_ref(_inv(p))})"
    )


def _action_approved(p: Payload) -> str:
    executors = _ar(p).get("executor_group") or "the executors"
    return f"{_urgent(p)}Approved for {executors}: {_action(_ar(p))} ({_inv_ref(_inv(p))})"


def _action_executed(p: Payload) -> str:
    outcome = "Executed" if p.get("success", True) else "Execution FAILED"
    return f"{_urgent(p)}{outcome}: {_action(_ar(p))} ({_inv_ref(_inv(p))})"


def _action_stopped(p: Payload, what: str) -> str:
    """An action request that went back to the team or stopped: `what` happened, and the note why."""
    note = f": {p['note']}" if p.get("note") else ""
    return f"{_urgent(p)}{what}: {_action(_ar(p))} ({_inv_ref(_inv(p))}){note}"


def _board_status(p: Payload, labels: Labels, what: str) -> str:
    """A board that was closed or reopened, with the reason given."""
    reason = f": {p['reason']}" if p.get("reason") else ""
    return f"{labels['investigation']} {_inv_ref(_inv(p))} was {what}{reason}"


def _merged(p: Payload, labels: Labels) -> str:
    return f"{labels['investigation']} {_inv_ref(_inv(p))} was merged into {_inv_ref(p.get('into') or {})}"


# (payload, labels) -> (sentence, link path). Every event in WEBHOOK_EVENTS has one
# (tests/test_webhooks.py checks this); the payloads are the ones outbox.emit() writes (SPEC 4.18).
CHAT_TEMPLATES: dict[str, Callable[[Payload, Labels], tuple[str, str]]] = {
    "investigation.created": lambda p, L: (
        f"New {L['investigation'].lower()} {_inv_ref(_inv(p))}",
        _board(_inv(p).get("id")),
    ),
    "investigation.closed": lambda p, L: (_board_status(p, L, "closed"), _board(_inv(p).get("id"))),
    "investigation.reopened": lambda p, L: (_board_status(p, L, "reopened"), _board(_inv(p).get("id"))),
    "investigation.merged": lambda p, L: (_merged(p, L), _board((p.get("into") or {}).get("id"))),
    "ttp_report.created": lambda p, L: (
        f"TTP report {_ttp_ref(_t(p))} was drafted",
        _board(_t(p).get("investigation_id"), _t(p).get("id")),
    ),
    "ttp_report.submitted": lambda p, L: (
        f"TTP report {_ttp_ref(_t(p))} was submitted for review"
        + (f" with {plural(p['waived_gaps'], 'waived gap')}" if p.get("waived_gaps") else ""),
        f"/intel/t/{_t(p).get('id')}",
    ),
    "ttp_report.stage_changed": lambda p, L: (
        f"TTP report {_ttp_ref(_t(p))} is now with {_stage(p)}",
        f"/intel/t/{_t(p).get('id')}",
    ),
    "ttp_report.returned": lambda p, L: (_returned(p, L), _board(_t(p).get("investigation_id"), _t(p).get("id"))),
    "ttp_report.withdrawn": lambda p, L: (
        f"TTP report {_ttp_ref(_t(p))} was withdrawn" + (f": {p['reason']}" if p.get("reason") else ""),
        _board(_t(p).get("investigation_id"), _t(p).get("id")),
    ),
    "ttp_report.reattributed": lambda p, L: (_reattributed(p), f"/intel/t/{_t(p).get('id')}"),
    "version.created": lambda p, L: (
        f"{_ver(p)} of {_ttp_ref(_t(p))} is ready for {L['management']}{_tlp(p.get('version') or {})}",
        f"/management/v/{(p.get('version') or {}).get('id')}",
    ),
    "version.accepted": lambda p, L: (
        f"{L['management']} accepted {_ver(p)} of {_ttp_ref(_t(p))}",
        f"/management/v/{(p.get('version') or {}).get('id')}",
    ),
    "version.returned": lambda p, L: (
        f"{L['management']} returned {_ver(p)} of {_ttp_ref(_t(p))}",
        f"/intel/t/{_t(p).get('id')}",
    ),
    "version.recalled": lambda p, L: (
        f"The {L['intel_cell']} recalled {_ver(p)} of {_ttp_ref(_t(p))}"
        + (f": {p['reason']}" if p.get("reason") else ""),
        f"/management/v/{(p.get('version') or {}).get('id')}",
    ),
    "bulletin.published": lambda p, L: (_bulletin(p, L), f"/intel/bulletins/{(p.get('bulletin') or {}).get('id')}"),
    "actor_brief.published": lambda p, L: (
        _actor_brief(p),
        f"/management/briefs/{(p.get('brief_version') or {}).get('id')}",
    ),
    "cop.released": lambda p, L: (_cop(p, L), "/intel/cop?tab=releases"),
    "action_request.raised": lambda p, L: (_action_raised(p), "/intel/actions"),
    "action_request.endorsed": lambda p, L: (_action_endorsed(p, L), "/management/actions"),
    "action_request.approved": lambda p, L: (_action_approved(p), "/gold/tasks"),
    "action_request.executed": lambda p, L: (_action_executed(p), _board(_inv(p).get("id"))),
    "action_request.returned": lambda p, L: (
        _action_stopped(p, f"The {L['intel_cell']} returned an action request for more evidence"),
        _board(_inv(p).get("id")),
    ),
    "action_request.declined": lambda p, L: (
        _action_stopped(p, f"The {L['intel_cell']} declined an action request"),
        _board(_inv(p).get("id")),
    ),
    "action_request.denied": lambda p, L: (
        _action_stopped(p, f"{L['management']} denied an action request"),
        _board(_inv(p).get("id")),
    ),
    "assistance_request.opened": lambda p, L: (
        f"New question for the {L['gold']} on {_inv_ref(_inv(p))}",
        f"/gold/assistance/{(p.get('assistance_request') or {}).get('id')}",
    ),
}


# Chat markup in people's words (titles, reasons, labels) is escaped, so it reads as text: Slack's
# own escapes stop `<!channel>` pings and `<url|text>` links; Teams also renders markdown and some
# HTML, so its link brackets and tags are escaped too.
_SLACK_ESCAPES: Final = str.maketrans({"&": "&amp;", "<": "&lt;", ">": "&gt;"})
_TEAMS_ESCAPES: Final = str.maketrans({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\\": "\\\\", "[": "\\[", "]": "\\]"})


def slack_escape(text: str) -> str:
    """`text` with Slack's escapes (&, <, >): it can't mention, ping or disguise a link."""
    return text.translate(_SLACK_ESCAPES)


def teams_escape(text: str) -> str:
    """`text` with HTML's &, <, > and markdown's brackets escaped: it can't make a link, image or tag."""
    return text.translate(_TEAMS_ESCAPES)


def _verbatim(text: str) -> str:
    return text


CHAT_ESCAPES: Final[Mapping[str, Callable[[str], str]]] = {
    WebhookKind.SLACK: slack_escape,
    WebhookKind.TEAMS: teams_escape,
}


def chat_text(
    event_type: str,
    payload: Payload,
    base_url: str,
    labels: Labels | None = None,
    *,
    escape: Callable[[str], str] = _verbatim,
) -> str:
    """One sentence and a link for a chat subscriber, worded with the organization's labels.

    `escape` makes the sentence (which carries people's words) safe for the chat's markup; the
    link after it is BlueMeld's own and is left as it is.
    """
    base = base_url.rstrip("/")
    if payload.get("test"):
        return f"{escape(f'BlueMeld test message ({event_type}): this webhook works.')}  {base}/admin/integrations"
    template = CHAT_TEMPLATES.get(event_type)
    if template is None:
        return f"{escape(event_type)}  {base}/"
    text, path = template(payload, {**DEFAULT_LABELS, **(labels or {})})
    return f"{escape(text)}  {base}{path}"
