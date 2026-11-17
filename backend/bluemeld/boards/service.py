"""Board operations: the one place routes and other packages call to change a board.

The operations live in modules by use case; this module gathers their public names:

- `guards`: the closed-board checks and live-update notices every operation shares;
- `investigations`: opening, editing, closing and reopening a board, hypotheses, members;
- `cards`: the stream, its chips, and confirming observables (a card's earlier texts are in `history`);
- `checks`: what the team looked for and found nothing, or couldn't look for;
- `evidence`: promoting, uploading, editing and tombstoning evidence;
- `events`: the timeline;
- `findings`: Add findings, a paste read for its values and events and saved all at once;
- `links`, `merge`, `remediations`, `presence`;
- `peek`: what an adjacent board shares with this one.

Callers pass objects that `core.scoping` has already resolved and authorized, and commit.
"""

from __future__ import annotations

from .card_locks import keep_lock, lock_card, lock_posted_card, unlock_card
from .cards import (
    CardChanges,
    CardOptions,
    KnownNames,
    card_text,
    confirm_observable,
    delete_card,
    extract_card,
    invalidate_known_hosts,
    known_names,
    notify_overlaps,
    post_card,
    post_record,
    post_system_record,
    remove_observable,
    require_on_board,
    update_card,
)
from .checks import Check, log_check
from .events import (
    EndpointSpec,
    EventField,
    create_event,
    delete_event,
    event_frozen_by,
    parse_time,
    resolve_endpoint,
    suggestions_for,
    update_event,
    update_management_description,
)
from .evidence import (
    EvidenceChanges,
    Upload,
    guess_evidence_type,
    promote_evidence,
    tombstone_evidence,
    update_evidence,
    upload_evidence,
)
from .findings import Findings, FindingsPreview, FindingValue, SavedFindings, preview_findings, save_findings
from .guards import author_role, ensure_member, is_read_only, require_editable, require_postable, touch
from .investigations import (
    InvestigationChanges,
    InvestigationOptions,
    add_hypothesis,
    add_member,
    close_investigation,
    create_investigation,
    remove_member,
    reopen_investigation,
    require_no_board_from,
    update_investigation,
)
from .links import add_link, delete_link
from .merge import MergeResult, merge_into
from .peek import Peek, peek
from .presence import Presence, heartbeat, present
from .remediations import RemediationSpec, add_remediation, delete_remediation, update_remediation

__all__ = [
    "CardChanges",
    "CardOptions",
    "Check",
    "EndpointSpec",
    "EventField",
    "EvidenceChanges",
    "FindingValue",
    "Findings",
    "FindingsPreview",
    "InvestigationChanges",
    "InvestigationOptions",
    "KnownNames",
    "MergeResult",
    "Peek",
    "Presence",
    "RemediationSpec",
    "SavedFindings",
    "Upload",
    "add_hypothesis",
    "add_link",
    "add_member",
    "add_remediation",
    "author_role",
    "card_text",
    "close_investigation",
    "confirm_observable",
    "create_event",
    "create_investigation",
    "delete_card",
    "delete_event",
    "delete_link",
    "delete_remediation",
    "ensure_member",
    "event_frozen_by",
    "extract_card",
    "guess_evidence_type",
    "heartbeat",
    "invalidate_known_hosts",
    "is_read_only",
    "keep_lock",
    "known_names",
    "lock_card",
    "lock_posted_card",
    "log_check",
    "merge_into",
    "notify_overlaps",
    "parse_time",
    "peek",
    "post_card",
    "post_record",
    "post_system_record",
    "present",
    "preview_findings",
    "promote_evidence",
    "remove_member",
    "remove_observable",
    "reopen_investigation",
    "require_editable",
    "require_no_board_from",
    "require_on_board",
    "require_postable",
    "resolve_endpoint",
    "save_findings",
    "suggestions_for",
    "tombstone_evidence",
    "touch",
    "unlock_card",
    "update_card",
    "update_event",
    "update_evidence",
    "update_investigation",
    "update_management_description",
    "update_remediation",
    "upload_evidence",
]
