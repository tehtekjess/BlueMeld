"""Per-technique reporting templates.

Templates live per organization (`ttp_templates`), seeded from `seed/ttp_templates.json` and
edited by the Intel cell. A technique's template resolves base -> parent -> sub-technique; each
level merges onto the inherited field by key (null drops an attribute, `remove` drops a field).
Fields from the most specific level come first so the form leads with what is special about the
technique.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import EVIDENCE_TYPES, Technique
from ..observables import taxonomy as tx
from ..serialize import iso
from .constants import FieldKind, Requirement
from .models import SYSTEM_ROLES, SystemRole, TTPTemplate

SEED_PATH: Final = Path(__file__).resolve().parent.parent / "seed" / "ttp_templates.json"
FIELD_KINDS: Final = tuple(FieldKind)
REQUIREMENTS: Final = tuple(Requirement)
# The key of the base template (the one with no technique), in the seed file and in the API.
BASE_KEY: Final = "base"
# The seed file's explanatory note, which is not a template.
SEED_COMMENT_KEY: Final = "comment"
FIELD_KEY_MAX_CHARS: Final = 60
# A sub-technique's id is its parent's and a number: T1566.002.
SUBTECHNIQUE_SEPARATOR: Final = "."
# The attributes an edited field may carry; anything else is dropped.
FIELD_ATTRIBUTES: Final = frozenset(
    {
        "key",
        "label",
        "kind",
        "types",
        "subtypes",
        "multiple",
        "requirement",
        "required_group",
        "ioc",
        "role",
        "min",
        "options",
        "help",
        "context",
        "unit",
    }
)

# One field of a template (key, label, kind, requirement, types, ...): JSON from the seed file, the
# `ttp_templates.fields` column, or the Intel cell's edit, merged level by level in `resolve`.
TemplateField = dict[str, Any]


def seed_data() -> dict[str, Any]:
    """The seed templates by technique (`base` for the base template), plus the file's `comment`."""
    data = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"{SEED_PATH.name} must hold a JSON object")
    return data


def seed_templates(db: Session, org_id: str, given: Collection[str] = ()) -> list[str]:
    """Write the seed templates the organization neither has nor was given before (`given`, by
    seed key: `base` or the technique); returns the seed keys it has now and was not given before,
    written now or already there. A template it was given and deleted stays deleted."""
    have = {t.attack_id for t in db.scalars(select(TTPTemplate).where(TTPTemplate.org_id == org_id)).all()}
    keys: list[str] = []
    for key, fields in seed_data().items():
        if key == SEED_COMMENT_KEY or key in given:
            continue
        attack_id = None if key == BASE_KEY else key
        if attack_id not in have:
            db.add(TTPTemplate(org_id=org_id, attack_id=attack_id, fields=fields))
        keys.append(key)
    db.flush()
    return keys


def chain(attack_id: str | None) -> list[str | None]:
    """[None, "T1566", "T1566.002"] for T1566.002."""
    if not attack_id:
        return [None]
    aid = attack_id.upper()
    out: list[str | None] = [None]
    if SUBTECHNIQUE_SEPARATOR in aid:
        out.append(aid.split(SUBTECHNIQUE_SEPARATOR)[0])
    out.append(aid)
    return out


def resolve(db: Session, org_id: str, attack_id: str | None) -> list[TemplateField]:
    """The template for a technique: every level's fields merged by key, most specific level's
    fields first, with a label, a requirement, and (for a system field) a role filled in."""
    levels = chain(attack_id)
    rows = _level_rows(db, org_id, levels)
    return merge_levels([rows.get(lvl, []) for lvl in levels])


def resolve_many(db: Session, org_id: str, attack_ids: Iterable[str | None]) -> dict[str | None, list[TemplateField]]:
    """`resolve` for several techniques at once (a list of reports), by technique, in one query."""
    chains = {aid: chain(aid) for aid in set(attack_ids)}
    rows = _level_rows(db, org_id, [lvl for c in chains.values() for lvl in c])
    return {aid: merge_levels([rows.get(lvl, []) for lvl in c]) for aid, c in chains.items()}


def merge_levels(levels: Sequence[Sequence[Mapping[str, Any]]]) -> list[TemplateField]:
    """Template levels resolved into one form, as `resolve` does: `levels` holds each level's
    stored fields, least specific (the base) first. The fields given are not changed.

    `frontend/src/intel/templates/fields.ts` (`mergeLevel`) mirrors this for the editor's live
    preview, one level at a time; both run the golden vectors in
    `tests/template_merge_vectors.json`."""
    merged = _merge_levels(levels)
    return [_with_defaults(k, merged[k]) for k in _field_order(levels, merged)]


def _level_rows(db: Session, org_id: str, levels: Sequence[str | None]) -> dict[str | None, list[TemplateField]]:
    return {
        t.attack_id: t.fields or []
        for t in db.scalars(
            select(TTPTemplate).where(
                TTPTemplate.org_id == org_id,
                TTPTemplate.attack_id.in_([x for x in levels if x]) | TTPTemplate.attack_id.is_(None),
            )
        ).all()
    }


def _merge_levels(levels: Sequence[Sequence[Mapping[str, Any]]]) -> dict[str, TemplateField]:
    merged: dict[str, TemplateField] = {}
    for lvl in levels:
        for f in lvl:
            k = f.get("key")
            if not k:
                continue
            if f.get("remove"):
                merged.pop(k, None)
            else:
                merged[k] = _merge_field(merged.get(k, {}), f)
    return merged


def _merge_field(inherited: Mapping[str, Any], f: Mapping[str, Any]) -> TemplateField:
    """A level's field over the inherited one: its attributes win, and a null drops one.

    A field that is not a system field after the level carries no role. The editor's preview
    merges a level onto the template the server resolved for the level above, where a system
    field already has its default role; dropping the role level by level keeps the preview and
    the resolved form the same when an override changes a field's kind."""
    out = dict(inherited)
    for a, v in f.items():
        if v is None:
            out.pop(a, None)
        else:
            out[a] = v
    if out.get("kind") != FieldKind.SYSTEM:
        out.pop("role", None)
    return out


def _field_order(levels: Sequence[Sequence[Mapping[str, Any]]], merged: Mapping[str, TemplateField]) -> list[str]:
    """Most specific level first, then inherited fields in their original order."""
    order: list[str] = []
    for lvl in reversed(levels):
        for f in lvl:
            k = f.get("key") or ""  # a field without a key was never merged
            if k in merged and k not in order:
                order.append(k)
    return order


def _with_defaults(key: str, f: TemplateField) -> TemplateField:
    """Fill in a merged field's label, requirement and (for a system field) role. The label keeps
    the key's case ("dst_IP" is "Dst IP"), as the editor's preview writes it."""
    label = key.replace("_", " ")
    f.setdefault("label", label[:1].upper() + label[1:])
    f.setdefault("requirement", Requirement.RECOMMENDED)
    if f.get("kind") == FieldKind.SYSTEM:
        f.setdefault("role", key if key in SYSTEM_ROLES else SystemRole.AFFECTED)
    return f


def technique_tactics(db: Session, attack_id: str | None) -> list[str]:
    """The tactics a technique belongs to; none for no technique or an unknown one."""
    if not attack_id:
        return []
    t = db.get(Technique, attack_id.upper())
    return list(t.tactics or []) if t else []


def validate_fields(fields: object, *, org_id: str, base: bool = False) -> list[TemplateField]:
    """Check an edited template's fields (untrusted JSON) and keep only the known attributes. An
    observable field may name the built-in types and the organization's (`org_id`) own custom types.

    Raises:
        HTTPException: 422 for the first malformed field, or when the base template (`base`) has
            no support field.
    """
    if not isinstance(fields, list):
        raise HTTPException(422, "The template's fields must be a list")
    seen: set[str] = set()
    out = [_validate_field(f, seen, org_id) for f in fields]
    if base and not any(f.get("kind") == FieldKind.SUPPORT for f in out):
        raise HTTPException(422, "The base template needs a support field")
    return out


def _validate_field(f: object, seen: set[str], org_id: str) -> TemplateField:
    """One edited field, checked and cleaned; `seen` collects the keys so far (duplicates fail)."""
    if not isinstance(f, dict) or not isinstance(f.get("key"), str) or not f["key"].strip():
        raise HTTPException(422, "Every field needs a key")
    k = f["key"][:FIELD_KEY_MAX_CHARS]
    if k in seen:
        raise HTTPException(422, f"Two fields share the key {k}; give each its own key")
    seen.add(k)
    if f.get("remove"):
        return {"key": k, "remove": True}
    _check_attribute_types(k, f)
    _check_kind_and_requirement(k, f)
    _check_types(k, f, org_id)
    _check_kind_details(k, f)
    clean = {a: v for a, v in f.items() if a in FIELD_ATTRIBUTES}
    clean["key"] = k
    return clean


def _is_whole_number(v: object) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and v >= 0


def _is_text_list(v: object) -> bool:
    return isinstance(v, list) and all(isinstance(x, str) for x in v)


# What each attribute's value must be (a null always passes: it drops the attribute at that level),
# so that a saved template can always be resolved, scored and shown.
ATTRIBUTE_CHECKS: Final[Mapping[str, tuple[Callable[[object], bool], str]]] = {
    "label": (lambda v: isinstance(v, str), "text"),
    "help": (lambda v: isinstance(v, str), "text"),
    "unit": (lambda v: isinstance(v, str), "text"),
    "required_group": (lambda v: isinstance(v, str), "text"),
    "kind": (lambda v: isinstance(v, str), "text"),
    "requirement": (lambda v: isinstance(v, str), "text"),
    "role": (lambda v: isinstance(v, str), "text"),
    "multiple": (lambda v: isinstance(v, bool), "true or false"),
    "ioc": (lambda v: isinstance(v, bool), "true or false"),
    "min": (_is_whole_number, "a whole number, 0 or more"),
    "types": (_is_text_list, "a list of names"),
    "subtypes": (_is_text_list, "a list of names"),
    "options": (_is_text_list, "a list of names"),
    "context": (_is_text_list, "a list of words"),
}


def _check_attribute_types(k: str, f: Mapping[str, Any]) -> None:
    """Refuse an attribute of the wrong JSON type (a `min` that is text, a `label` that is a number)."""
    for attribute, (fits, what) in ATTRIBUTE_CHECKS.items():
        v = f.get(attribute)
        if v is not None and not fits(v):
            raise HTTPException(422, f"Field {k}: {attribute} must be {what}")


def _check_kind_and_requirement(k: str, f: Mapping[str, Any]) -> None:
    kind = f.get("kind")
    if kind is not None and kind not in FIELD_KINDS:
        raise HTTPException(422, f"Field {k}: the kind must be one of {', '.join(FIELD_KINDS)}")
    if f.get("requirement") is not None and f["requirement"] not in REQUIREMENTS:
        raise HTTPException(422, f"Field {k}: the requirement must be required or recommended")


def _allowed_types(kind: object, org_id: str) -> set[str]:
    """`types` means observable types (the organization's) on observable fields and evidence types
    on evidence fields; a partial override without a kind may carry either."""
    if kind == FieldKind.EVIDENCE:
        return set(EVIDENCE_TYPES)
    if kind == FieldKind.OBSERVABLE:
        return set(tx.types(org_id))
    return set(tx.types(org_id)) | set(EVIDENCE_TYPES)


def _check_types(k: str, f: Mapping[str, Any], org_id: str) -> None:
    kind = f.get("kind")
    allowed = _allowed_types(kind, org_id)
    what = "an evidence type" if kind == FieldKind.EVIDENCE else "an observable type in this organization"
    for t in f.get("types") or []:
        if t not in allowed:
            raise HTTPException(422, f"Field {k}: {t} is not {what}")


def _check_kind_details(k: str, f: Mapping[str, Any]) -> None:
    kind = f.get("kind")
    if kind == FieldKind.SYSTEM and f.get("role") and f["role"] not in SYSTEM_ROLES:
        raise HTTPException(422, f"Field {k}: the role must be source, target or affected")
    if kind == FieldKind.ENUM and not f.get("options"):
        raise HTTPException(422, f"Field {k}: an enum needs options")


def all_templates(db: Session, org_id: str) -> list[dict[str, Any]]:
    """Every template the organization has, as stored (unresolved): the base first, then by technique."""
    rows = db.scalars(select(TTPTemplate).where(TTPTemplate.org_id == org_id)).all()
    names = {
        t.attack_id: t.name
        for t in db.scalars(
            select(Technique).where(Technique.attack_id.in_([r.attack_id for r in rows if r.attack_id]))
        ).all()
    }
    return sorted(
        [
            {
                "attack_id": r.attack_id,
                "name": names.get(r.attack_id or "", "Base template" if r.attack_id is None else r.attack_id),
                "fields": r.fields or [],
                "updated_at": iso(r.updated_at),
            }
            for r in rows
        ],
        key=lambda d: (d["attack_id"] is not None, d["attack_id"] or ""),
    )
