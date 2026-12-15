"""Where an organization's rows are, in every table: the organization export and the customer's
handover read them through this module, and the purge deletes them through it (docs/user-guide.md).

A row is the organization's when any column that ties it to the organization says so: its own
`org_id`, or a parent's id (`workspace_id`, `investigation_id`, `ttp_report_id`, ...) that is one of
the organization's. Every tie is a subquery, never a list of ids loaded first, so it scales with the
organization and can delete as well as read. A table no organization's rows are in is listed
instead (`SHARED_TABLES`, `SERVER_TABLES`); `untied_tables` names any other table, and a test holds
that to none, so a table added later is never missed.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from graphlib import TopologicalSorter
from typing import Final

from sqlalchemy import ColumnElement, Select, Table, delete, false, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql import visitors

from ..models import METADATA

# The ATT&CK catalog, which every organization on the server shares.
SHARED_TABLES: Final = frozenset({"techniques", "tactics"})
# The server's own state, tied to no organization: sign-ins in progress, and the first-run setup's code.
SERVER_TABLES: Final = frozenset({"oidc_states", "setup_windows"})

# The column a table's own rows name their organization by.
ORG_COLUMN: Final = "org_id"

ParentIds = Callable[[str], Select[tuple[str]]]


def _of_org(name: str) -> ParentIds:
    """The ids of the organization's rows of table `name`, which has an `org_id`."""
    t = METADATA.tables[name]
    return lambda org_id: select(t.c.id).where(t.c.org_id == org_id)


def _of_teams(name: str) -> ParentIds:
    """The ids of the rows of table `name` in the organization's workspaces."""
    t, ws = METADATA.tables[name], METADATA.tables["workspaces"]
    return lambda org_id: select(t.c.id).where(t.c.workspace_id.in_(select(ws.c.id).where(ws.c.org_id == org_id)))


# Each column that holds a parent's id, and that parent's ids in an organization.
PARENTS: Final[Mapping[str, ParentIds]] = {
    "workspace_id": _of_org("workspaces"),
    "investigation_id": _of_org("investigations"),
    "ttp_report_id": _of_org("ttp_reports"),
    "version_id": _of_org("versions"),
    "threat_actor_id": _of_org("threat_actors"),
    "release_id": _of_org("cop_releases"),
    "bulletin_id": _of_org("bulletins"),
    "webhook_id": _of_org("webhooks"),
    "cop_system_id": _of_org("cop_systems"),
    "requirement_id": _of_org("requirements"),
    "user_id": _of_org("users"),
    "api_client_id": _of_org("api_clients"),
    "system_id": _of_teams("systems"),
    "observable_id": _of_teams("observables"),
}
# Ties no column name gives: the organization itself, and a link between two of its boards.
SPECIAL_TIES: Final[Mapping[str, Callable[[Table, str], ColumnElement[bool]]]] = {
    "organizations": lambda t, org_id: t.c.id == org_id,
    "investigation_links": lambda t, org_id: or_(
        t.c.from_id.in_(PARENTS["investigation_id"](org_id)), t.c.to_id.in_(PARENTS["investigation_id"](org_id))
    ),
}


def _ties(table: Table, org_id: str) -> list[ColumnElement[bool]]:
    ties: list[ColumnElement[bool]] = []
    if table.name in SPECIAL_TIES:
        ties.append(SPECIAL_TIES[table.name](table, org_id))
    if ORG_COLUMN in table.c:
        ties.append(table.c[ORG_COLUMN] == org_id)
    ties += [table.c[column].in_(parent(org_id)) for column, parent in PARENTS.items() if column in table.c]
    return ties


def is_tied(table: Table) -> bool:
    """Whether an organization's rows can be in the table (a column ties it to one)."""
    return bool(_ties(table, ""))


def org_clause(table: Table, org_id: str) -> ColumnElement[bool]:
    """The condition that picks the organization's rows out of `table`; nothing for a table no
    organization's rows are in."""
    ties = _ties(table, org_id)
    return or_(*ties) if ties else false()


def parents_of(table: Table) -> set[str]:
    """The tables `table`'s rows depend on: those its foreign keys refer to, and those its ties read."""
    reads = {fk.column.table.name for fk in table.foreign_keys}
    for tie in _ties(table, ""):
        reads |= {node.name for node in visitors.iterate(tie) if isinstance(node, Table)}
    return reads - {table.name}


def org_tables() -> list[Table]:
    """Every table an organization's rows can be in, children before their parents: the order to
    delete them in, so each table's ties still find their parents when its turn comes."""
    order = TopologicalSorter({name: parents_of(t) for name, t in METADATA.tables.items()}).static_order()
    return [METADATA.tables[name] for name in reversed(list(order)) if is_tied(METADATA.tables[name])]


def untied_tables() -> list[str]:
    """The tables neither tied to an organization nor listed as shared or the server's own: a table
    added without a tie the organization's rows can be found by."""
    listed = SHARED_TABLES | SERVER_TABLES
    return sorted(name for name, t in METADATA.tables.items() if name not in listed and not is_tied(t))


def rows_of(table: Table, org_id: str) -> Select[tuple[object, ...]]:
    """A select of the organization's rows of `table`, every column."""
    return select(table).where(org_clause(table, org_id))


def count_rows(db: Session, table: Table, org_id: str) -> int:
    """How many of the table's rows are the organization's."""
    return int(db.scalar(select(func.count()).select_from(table).where(org_clause(table, org_id))) or 0)


def delete_rows(db: Session, table: Table, org_id: str) -> int:
    """Delete the organization's rows of `table`; returns how many. Delete tables in `org_tables`
    order, children first, or a child whose tie runs through a deleted parent is no longer found."""
    deleted = db.execute(delete(table).where(org_clause(table, org_id)))
    return int(deleted.rowcount)  # type: ignore[attr-defined]  # a DELETE's result is a CursorResult
