"""ATT&CK catalog: a bundled Enterprise subset for offline start, and the importer for the full
MITRE Enterprise STIX bundle (admin → ATT&CK import, or `bluemeld import-attack <file>`).

Glosses are one-line plain-language descriptions used in play mode's description card."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..boards.models import Tactic, Technique
from ..core.request_errors import InputError
from .attack_bundled import DESCRIPTIONS, TACTICS, TECHNIQUES

# STIX object types and the MITRE source name, as the Enterprise ATT&CK bundle writes them
STIX_COLLECTION: Final = "x-mitre-collection"
STIX_TACTIC: Final = "x-mitre-tactic"
STIX_TECHNIQUE: Final = "attack-pattern"
MITRE_ATTACK: Final = "mitre-attack"  # external references' source name, and the kill chain's name
TECHNIQUE_ID_PREFIX: Final = "T"
SUBTECHNIQUE_SEP: Final = "."  # T1566.001 is a sub-technique of T1566
# A tactic's place in the matrix, from the bundled list; a tactic it does not know goes last.
TACTIC_ORDER: Final[dict[str, int]] = {short: i for i, (_, short, _, _) in enumerate(TACTICS)}
UNKNOWN_TACTIC_ORDER: Final = 99

StixObject = Mapping[str, Any]
StixTactic = tuple[str, str, str, str]  # (id, shortname, name, description); "" when missing
StixTechnique = tuple[str, str, list[str], str, str, str]  # (id, name, tactics, description, detection, url)

# The refusal for a file that holds no ATT&CK techniques.
NO_TECHNIQUES: Final = "The file has no ATT&CK techniques; import the Enterprise ATT&CK STIX bundle"
# The audit action of an import, from Admin or the command line (the catalog is every organization's).
ATTACK_IMPORTED: Final = "admin.attack.imported"


@dataclass(frozen=True)
class StixCatalog:
    """The tactics and techniques read from a bundle, its ATT&CK version, and the glosses to keep."""

    version: str
    glosses: Mapping[str, str]
    tactics: list[StixTactic]
    techniques: list[StixTechnique]


def _parent_id(attack_id: str) -> str | None:
    """The technique a sub-technique belongs to; None for a technique."""
    return attack_id.split(SUBTECHNIQUE_SEP)[0] if SUBTECHNIQUE_SEP in attack_id else None


def seed_bundled(db: Session) -> int:
    """Load the bundled Enterprise subset into an empty catalog; returns how many techniques it
    added (0 when the catalog already has some)."""
    if db.scalar(select(Technique.attack_id).limit(1)):
        return 0
    for i, (tid, short, name, desc) in enumerate(TACTICS):
        db.add(Tactic(id=tid, shortname=short, name=name, description=desc, order=i))
    for tid, name, tactics, gloss in TECHNIQUES:
        db.add(
            Technique(
                attack_id=tid,
                name=name,
                tactics=tactics.split(","),
                is_subtechnique=_parent_id(tid) is not None,
                parent_id=_parent_id(tid),
                description=DESCRIPTIONS.get(
                    tid,
                    f"{name}. {gloss}. Import the full MITRE ATT&CK Enterprise bundle for the complete description "
                    "and detection notes.",
                ),
                gloss=gloss,
                url=f"https://attack.mitre.org/techniques/{tid.replace('.', '/')}/",
                attack_version="bundled",
            )
        )
    db.flush()
    return len(TECHNIQUES)


def import_stix_bundle(db: Session, bundle: object) -> tuple[int, str]:
    """Replace the catalog with the Enterprise ATT&CK STIX 2.x bundle (techniques and tactics).
    Glosses from the bundled subset are kept where the IDs match. The bundle is untyped JSON: a
    value of the wrong JSON type counts as missing, and an entry without what it needs is skipped.

    Returns:
        How many techniques were imported, and the bundle's ATT&CK version ("unknown" without one).

    Raises:
        InputError: The bundle has no techniques (or is not a JSON object); a ValueError, so the
            API answers 422 with its sentence.
    """
    objs = _objects(bundle.get("objects")) if isinstance(bundle, Mapping) else []
    catalog = StixCatalog(
        version=_collection_version(objs),
        glosses=_glosses(db),
        tactics=_stix_tactics(objs),
        techniques=_stix_techniques(objs),
    )
    if not catalog.techniques:
        raise InputError(NO_TECHNIQUES)
    _replace_catalog(db, catalog)
    return len(catalog.techniques), catalog.version


def _objects(value: object) -> list[StixObject]:
    """The JSON objects in a list value; anything else (not a list, an item not an object) is skipped."""
    return [v for v in value if isinstance(v, Mapping)] if isinstance(value, list) else []


def _text(o: StixObject, key: str, default: str = "") -> str:
    """The object's string property `key`; `default` when it is missing or not a string."""
    value = o.get(key)
    return value if isinstance(value, str) else default


def _glosses(db: Session) -> dict[str, str]:
    """The glosses to keep: the catalog's, overridden by the bundled subset's."""
    glosses = {t.attack_id: t.gloss for t in db.scalars(select(Technique)).all() if t.gloss}
    return glosses | {tid: g for tid, _, _, g in TECHNIQUES}


def _stix_tactics(objs: Sequence[StixObject]) -> list[StixTactic]:
    return [_stix_tactic(o) for o in objs if o.get("type") == STIX_TACTIC and _is_live(o)]


def _stix_techniques(objs: Sequence[StixObject]) -> list[StixTechnique]:
    return [t for t in (_stix_technique(o) for o in objs) if t is not None]


def _collection_version(objs: Sequence[StixObject]) -> str:
    """The ATT&CK version the bundle's collection object names (the last one, if several)."""
    version = "unknown"
    for o in objs:
        if o.get("type") == STIX_COLLECTION:
            version = _text(o, "x_mitre_version", version)
    return version


def _is_live(o: StixObject) -> bool:
    return not o.get("revoked") and not o.get("x_mitre_deprecated")


def _mitre_ref(o: StixObject) -> StixObject | None:
    """The object's MITRE ATT&CK external reference (its ID and URL)."""
    return next((r for r in _objects(o.get("external_references")) if r.get("source_name") == MITRE_ATTACK), None)


def _stix_tactic(o: StixObject) -> StixTactic:
    """A tactic's ID, short name, name and description; "" for each it lacks."""
    ext = _mitre_ref(o) or {}
    return _text(ext, "external_id"), _text(o, "x_mitre_shortname"), _text(o, "name"), _text(o, "description")


def _attack_phases(o: StixObject) -> list[str]:
    """The ATT&CK tactics (kill chain phases) of an attack pattern; a phase without a name is skipped."""
    attack = (k for k in _objects(o.get("kill_chain_phases")) if k.get("kill_chain_name") == MITRE_ATTACK)
    return [name for name in (_text(k, "phase_name") for k in attack) if name]


def _stix_technique(o: StixObject) -> StixTechnique | None:
    """A live attack pattern with an ATT&CK technique ID; None for anything else."""
    if o.get("type") != STIX_TECHNIQUE or not _is_live(o):
        return None
    ref = _mitre_ref(o) or {}
    tid = _text(ref, "external_id")
    if not tid.startswith(TECHNIQUE_ID_PREFIX):
        return None
    name, url = _text(o, "name", tid), _text(ref, "url")
    return tid, name, _attack_phases(o), _text(o, "description"), _text(o, "x_mitre_detection"), url


def _replace_catalog(db: Session, catalog: StixCatalog) -> None:
    """Delete the techniques (and the tactics, when the bundle has some) and add the bundle's."""
    db.execute(delete(Technique))
    if catalog.tactics:
        db.execute(delete(Tactic))
    db.flush()
    for tid, short, name, desc in catalog.tactics:
        if tid and short:
            order = TACTIC_ORDER.get(short, UNKNOWN_TACTIC_ORDER)
            db.add(Tactic(id=tid, shortname=short, name=name, description=desc, order=order))
    for tid, name, phases, desc, det, url in catalog.techniques:
        db.add(
            Technique(
                attack_id=tid,
                name=name,
                tactics=phases,
                is_subtechnique=_parent_id(tid) is not None,
                parent_id=_parent_id(tid),
                description=desc,
                detection=det or "",
                gloss=catalog.glosses.get(tid, ""),
                url=url,
                attack_version=catalog.version,
            )
        )
    db.flush()
