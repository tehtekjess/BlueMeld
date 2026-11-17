"""The close-out package (SPEC 4.17, docs/user-guide.md section 3): the incident's final record for
the customer, as one zip.

It holds every accepted version as a PDF and a standalone replay, the timeline of every board, the
evidence index (every stored file read back against its hash), the action and audit logs, a README
saying what each file is and the marking to handle the package at, and `SHA256SUMS` over them all.
The record files are written by `closeout_files.py`. It is built from the database alone, without
HTTP, so the Admin download and `bluemeld close-out` make the same package.

Each file is written into the zip as it is built and hashed on the way: memory holds one report, one
evidence file, or one chunk of a record file's rows at a time.
"""

from __future__ import annotations

import zipfile
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from typing import IO, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import __version__
from ..core.audit import audit
from ..core.models import Organization, Workspace
from ..core.principal import TLP_ORDER, Principal
from ..core.wording import plural
from ..db import utcnow
from ..reports import exports
from ..reports.models import Version, VersionState
from ..serialize import iso
from ..ttp.assemble import key_for
from ..ttp.models import TTPReport
from . import closeout_files as files
from .archive import ArchiveState, archive_state
from .package import ZipPackage

CLOSED_OUT: Final = "organization.closed_out"
REPORTS_FOLDER: Final = "reports"
# Who built a package the command line made (the Admin download names its admin).
COMMAND_LINE_BUILDER: Final = "the bluemeld close-out command, on the server"
# Who archived an incident the command line archived (`archive_state` names no one).
COMMAND_LINE_ARCHIVER: Final = "the command line"
# The README's list of what each file is, in the organization's labels ({management}, {intel_cell}).
README_FILES: Final = """\
What each file is
-----------------
reports/            Every accepted version of every TTP report, as {management} accepted it.
                    <KEY>-v<N>-TLP-<marking>.pdf is the report; <KEY>-v<N>-TLP-<marking>.replay.html
                    is its standalone replay: open it in a browser, and it loads nothing from the
                    network. Versions the {intel_cell} recalled are left out.
timeline.csv        Every event on every board of every team, in time order. Events whose time is
                    not known come last.
evidence-index.csv  Every piece of evidence, with its SHA-256. The "file" column says what reading
                    its stored file back found when this package was built: verified (it matches
                    its hash), missing (no file is stored), unreadable (the store failed to return
                    it; building the package again may read it), hash mismatch, or tombstoned
                    (deliberately removed; only its hash is kept). The files themselves are in the
                    customer handover.
action-log.csv      Every action request: its board, action, target, urgency and status; who raised
                    it and when; each decision; the authority it was approved on; and its outcome.
action-log.json     Each action request's full history, step by step.
audit-log.csv       The organization's audit log, oldest first.
SHA256SUMS          The SHA-256 of every other file. Check the package with: sha256sum -c SHA256SUMS

The CSV files are UTF-8, with a byte-order mark so spreadsheet programs read accents right. A
cell a spreadsheet would run as a formula (starting with =, +, -, @, a tab or a carriage return)
starts with an apostrophe: some values are the attacker's own text.
"""


class PlayerMissingError(RuntimeError):
    """A version needs its standalone replay, and the replay player is not built."""


@dataclass(frozen=True)
class CloseoutCounts:  # pylint: disable=too-many-instance-attributes  # a record: what the audit entry keeps
    """What a package holds, as its audit entry records it."""

    versions: int  # accepted versions in reports/
    pdf_only: int  # of those, the ones whose marking withholds the standalone replay
    above_max_tlp: int  # accepted versions left out by --max-tlp
    events: int
    evidence: int
    evidence_missing: int
    evidence_unreadable: int
    evidence_hash_mismatch: int
    action_requests: int
    audit_entries: int
    marking: str | None  # the marking to handle the whole package at (`package_marking`)
    archived_at: str | None  # when the incident was archived, as the package was built; None while live


@dataclass(frozen=True)
class _Report:
    """An accepted version to write: its id and marking, the name its files share
    (`CYAN-T3-v2-TLP-AMBER`), and how the README names it ("CYAN-T3 v2 (TLP:RED)")."""

    version_id: str
    tlp: str
    name: str
    label: str


@dataclass(frozen=True)
class _Records:
    """How many rows the record files hold, and what reading the evidence files back found."""

    events: int
    evidence: files.EvidenceChecks
    action_requests: int
    audit_entries: int


@dataclass(frozen=True)
class _Contents:
    """What the README says beyond its fixed text: whether the incident was archived, the package's
    marking, the versions that came as PDF only, and how many versions `max_tlp` left out."""

    archived: ArchiveState
    marking: str | None
    pdf_only: Sequence[_Report]
    above: int
    max_tlp: str | None


def package_marking(db: Session, org_id: str) -> str | None:
    """The marking to handle the organization's close-out package at: the most restricted of any of
    its versions, whatever their state, since the timeline, evidence index and logs hold the material
    behind every version (whatever `max_tlp` leaves out of reports/). None when no version exists."""
    tlps = db.scalars(select(Version.tlp).where(Version.org_id == org_id).distinct()).all()
    return max(tlps, key=lambda t: TLP_ORDER.get(t, 0)) if tlps else None


def archived_note(state: ArchiveState) -> str:
    """Whether the incident was archived when the package was built, and when and by whom: the
    package is final only if it was (SPEC 2.20)."""
    if state["archived_at"] is None:
        return "no: the incident was live, so its data may have changed since; archive it and build the package again"
    return f"{state['archived_at']}, by {state['archived_by_name'] or COMMAND_LINE_ARCHIVER}"


def handling_note(marking: str | None) -> str:
    """How to handle the whole package, as its README and the command's summary say it."""
    if marking is None:
        return "No version of this incident carries a TLP marking; the package still holds all its records."
    return (
        f"Handle the whole package as TLP:{marking}, the most restricted marking of any version of this "
        "incident: the timeline, evidence index and logs hold material from every version."
    )


def _accepted(db: Session, org_id: str, max_tlp: str | None) -> tuple[list[_Report], int]:
    """The organization's accepted versions marked at or below `max_tlp` (every one when None), by
    report key and number, and how many were left out above it. Recalled versions are not accepted.
    Only what names the files is read here; each version is loaded when its files are written."""
    rows = db.execute(
        select(Version.id, Version.tlp, Version.number, TTPReport, Workspace)
        .join(TTPReport, TTPReport.id == Version.ttp_report_id)
        .join(Workspace, Workspace.id == TTPReport.workspace_id)
        .where(Version.org_id == org_id, Version.state == VersionState.ACCEPTED)
        .order_by(Workspace.code, TTPReport.number, Version.number)
    ).all()
    ceiling = TLP_ORDER.get(max_tlp, 0) if max_tlp else max(TLP_ORDER.values())
    reports = []
    for ver_id, tlp, number, report, ws in rows:
        if TLP_ORDER.get(tlp, 0) > ceiling:
            continue
        key = key_for(db, report, ws)
        name = f"{key}-v{number}-{exports.tlp_file_label(tlp)}"
        reports.append(_Report(version_id=ver_id, tlp=tlp, name=name, label=f"{key} v{number} (TLP:{tlp})"))
    return reports, len(rows) - len(reports)


def _write_reports(
    db: Session, package: ZipPackage, org: Organization, reports: Sequence[_Report]
) -> tuple[int, list[_Report]]:
    """Each version as a PDF and, unless its marking withholds it, a standalone replay, one version in
    memory at a time; returns how many versions were written, and those that came as PDF only."""
    written, pdf_only = 0, []
    for r in reports:
        ver = db.get(Version, r.version_id)
        if ver is None:  # deleted since the list was read (retention)
            continue
        package.add(f"{REPORTS_FOLDER}/{r.name}.pdf", exports.to_pdf(ver, org.name))
        if exports.replay_withheld(r.tlp, org):
            pdf_only.append(r)
        else:
            package.add(f"{REPORTS_FOLDER}/{r.name}.replay.html", exports.to_html(ver, org.name))
        db.expunge(ver)
        written += 1
    return written, pdf_only


def _write_records(package: ZipPackage, db: Session, actor: Principal | None, org_id: str) -> _Records:
    """The timeline, the evidence index, and the action and audit logs, each written as it is read."""
    with package.entry("timeline.csv", files.CSV_ENCODING) as out:
        events = files.write_timeline(db, org_id, out)
    with package.entry("evidence-index.csv", files.CSV_ENCODING) as out:
        evidence = files.write_evidence_index(db, actor, org_id, out)
    with package.entry("action-log.csv", files.CSV_ENCODING) as out:
        requests = files.write_action_log(db, org_id, out)
    with package.entry("action-log.json") as out:
        files.write_action_histories(db, org_id, out)
    with package.entry("audit-log.csv", files.CSV_ENCODING) as out:
        entries = files.write_audit_log(db, org_id, out)
    return _Records(events=events, evidence=evidence, action_requests=requests, audit_entries=entries)


def _builder(actor: Principal | None) -> str:
    if actor is None:
        return COMMAND_LINE_BUILDER
    return f"{actor.name} ({actor.email})" if actor.email else actor.name


def _pdf_only_part(pdf_only: Sequence[_Report]) -> list[str]:
    if not pdf_only:
        return []
    return [
        "Reports as PDF only",
        "-------------------",
        "These versions are marked AMBER+STRICT or RED, and the organization doesn't allow standalone",
        "replays of restricted versions, so they come as PDF only:",
        *(f"  {r.label}" for r in pdf_only),
        "",
    ]


def _max_tlp_part(contents: _Contents) -> list[str]:
    if contents.max_tlp is None:
        return []
    heading = f"Reports up to TLP:{contents.max_tlp}"
    left_out = plural(contents.above, "accepted version")
    return [
        heading,
        "-" * len(heading),
        f"reports/ holds only the versions marked TLP:{contents.max_tlp} or below; {left_out} marked above",
        f"it {'was' if contents.above == 1 else 'were'} left out. To share reports more widely, share only the",
        "reports/ folder: the other files cover the whole incident, whatever its markings.",
        "",
    ]


def _readme(org: Organization, builder: str, contents: _Contents) -> bytes:
    """The package's README: the incident, who built it and when, its marking, and what each file is."""
    labels = org.labels()
    head = [
        "BlueMeld close-out package",
        "============================",
        "",
        f"Incident:            {org.name} ({org.slug})",
        f"Built by:            {builder}",
        f"Built at:            {iso(utcnow())}",
        f"BlueMeld version:  {__version__}",
        f"Archived:            {archived_note(contents.archived)}",
        f"Marking:             {f'TLP:{contents.marking}' if contents.marking else 'none'}",
        "",
        handling_note(contents.marking),
        "",
        README_FILES.format(management=labels["management"], intel_cell=labels["intel_cell"]),
    ]
    return "\n".join([*head, *_pdf_only_part(contents.pdf_only), *_max_tlp_part(contents)]).encode()


def _audit_closeout(
    db: Session, actor: Principal | None, org: Organization, counts: CloseoutCounts, *, max_tlp: str | None
) -> None:
    extra = {} if actor else {"org_id": org.id}
    detail = {"max_tlp": max_tlp, **asdict(counts), **extra}
    audit(db, actor, CLOSED_OUT, target_type="organization", target_id=org.id, **detail)


def build_closeout(
    db: Session,
    actor: Principal | None,
    org: Organization,
    out: IO[bytes],
    *,
    max_tlp: str | None = None,
    built_by: str | None = None,
) -> CloseoutCounts:
    """Write the organization's close-out package to `out` as a zip, and audit it; the caller commits.
    A hash mismatch the evidence index finds is audited and committed at once.

    Args:
        db: A session.
        actor: The admin building it, or None for the command line (BlueMeld's own action).
        org: The organization.
        out: Where the zip goes: a file, or a stream that can't seek.
        max_tlp: Leave out versions marked above this (`TLP_LEVELS`); None keeps every version.
        built_by: Who the README says built it, when not the admin or the close-out command (the
            handover, which holds the package).

    Raises:
        PlayerMissingError: Before anything is written, when a version needs its standalone replay
            and the replay player is not built.
    """
    reports, above = _accepted(db, org.id, max_tlp)
    if not exports.player_available() and any(not exports.replay_withheld(r.tlp, org) for r in reports):
        raise PlayerMissingError(exports.PLAYER_MISSING)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        package = ZipPackage(z)
        written, pdf_only = _write_reports(db, package, org, reports)
        records = _write_records(package, db, actor, org.id)
        contents = _Contents(archive_state(db, org), package_marking(db, org.id), pdf_only, above, max_tlp)
        package.add("README.txt", _readme(org, built_by or _builder(actor), contents))
        package.add_sums()
    counts = CloseoutCounts(
        versions=written,
        pdf_only=len(pdf_only),
        above_max_tlp=above,
        events=records.events,
        evidence=records.evidence.items,
        evidence_missing=records.evidence.checks[files.FileCheck.MISSING],
        evidence_unreadable=records.evidence.checks[files.FileCheck.UNREADABLE],
        evidence_hash_mismatch=records.evidence.checks[files.FileCheck.HASH_MISMATCH],
        action_requests=records.action_requests,
        audit_entries=records.audit_entries,
        marking=contents.marking,
        archived_at=contents.archived["archived_at"],
    )
    _audit_closeout(db, actor, org, counts, max_tlp=max_tlp)
    return counts
