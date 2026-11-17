"""Importing a firm kit (`kit.py`) into an organization that has no boards yet: a new incident's
deployment, set up from the firm's own setup.

The organization ends up with the kit's setup. The custom observable types go in first, because
the catalog and the templates name them; they are added, or renamed by key. The settings,
pipeline, catalog and libraries are replaced, each checked as an admin's or the Intel cell's edit
is. The templates become the kit's; with no boards there is no report a template is in use by.
Actors and requirements are added beside any the organization already has. Whatever can't be
brought over is listed with the reason, never dropped in silence: a technique this server's
ATT&CK lacks, an external stage (its service account belongs to one deployment), an actor or
requirement already there.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..admin.catalog_rules import ActionTypeIn, replace_catalog
from ..admin.pipeline_rules import StageIn, replace_pipeline
from ..admin.settings import OrgIn, apply_changes
from ..agents.models import CannedQuestion, DataSource, QuestionBankItem
from ..boards.models import Investigation, Technique
from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Organization
from ..core.principal import Principal
from ..core.request_errors import InputError
from ..db import utcnow
from ..observables import custom
from ..observables.models import CustomObservableType
from ..reports.models import StageKind
from ..reports.pipeline import stages as pipeline_stages
from ..requirements.models import Requirement, RequirementStatus
from ..requirements.service import MAX_OPEN, next_position, open_count
from ..seed.defaults import record_all_given
from ..ttp import templates
from ..ttp.models import ActorBrief, Curation, ThreatActor, TTPTemplate
from .kit import Kit, KitAction, KitActor, KitObservableType, KitRequirement, KitSettings, KitStage, KitTemplate

KIT_IMPORTED: Final = "organization.kit_imported"
HAS_BOARDS: Final = "A kit sets up a new incident; this one already has boards"
# The setting whose null in a kit means "keep everything", not "leave as it is".
RETENTION: Final = "retention_days"


@dataclass(frozen=True)
class Skipped:
    """Something in the kit the import left out, and why."""

    part: str
    item: str
    reason: str


@dataclass
class KitResult:
    """What an import brought over: the settings it set, how many of each part it saved, what it
    left out (`skipped`), and notes for the admin."""

    settings: list[str] = field(default_factory=list)
    saved: dict[str, int] = field(default_factory=dict)
    skipped: list[Skipped] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    # what Management reads, before and after, when the kit changed it (audited as SPEC 3.12 asks)
    view_change: dict[str, dict[str, str]] = field(default_factory=dict)

    def skip(self, part: str, item: str, reason: str) -> None:
        """Note that `item` of `part` was left out, and why."""
        self.skipped.append(Skipped(part, item, reason))


@dataclass(frozen=True)
class _Import:
    """One import under way: the session, who imports, the organization, and what it has brought over."""

    db: Session
    p: Principal
    org: Organization
    result: KitResult

    @property
    def by(self) -> str | None:
        """Who to record as the author of what the import writes: the person, or none for the command line."""
        return self.p.id if self.p.is_user else None


def import_kit(db: Session, p: Principal, org: Organization, kit: Kit) -> KitResult:
    """Give the organization the kit's setup and audit it; the caller commits. Nothing is kept when
    any part is refused: the session is rolled back before the error goes up.

    Raises:
        HTTPException: 409 when the organization has boards; 422 for a stage or an action's target
            kind the pipeline's or the catalog's own checks refuse.
        InputError: 422 for any other value refused (a template field, an observable type, text a
            column can't hold).
    """
    lock(db, org)  # one import at a time per organization
    if db.scalar(select(Investigation.id).where(Investigation.org_id == org.id).limit(1)) is not None:
        raise HTTPException(409, HAS_BOARDS)
    cx = _Import(db, p, org, KitResult())
    try:
        _apply(cx, kit)
    except BaseException:
        db.rollback()
        custom.load(db)  # the type registry follows the database, which no longer has the kit's types
        raise
    audit(
        db,
        p,
        KIT_IMPORTED,
        target_type="organization",
        target_id=org.id,
        settings=cx.result.settings,
        saved=cx.result.saved,
        skipped=len(cx.result.skipped),
        **cx.result.view_change,
    )
    return cx.result


def _apply(cx: _Import, kit: Kit) -> None:
    if kit.observable_types is not None:
        _import_types(cx, kit.observable_types)
    if kit.settings is not None:
        _import_settings(cx, kit.settings)
    if kit.pipeline is not None:
        _import_pipeline(cx, kit.pipeline)
    if kit.action_catalog is not None:
        _import_catalog(cx, kit.action_catalog)
    _import_libraries(cx, kit)
    if kit.ttp_templates is not None:
        _import_templates(cx, kit.ttp_templates)
    if kit.threat_actors is not None:
        _import_actors(cx, kit.threat_actors)
    if kit.requirements is not None:
        _import_requirements(cx, kit.requirements)
    if kit.attack_version and kit.attack_version != cx.org.attack_version:
        cx.result.notes.append(
            f"The kit was made with ATT&CK {kit.attack_version}; this organization has ATT&CK {cx.org.attack_version}"
        )
    # A later start would otherwise give back the starter content the kit replaced (SPEC 3.13).
    record_all_given(cx.db, cx.org.id)
    cx.db.flush()


def _import_types(cx: _Import, types: Sequence[KitObservableType]) -> None:
    """Each type under the kit's key, as templates and actions name it; an existing key takes the
    kit's name. No two types may share a key or a name (ignoring case), as in the tag menu."""
    _refuse_doubles(types)
    for t in types:
        label = custom.clean_label(t.label)
        if custom.builtin_match(label):
            raise InputError(f"The kit's observable type {label} has the name of a built-in type")
        same_name = cx.db.scalar(
            select(CustomObservableType.id).where(
                CustomObservableType.org_id == cx.org.id,
                func.lower(CustomObservableType.label) == label.lower(),
                CustomObservableType.key != t.key,
            )
        )
        if same_name is not None:
            raise InputError(f"There is already an observable type called {label}, under another key")
        row = custom.get(cx.db, cx.org.id, t.key)
        if row is None:
            cx.db.add(CustomObservableType(org_id=cx.org.id, key=t.key, label=label, created_by=cx.by))
        else:
            row.label = label
    cx.db.flush()
    custom.load(cx.db)
    cx.result.saved["observable_types"] = len(types)


def _refuse_doubles(types: Sequence[KitObservableType]) -> None:
    keys: set[str] = set()
    labels: set[str] = set()
    for t in types:
        if t.key in keys:
            raise InputError(f"The kit has two observable types with the key {t.key}")
        if t.label.lower() in labels:
            raise InputError(f"The kit has two observable types called {t.label}")
        keys.add(t.key)
        labels.add(t.label.lower())


def _import_settings(cx: _Import, settings: KitSettings) -> None:
    given = settings.model_dump(exclude_unset=True)
    keep_everything = RETENTION in given and given[RETENTION] is None
    if keep_everything:
        del given[RETENTION]
    view = cx.org.management_view()
    apply_changes(cx.db, cx.org, OrgIn(**given, clear_retention=keep_everything))
    cx.result.settings = sorted(settings.model_fields_set)
    if cx.org.management_view() != view:
        cx.result.view_change = {"management_view": {"from": view, "to": cx.org.management_view()}}


def _import_pipeline(cx: _Import, kit_stages: Sequence[KitStage]) -> None:
    stages: list[StageIn] = []
    for s in kit_stages:
        if s.kind == StageKind.EXTERNAL:
            reason = "An external stage needs a service account and secret of its own; add it in Admin, Pipeline"
            cx.result.skip("pipeline", s.key, reason)
        else:
            stages.append(StageIn(key=s.key, label=s.label, kind=s.kind, owner_role=s.owner_role))
    replace_pipeline(cx.db, cx.org, stages)
    cx.db.flush()  # the session doesn't flush on its own, and the stages just saved are read back
    # A stage the kit gives no label follows the organization's display labels, as a new
    # organization's stages do (`reports/stages.py`); saving names it after its key instead.
    unlabelled = {s.key for s in stages if not s.label}
    for row in pipeline_stages(cx.db, cx.org.id):
        if row.key in unlabelled:
            row.label = ""
    cx.result.saved["pipeline"] = len(stages)


def _import_catalog(cx: _Import, actions: Sequence[KitAction]) -> None:
    keys, _ = replace_catalog(cx.db, cx.p, [ActionTypeIn(**a.model_dump(), enabled=True) for a in actions])
    cx.result.saved["action_catalog"] = len(keys)


def _import_libraries(cx: _Import, kit: Kit) -> None:
    """The question bank, data sources and canned questions: each list the kit has replaces the
    organization's."""
    if kit.question_bank is not None:
        _replace(cx.db, QuestionBankItem, cx.org.id, [q.model_dump() for q in kit.question_bank])
        cx.result.saved["question_bank"] = len(kit.question_bank)
    if kit.data_sources is not None:
        _replace(cx.db, DataSource, cx.org.id, [d.model_dump() for d in kit.data_sources])
        cx.result.saved["data_sources"] = len(kit.data_sources)
    if kit.canned_questions is not None:
        _replace(cx.db, CannedQuestion, cx.org.id, [c.model_dump() for c in kit.canned_questions])
        cx.result.saved["canned_questions"] = len(kit.canned_questions)


def _replace(
    db: Session,
    model: type[QuestionBankItem] | type[DataSource] | type[CannedQuestion],
    org_id: str,
    rows: Sequence[dict[str, Any]],
) -> None:
    db.execute(delete(model).where(model.org_id == org_id))
    db.add_all([model(org_id=org_id, **row) for row in rows])


def _import_templates(cx: _Import, kit_templates: Sequence[KitTemplate]) -> None:
    """The kit's template levels replace the organization's. The base template stays when the kit
    has none, since every technique inherits it."""
    wanted = _wanted_levels(cx, kit_templates)
    rows = {r.attack_id: r for r in cx.db.scalars(select(TTPTemplate).where(TTPTemplate.org_id == cx.org.id)).all()}
    for aid, row in rows.items():
        if aid is not None and aid not in wanted:
            cx.db.delete(row)
    for aid, fields in wanted.items():
        row = rows.get(aid) or TTPTemplate(org_id=cx.org.id, attack_id=aid)
        row.fields = fields
        row.updated_by = cx.by
        row.updated_at = utcnow()
        cx.db.add(row)
    cx.result.saved["ttp_templates"] = len(wanted)


def _wanted_levels(cx: _Import, kit_templates: Sequence[KitTemplate]) -> dict[str | None, list[dict[str, Any]]]:
    """The kit's levels by technique (None for the base), their fields checked; a level for a
    technique this server lacks is left out with the reason.

    Raises:
        InputError: two levels for one technique, or a malformed field.
    """
    asked = [t.attack_id.upper() for t in kit_templates if t.attack_id]
    known = set(cx.db.scalars(select(Technique.attack_id).where(Technique.attack_id.in_(asked))).all())
    wanted: dict[str | None, list[dict[str, Any]]] = {}
    for t in kit_templates:
        aid = t.attack_id.upper() if t.attack_id else None
        if aid in wanted:
            raise InputError(f"The kit has two templates for {aid or templates.BASE_KEY}")
        if aid is not None and aid not in known:
            version = cx.org.attack_version
            reason = f"This server's ATT&CK (ATT&CK {version}) has no technique {aid}; import ATT&CK first"
            cx.result.skip("ttp_templates", aid, reason)
            continue
        wanted[aid] = _template_fields(t, aid, cx.org.id)
    return wanted


def _template_fields(t: KitTemplate, aid: str | None, org_id: str) -> list[dict[str, Any]]:
    """The template's fields, checked as the Intel cell's editor checks them.

    Raises:
        InputError: 422 naming the template, for its first malformed field.
    """
    try:
        return templates.validate_fields(t.fields, org_id=org_id, base=aid is None)
    except HTTPException as exc:
        raise InputError(f"The kit's template for {aid or templates.BASE_KEY}: {exc.detail}") from exc


def _import_actors(cx: _Import, actors: Sequence[KitActor]) -> None:
    """Each actor as a curated catalog entry, with its live brief; one whose name an actor already
    has (ignoring case) is left out, so the default "Unknown actor" is never doubled."""
    stmt = select(ThreatActor.name).where(ThreatActor.org_id == cx.org.id, ThreatActor.merged_into_id.is_(None))
    names = {n.lower() for n in cx.db.scalars(stmt).all()}
    saved = 0
    for a in actors:
        if a.name.lower() in names:
            cx.result.skip("threat_actors", a.name, "An actor with this name is already in the catalog")
            continue
        names.add(a.name.lower())
        _add_actor(cx, a)
        saved += 1
    cx.result.saved["threat_actors"] = saved


def _add_actor(cx: _Import, a: KitActor) -> None:
    actor = ThreatActor(
        org_id=cx.org.id,
        name=a.name,
        kind=a.kind,
        curation=Curation.CURATED,
        aliases=[x for x in a.aliases if x],
        description=a.description,
        attack_group_id=a.attack_group_id or None,
        created_by=cx.by,
    )
    cx.db.add(actor)
    cx.db.flush()
    if a.brief is not None:
        brief = ActorBrief(
            org_id=cx.org.id,
            threat_actor_id=actor.id,
            brief_text=a.brief.text,
            brief_tlp=a.brief.tlp,
            updated_by=cx.by,
        )
        cx.db.add(brief)


def _import_requirements(cx: _Import, reqs: Sequence[KitRequirement]) -> None:
    """Each requirement at the end of the list, as an open one; one the list already asks (ignoring
    case), or one past the list's limit, is left out."""
    on_list = select(Requirement.text).where(
        Requirement.org_id == cx.org.id, Requirement.status != RequirementStatus.CLOSED
    )
    asked = {t.strip().lower() for t in cx.db.scalars(on_list).all()}
    room = MAX_OPEN - open_count(cx.db, cx.org.id)
    position = next_position(cx.db, cx.org.id)
    saved = 0
    for r in reqs:
        if r.text.lower() in asked:
            cx.result.skip("requirements", r.text, "The list already asks this")
        elif saved >= room:
            cx.result.skip("requirements", r.text, f"The list holds at most {MAX_OPEN} requirements")
        else:
            cx.db.add(
                Requirement(org_id=cx.org.id, text=r.text, why=r.why, position=position + saved, created_by=cx.by)
            )
            asked.add(r.text.lower())
            saved += 1
    cx.result.saved["requirements"] = saved
