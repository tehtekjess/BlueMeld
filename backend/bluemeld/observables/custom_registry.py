"""The custom observable types each organization has named, kept in memory and shaped as the
taxonomy shapes its own types.

A custom type belongs to one organization: two organizations may each have an `x_mutex`, with
labels of their own, and neither sees the other's. `observables/custom.py` keeps this in step with
the `custom_observable_types` table (`load`); `taxonomy.types(org_id)` and `taxonomy.label_for`
read it. Every custom type behaves alike (one subtype, no classifier patterns, trimmed values), so
only which keys an organization may use, and their labels, depend on the organization.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:  # taxonomy imports this module
    from .taxonomy import SubtypeDef, TypeDef

PREFIX: Final = "x_"  # every custom type's key starts with it
SUBTYPE: Final = "custom"
GROUP: Final = "other"
MISP_TYPE: Final = "other"
NORMALIZE: Final = "trim"  # the taxonomy's default rule: the cleaned value as it is

# organization id -> key -> definition. Each organization's map is replaced whole, so a request
# reading it on another thread sees the old map or the new one, never one half made.
_by_org: dict[str, dict[str, TypeDef]] = {}


def is_custom(type_key: str) -> bool:
    """Whether a type key names a custom type rather than a built-in one."""
    return type_key.startswith(PREFIX)


def definition(key: str, label: str) -> TypeDef:
    """A custom type as the taxonomy shapes types: in the Other group, one subtype, no patterns."""
    sub: SubtypeDef = {"key": SUBTYPE, "label": label, "patterns": [], "stix": None, "misp": MISP_TYPE}
    return {
        "key": key,
        "label": label,
        "group": GROUP,
        "normalize": NORMALIZE,
        "identifies_system": False,
        "ioc_candidate": False,
        "custom": True,
        "subtypes": [sub],
    }


def replace(rows: Iterable[tuple[str, str, str]]) -> None:
    """Know exactly these custom types: (organization id, key, label) rows."""
    by_org: dict[str, dict[str, TypeDef]] = {}
    for org_id, key, label in rows:
        by_org.setdefault(org_id, {})[key] = definition(key, label)
    _by_org.update(by_org)
    for gone in set(_by_org) - set(by_org):
        del _by_org[gone]


def of_org(org_id: str | None) -> Mapping[str, TypeDef]:
    """The organization's custom types by key; none without an organization."""
    return _by_org.get(org_id, {}) if org_id else {}


def label_of(org_id: str | None, key: str) -> str | None:
    """What the organization calls its custom type `key`; None when it has no such type."""
    t = of_org(org_id).get(key)
    return t["label"] if t is not None else None
