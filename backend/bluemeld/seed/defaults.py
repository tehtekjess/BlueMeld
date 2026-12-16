"""Per-organization starter content: question bank, data-source catalog template, action catalog,
canned questions."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from typing import Final

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from ..actions.models import ActionType
from ..agents.models import CannedQuestion, DataSource, QuestionBankItem
from ..core.models import Organization, SeededDefault
from ..core.unique import insert_missing
from ..reports.pipeline import ensure_default_pipeline
from ..ttp.actors import ensure_default_actor
from ..ttp.templates import SEED_COMMENT_KEY, seed_data, seed_templates
from .question_bank import QUESTION_BANK

# Display labels for an organization run as an exercise: the demo, and `create-org --exercise`.
EXERCISE_LABELS: Final = {
    "workspace": "Blue team",
    "workspaces": "Blue teams",
    "intel_cell": "Fusion cell",
    "bulletin": "Advisory",
    "bulletins": "Advisories",
    "gold": "Gold cell",
}

DATA_SOURCES: Final[list[tuple[str, str, str, str]]] = [  # (platform, data category, description, notes)
    (
        "Splunk",
        "Windows event logs",
        "Security, System, and Application logs from domain controllers, servers, and workstations",
        "Includes authentication and account activity",
    ),
    (
        "Splunk",
        "Sysmon",
        "Process, network, file, and registry telemetry from Windows hosts where Sysmon is deployed",
        "",
    ),
    ("Splunk", "Firewall and proxy logs", "Perimeter and egress traffic records", ""),
    ("Splunk", "DNS server logs", "Queries handled by internal resolvers", ""),
    (
        "Security Onion",
        "Network metadata",
        "Connection, DNS, HTTP, and TLS session records from network sensors, including TLS fingerprints",
        "Zeek-based",
    ),
    ("Security Onion", "IDS alerts", "Signature-based alerts from the network sensors", "Suricata-based"),
    ("Security Onion", "Full packet capture", "Raw traffic for a limited retention window", ""),
    (
        "CrowdStrike",
        "Endpoint process telemetry",
        "Process trees, command lines, user context, and file and registry activity on endpoints with the sensor",
        "",
    ),
    ("CrowdStrike", "Endpoint network connections", "Connections made by processes on endpoints", ""),
    (
        "CrowdStrike",
        "Detections",
        "Sensor-generated detections with severity and tactic mapping",
        "Investigators should still evidence the underlying activity",
    ),
    ("CrowdStrike", "Live response", "Interactive host access for on-box collection", "Requires Gold team assistance"),
]

# (key, label, platform, executor group, target kind, whether it cuts the target off the network)
ACTION_TYPES: Final[list[tuple[str, str, str, str, str, bool]]] = [
    ("block_ip_firewall", "Block IP or CIDR at the firewall", "pfSense", "gold", "ip", False),
    ("block_dns", "Block or sinkhole a DNS name", "Active Directory DNS", "gold", "domain", False),
    ("lockout_user", "Lock out or disable a user account", "Active Directory", "gold", "user", False),
    ("isolate_host_edr", "Network-contain a host", "CrowdStrike Falcon", "gold", "host", True),
    ("isolate_subnet_router", "Isolate a subnet or change routing / ACLs", "Core routers", "netops", "subnet", True),
]

CANNED: Final[list[str]] = [
    "Have you thought about finding the JA3 fingerprint of that TLS session?",
    "Can you dump a `netstat -anop` from the machine to tie the connection to a process?",
    "Can you pull the full process tree for that process, including the parent's command line?",
    "Is there a memory capture from the host before it was rebooted or isolated?",
    "Which account ran this, and where else has that account authenticated in the last 24 hours?",
    "Can you check whether the same indicator appears on any other host in the environment?",
]


def seed_org_defaults(db: Session, org: Organization) -> None:
    """Give an organization the starter content it was never given: the question bank, data-source
    catalog, action catalog, canned questions and TTP templates. Each piece is given once and
    recorded (`SeededDefault`), so what the organization deletes or empties stays that way, and this
    is safe to rerun; a seed template added to `seed/ttp_templates.json` later still reaches every
    organization, but an edit to one already given does not. The default pipeline and the default
    threat actor are made whenever they are missing: every organization needs them."""
    ensure_default_pipeline(db, org)
    given = seeded_items(db, org.id)
    new_items = [item for item in CATALOG_SEEDS if item not in given]
    for item in new_items:
        CATALOG_SEEDS[item](db, org.id)
    db.flush()
    ensure_default_actor(db, org.id)
    templates = {item[len(TEMPLATE_ITEM) :] for item in given if item.startswith(TEMPLATE_ITEM)}
    new_items += [TEMPLATE_ITEM + key for key in seed_templates(db, org.id, given=templates)]
    _record(db, org.id, new_items)


def record_all_given(db: Session, org_id: str) -> None:
    """Record every piece of starter content as given to the organization, so no later start gives
    any of it back: a firm kit's import (`incident/kit_import.py`) replaced it with the kit's."""
    seed_keys = [key for key in seed_data() if key != SEED_COMMENT_KEY]
    _record(db, org_id, [*CATALOG_SEEDS, *(TEMPLATE_ITEM + key for key in seed_keys)])


def seeded_items(db: Session, org_id: str) -> set[str]:
    """The starter content the organization was given (`question_bank`, `template:T1566`, ...)."""
    return set(db.scalars(select(SeededDefault.item).where(SeededDefault.org_id == org_id)).all())


def _record(db: Session, org_id: str, items: Iterable[str]) -> None:
    # Two servers starting at once may record the same piece; the second record is left out.
    for item in items:
        insert_missing(db, SeededDefault, {"org_id": org_id, "item": item}, key=("org_id", "item"))
    db.flush()


def _has_rows(db: Session, stmt: Select[tuple[str]] | Select[tuple[int]]) -> bool:
    return bool(db.scalar(stmt.limit(1)))


def _seed_question_bank(db: Session, org_id: str) -> None:
    if _has_rows(db, select(QuestionBankItem.id).where(QuestionBankItem.org_id == org_id)):
        return
    for k, q in QUESTION_BANK:
        db.add(QuestionBankItem(org_id=org_id, trigger_kind=k, question=q))


def _seed_data_sources(db: Session, org_id: str) -> None:
    if _has_rows(db, select(DataSource.id).where(DataSource.org_id == org_id)):
        return
    for plat, cat, desc, notes in DATA_SOURCES:
        db.add(DataSource(org_id=org_id, platform=plat, data_category=cat, description=desc, notes=notes))


def _seed_action_types(db: Session, org_id: str) -> None:
    if _has_rows(db, select(ActionType.id).where(ActionType.org_id == org_id)):
        return
    for key, label, platform, group, kind, contains in ACTION_TYPES:
        entry = ActionType(org_id=org_id, key=key, label=label, platform=platform, executor_group=group)
        entry.target_kind, entry.contains_target = kind, contains
        db.add(entry)


def _seed_canned_questions(db: Session, org_id: str) -> None:
    if _has_rows(db, select(CannedQuestion.id).where(CannedQuestion.org_id == org_id)):
        return
    for text in CANNED:
        db.add(CannedQuestion(org_id=org_id, text=text))


# The catalogs an organization is given once, by their item in `seeded_defaults`.
CATALOG_SEEDS: Final[dict[str, Callable[[Session, str], None]]] = {
    "question_bank": _seed_question_bank,
    "data_sources": _seed_data_sources,
    "action_types": _seed_action_types,
    "canned_questions": _seed_canned_questions,
}
# A seed TTP template's item in `seeded_defaults`: this and its key in the seed file.
TEMPLATE_ITEM: Final = "template:"
