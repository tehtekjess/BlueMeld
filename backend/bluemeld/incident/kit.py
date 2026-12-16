"""The firm kit: an organization's setup as one readable JSON file, with no incident data in it, so a
firm can keep its setup in version control and load it into the next incident's deployment.

A kit carries the settings an admin tunes, the pipeline, the Intel cell's libraries (the action
catalog, question bank, data sources, canned questions and TTP templates), the custom observable
types they name, curated threat actors with their live briefs, and the requirements still on the
list, without answers. It leaves
out what belongs to one incident or one deployment: internal DNS domains, legal hold, the
local-accounts setting, teams and people, webhooks and API clients, the COP and the teams'
environments. This module reads and writes the file; `kit_import.py` applies one.
"""

from __future__ import annotations

import json
from typing import Annotated, Any, Final, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StringConstraints,
    ValidationError,
    field_validator,
)
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import __version__
from ..actions.models import ActionType
from ..admin.settings import (
    MAX_RETENTION_DAYS,
    MIN_RETENTION_DAYS,
    SETTING_CHOICES,
    SETTING_COUNTS,
    SETTING_FLAGS,
    SETTING_SECONDS,
)
from ..agents.models import CannedQuestion, DataSource, QuestionBankItem
from ..agents.routing import MODELS_SETTING
from ..core.models import TLP, Organization, Role
from ..core.request_errors import InputError, validation_sentence
from ..db import utcnow
from ..observables.custom import MAX_KEY_CHARS, MAX_LABEL_CHARS, PREFIX
from ..observables.models import CustomObservableType
from ..reports.models import PipelineStage, StageKind
from ..requirements.models import LIVE_STATUSES, Requirement
from ..requirements.service import MAX_REQUIREMENT_CHARS, MAX_WHY_CHARS
from ..serialize import iso
from ..ttp.actors import ALIAS_MAX_CHARS, DESCRIPTION_MAX_CHARS, MAX_ALIASES, NAME_MAX_CHARS
from ..ttp.briefs import BRIEF_MAX_CHARS
from ..ttp.models import ActorBrief, ActorKind, Curation, ThreatActor, TTPTemplate

# The kit format this server writes, and the newest it reads. 2 (0.5.0) adds the actions' `contains_target`;
# a kit of version 1 is read as it was (`admin.catalog_rules` reads a missing one from the action's name).
KIT_VERSION: Final = 2
KIT_EXPORTED: Final = "organization.kit_exported"
# A kit file's name: this, the organization's slug, and the day it was exported.
KIT_FILE_PREFIX: Final = "bluemeld-kit-"
# The organization settings (free-form JSON) a kit carries; internal DNS domains stay with the incident.
KIT_SETTINGS: Final = (*SETTING_CHOICES, *SETTING_SECONDS, *SETTING_COUNTS, *SETTING_FLAGS, MODELS_SETTING)
# A custom observable type's key: the prefix, then lower-case letters, digits and underscores.
CUSTOM_KEY_PATTERN: Final = f"^{PREFIX}[a-z0-9_]+$"
# How many characters the columns a kit fills hold (`test_firm_kit` holds these to the models).
STAGE_KEY_CHARS: Final = 40
STAGE_LABEL_CHARS: Final = 120
ACTION_KEY_CHARS: Final = 60
ACTION_LABEL_CHARS: Final = 200
PLATFORM_CHARS: Final = 120
EXECUTOR_GROUP_CHARS: Final = 60
TARGET_KIND_CHARS: Final = 20
TRIGGER_KIND_CHARS: Final = 60
DATA_CATEGORY_CHARS: Final = 200
ATTACK_ID_CHARS: Final = 20
# How many problems a refusal names before it counts the rest.
PROBLEMS_SHOWN: Final = 1


# A key or a name, read without the spaces around it, as the Admin and Intel edits read them. Free
# text (a brief, a description, notes) is kept as written.
Name = Annotated[str, StringConstraints(strip_whitespace=True)]


class _KitPart(BaseModel):
    """A part of a kit: a key it doesn't know is refused, so a typo or a setting a kit may not carry
    (legal hold, say) is never dropped in silence."""

    model_config = ConfigDict(extra="forbid")


class KitSettings(_KitPart):
    """The settings a kit carries (SPEC 3). On import a missing one is left as it is; a null
    `retention_days` keeps everything."""

    labels: dict[str, str] | None = None
    coach_mode: str | None = None
    coach_mode_locked: StrictBool | None = None
    model_policy: str | None = None
    pii_redaction: StrictBool | None = None
    retention_days: int | None = Field(None, ge=MIN_RETENTION_DAYS, le=MAX_RETENTION_DAYS)
    allow_restricted_html_export: StrictBool | None = None
    next_steps_strip: StrictBool | None = None
    intel_lead_approves_urgent: StrictBool | None = None
    allow_self_approval: StrictBool | None = None
    settings: dict[str, Any] | None = None

    @field_validator("settings")
    @classmethod
    def _only_kit_settings(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        unknown = sorted(set(value or {}) - set(KIT_SETTINGS))
        if unknown:
            raise ValueError(f"a kit's settings hold only {', '.join(KIT_SETTINGS)}, not {', '.join(unknown)}")
        return value


class KitStage(_KitPart):
    """A pipeline stage. An external stage is listed so the import can say it was left out: its
    service account and secret belong to one deployment."""

    key: Name = Field(min_length=1, max_length=STAGE_KEY_CHARS)
    label: Name = Field("", max_length=STAGE_LABEL_CHARS)  # empty: the organization's display label
    kind: StageKind
    owner_role: Role | None = None


class KitAction(_KitPart):
    """An enabled action of the catalog."""

    key: Name = Field(min_length=1, max_length=ACTION_KEY_CHARS)
    label: Name = Field(min_length=1, max_length=ACTION_LABEL_CHARS)
    platform: Name = Field("", max_length=PLATFORM_CHARS)
    executor_group: Name = Field("", max_length=EXECUTOR_GROUP_CHARS)
    target_kind: Name = Field("", max_length=TARGET_KIND_CHARS)
    needs_customer_approval: StrictBool = False
    contains_target: StrictBool | None = None


class KitQuestion(_KitPart):
    """A question of the coach's question bank."""

    trigger_kind: Name = Field(min_length=1, max_length=TRIGGER_KIND_CHARS)
    question: Name = Field(min_length=1)
    tags: list[str] = []
    enabled: StrictBool = True


class KitDataSource(_KitPart):
    """A platform of the data-source catalog the coach points to."""

    platform: Name = Field(min_length=1, max_length=PLATFORM_CHARS)
    data_category: Name = Field(min_length=1, max_length=DATA_CATEGORY_CHARS)
    description: str = ""
    notes: str = ""
    enabled: StrictBool = True


class KitCannedQuestion(_KitPart):
    """One of the Intel cell's canned questions."""

    text: Name = Field(min_length=1)
    tags: list[str] = []


class KitObservableType(_KitPart):
    """A custom observable type, by the key templates and actions name it by."""

    key: Name = Field(max_length=MAX_KEY_CHARS, pattern=CUSTOM_KEY_PATTERN)
    label: Name = Field(min_length=1, max_length=MAX_LABEL_CHARS)


class KitTemplate(_KitPart):
    """A TTP template level as stored: `attack_id` null is the base template. The import checks the
    fields as the Intel cell's editor does."""

    attack_id: Name | None = Field(None, max_length=ATTACK_ID_CHARS)
    fields: list[dict[str, Any]]


class KitBrief(_KitPart):
    """An actor's live brief: its text and marking. Published versions never travel."""

    text: str = Field("", max_length=BRIEF_MAX_CHARS)
    tlp: TLP = TLP.AMBER


class KitActor(_KitPart):
    """A curated threat actor."""

    name: Name = Field(min_length=1, max_length=NAME_MAX_CHARS)
    kind: Literal[ActorKind.NAMED, ActorKind.CLUSTER] = ActorKind.CLUSTER
    aliases: list[Name] = Field([], max_length=MAX_ALIASES)
    description: str = Field("", max_length=DESCRIPTION_MAX_CHARS)
    attack_group_id: Name | None = Field(None, max_length=ATTACK_ID_CHARS)
    brief: KitBrief | None = None

    @field_validator("aliases")
    @classmethod
    def _short_aliases(cls, value: list[str]) -> list[str]:
        if any(len(a) > ALIAS_MAX_CHARS for a in value):
            raise ValueError(f"an alias can have at most {ALIAS_MAX_CHARS} characters")
        return value


class KitRequirement(_KitPart):
    """A requirement's question and why it matters, never its answer."""

    text: Name = Field(min_length=1, max_length=MAX_REQUIREMENT_CHARS)
    why: Name = Field("", max_length=MAX_WHY_CHARS)


class KitSource(BaseModel):
    """Where and when the kit was made; for the reader, not the import."""

    organization: str = ""
    bluemeld_version: str = ""
    exported_at: str = ""


class Kit(_KitPart):
    """A firm kit. A part that is missing (or null) is left as it is on import (`kit_import.py` says
    how each part lands)."""

    kit_version: int
    source: KitSource | None = None
    attack_version: str | None = None
    settings: KitSettings | None = None
    pipeline: list[KitStage] | None = None
    action_catalog: list[KitAction] | None = None
    question_bank: list[KitQuestion] | None = None
    data_sources: list[KitDataSource] | None = None
    canned_questions: list[KitCannedQuestion] | None = None
    observable_types: list[KitObservableType] | None = None
    ttp_templates: list[KitTemplate] | None = None
    threat_actors: list[KitActor] | None = None
    requirements: list[KitRequirement] | None = None


# ---- reading a kit --------------------------------------------------------------------------


def read_kit(raw: bytes | str) -> Kit:
    """A kit file, checked.

    Raises:
        InputError: the file is not a kit, was made by a newer BlueMeld, or has a value that is
            refused (the first problem is named).
        ValueError: the file is not JSON or not UTF-8 (`value_error_detail` words it).
    """
    try:
        data = json.loads(raw)
    except RecursionError as exc:  # the parser's own limit, which no kit comes near
        raise InputError("The file is not a BlueMeld kit: its JSON is nested too deeply") from exc
    version = data.get("kit_version") if isinstance(data, dict) else None
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise InputError("The file is not a BlueMeld kit: it has no kit_version")
    if version > KIT_VERSION:
        raise InputError(
            f"The kit was made by a newer BlueMeld (kit version {version}); "
            f"this server reads kit version {KIT_VERSION}, so upgrade it first"
        )
    try:
        return Kit.model_validate(data)
    except ValidationError as exc:
        raise InputError(_problems(exc)) from exc


def _problems(exc: ValidationError) -> str:
    """The kit's first problems as sentences, and how many more there are."""
    errors = exc.errors()
    named = [validation_sentence({**e, "loc": ("body", *e["loc"])}) for e in errors[:PROBLEMS_SHOWN]]
    rest = len(errors) - len(named)
    more = f" (and {rest} more {'problem' if rest == 1 else 'problems'})" if rest else ""
    return "The kit can't be imported: " + "; ".join(named) + more


# ---- writing a kit --------------------------------------------------------------------------


def build_kit(db: Session, org: Organization) -> dict[str, Any]:
    """The organization's kit, as JSON. Every list is in a fixed order, so two exports of the same
    setup are the same file apart from `source`."""
    return {
        "kit_version": KIT_VERSION,
        "source": {"organization": org.name, "bluemeld_version": __version__, "exported_at": iso(utcnow())},
        "attack_version": org.attack_version,
        "settings": _settings(org),
        "pipeline": _pipeline(db, org.id),
        "action_catalog": _actions(db, org.id),
        "question_bank": _question_bank(db, org.id),
        "data_sources": _data_sources(db, org.id),
        "canned_questions": _canned_questions(db, org.id),
        "observable_types": _observable_types(db, org.id),
        "ttp_templates": _templates(db, org.id),
        "threat_actors": _actors(db, org.id),
        "requirements": _requirements(db, org.id),
    }


def kit_filename(org: Organization) -> str:
    """The name a kit file is saved under: `bluemeld-kit-<slug>-<day>.json`."""
    return f"{KIT_FILE_PREFIX}{org.slug}-{utcnow().date().isoformat()}.json"


def kit_text(kit: dict[str, Any]) -> str:
    """A kit as the file is written: indented, so a firm's version control shows what changed."""
    return json.dumps(kit, indent=2, ensure_ascii=False) + "\n"


def _settings(org: Organization) -> dict[str, Any]:
    stored = org.settings_json or {}
    return {
        "labels": dict(org.labels_json or {}),
        "coach_mode": org.coach_mode,
        "coach_mode_locked": org.coach_mode_locked,
        "model_policy": org.model_policy,
        "pii_redaction": org.pii_redaction,
        "retention_days": org.retention_days,
        "allow_restricted_html_export": org.allow_restricted_html_export,
        "next_steps_strip": org.next_steps_strip,
        "intel_lead_approves_urgent": org.intel_lead_approves_urgent,
        "allow_self_approval": org.allow_self_approval,
        "settings": {k: stored[k] for k in KIT_SETTINGS if k in stored},
    }


def _pipeline(db: Session, org_id: str) -> list[dict[str, Any]]:
    stages = db.scalars(
        select(PipelineStage)
        .where(PipelineStage.org_id == org_id, PipelineStage.retired.is_(False))
        .order_by(PipelineStage.position)
    ).all()
    return [
        {
            "key": s.key,
            "label": s.label,
            "kind": s.kind,
            **({"owner_role": s.owner_role} if s.kind == StageKind.INTERNAL else {}),
        }
        for s in stages
    ]


def _row(part: type[BaseModel], row: object) -> dict[str, Any]:
    """A stored row as a kit part writes it: the part's fields, in its order, with the stored values."""
    return {name: getattr(row, name) for name in part.model_fields}


def _actions(db: Session, org_id: str) -> list[dict[str, Any]]:
    """The enabled actions: a disabled one is not part of the firm's setup."""
    rows = db.scalars(
        select(ActionType).where(ActionType.org_id == org_id, ActionType.enabled.is_(True)).order_by(ActionType.key)
    ).all()
    return [_row(KitAction, a) for a in rows]


def _question_bank(db: Session, org_id: str) -> list[dict[str, Any]]:
    # the bank's own order: the offline coach asks in it
    rows = db.scalars(
        select(QuestionBankItem).where(QuestionBankItem.org_id == org_id).order_by(QuestionBankItem.id)
    ).all()
    return [_row(KitQuestion, q) for q in rows]


def _data_sources(db: Session, org_id: str) -> list[dict[str, Any]]:
    rows = db.scalars(select(DataSource).where(DataSource.org_id == org_id).order_by(DataSource.id)).all()
    return [_row(KitDataSource, d) for d in rows]


def _canned_questions(db: Session, org_id: str) -> list[dict[str, Any]]:
    rows = db.scalars(select(CannedQuestion).where(CannedQuestion.org_id == org_id).order_by(CannedQuestion.id)).all()
    return [_row(KitCannedQuestion, c) for c in rows]


def _observable_types(db: Session, org_id: str) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(CustomObservableType).where(CustomObservableType.org_id == org_id).order_by(CustomObservableType.key)
    ).all()
    return [_row(KitObservableType, t) for t in rows]


def _templates(db: Session, org_id: str) -> list[dict[str, Any]]:
    """Every template level as stored, the base first, then by technique."""
    rows = db.scalars(select(TTPTemplate).where(TTPTemplate.org_id == org_id)).all()
    ordered = sorted(rows, key=lambda t: (t.attack_id is not None, t.attack_id or ""))
    return [{"attack_id": t.attack_id, "fields": t.fields or []} for t in ordered]


def _actors(db: Session, org_id: str) -> list[dict[str, Any]]:
    """The curated actors, with their live briefs: not a team's proposal, a merged actor, or the
    default "Unknown actor" every organization has."""
    actors = db.scalars(
        select(ThreatActor)
        .where(
            ThreatActor.org_id == org_id,
            ThreatActor.curation == Curation.CURATED,
            ThreatActor.merged_into_id.is_(None),
            ThreatActor.is_default.is_(False),
        )
        .order_by(func.lower(ThreatActor.name), ThreatActor.id)
    ).all()
    briefs = {
        b.threat_actor_id: b
        for b in db.scalars(select(ActorBrief).where(ActorBrief.threat_actor_id.in_([a.id for a in actors]))).all()
    }
    return [_actor(a, briefs.get(a.id)) for a in actors]


def _actor(a: ThreatActor, brief: ActorBrief | None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "name": a.name,
        "kind": a.kind,
        "aliases": list(a.aliases or []),
        "description": a.description,
        "attack_group_id": a.attack_group_id,
    }
    if brief is not None:
        out["brief"] = {"text": brief.brief_text, "tlp": brief.brief_tlp}
    return out


def _requirements(db: Session, org_id: str) -> list[dict[str, str]]:
    """The requirements still on the list (open or answered), in its order, without their answers."""
    rows = db.scalars(
        select(Requirement)
        .where(Requirement.org_id == org_id, Requirement.status.in_(LIVE_STATUSES))
        .order_by(Requirement.position, Requirement.created_at)
    ).all()
    return [{"text": r.text, "why": r.why} for r in rows]
