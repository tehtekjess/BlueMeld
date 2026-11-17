"""Where an organization's rows are (`incident/org_rows.py`), which the export, the handover and the purge
go through: every table is tied to the organization or listed as shared or the server's own, so a new
table can't be missed; each table comes before the tables its ties read, so deleting in that order
finds every row; and deleting one organization's rows that way leaves none of them and every row of
another organization. Credentials are listed too (`incident/credentials.py`)."""

from __future__ import annotations

import re
from typing import Final

import pytest
from sqlalchemy import Table, func, or_, select
from sqlalchemy.orm import Session

from bluemeld.incident.credentials import CREDENTIAL_COLUMNS, LEFT_OUT_TABLES
from bluemeld.incident.org_rows import (
    ORG_COLUMN,
    PARENTS,
    SERVER_TABLES,
    SHARED_TABLES,
    count_rows,
    delete_rows,
    is_tied,
    org_tables,
    parents_of,
    untied_tables,
)
from bluemeld.models import METADATA

from helpers import new_board
from small_org import SmallOrg

# A column whose name says it may hold a secret.
CREDENTIAL_NAME: Final = re.compile(r"secret|password|token|verifier|nonce|_key$|hash|url")
# The columns so named that hold none, and why.
NOT_CREDENTIALS: Final = {
    ("agent_messages", "prompt_hash"): "the hash of a coach prompt, to tell runs apart",
    ("evidence", "storage_key"): "where the file is in the store",
    ("env_uploads", "storage_key"): "where the file is in the store",
    ("ttp_report_observables", "field_key"): "the template field an observable fills",
    ("techniques", "url"): "the public ATT&CK page of a technique",
}


@pytest.mark.unit
def test_every_table_is_tied_to_an_organization_or_listed():
    assert untied_tables() == []


@pytest.mark.unit
@pytest.mark.parametrize("name", sorted(SHARED_TABLES | SERVER_TABLES))
def test_a_listed_table_has_no_tie_to_an_organization(name):
    assert not is_tied(METADATA.tables[name])


@pytest.mark.unit
def test_each_table_comes_before_the_tables_its_rows_depend_on():
    order = [t.name for t in org_tables()]

    late = [
        (t, p) for t in order for p in parents_of(METADATA.tables[t]) if p in order and order.index(p) < order.index(t)
    ]

    assert late == []


@pytest.mark.unit
def test_every_column_named_as_a_secret_is_left_out_of_a_copy():
    named = {(t.name, c.name) for t in METADATA.tables.values() for c in t.columns if CREDENTIAL_NAME.search(c.name)}

    unlisted = {
        (t, c)
        for t, c in named
        if t not in LEFT_OUT_TABLES and c not in CREDENTIAL_COLUMNS.get(t, ()) and (t, c) not in NOT_CREDENTIALS
    }

    assert unlisted == set()


@pytest.mark.unit
def test_every_credential_column_listed_exists():
    missing = [(t, c) for t, cs in CREDENTIAL_COLUMNS.items() for c in cs if c not in METADATA.tables[t].c]

    assert missing == []


def _ids_of(db: Session, org_id: str) -> dict[str, set[str]]:
    """The organization's ids for each column that ties a row to it, taken before anything is deleted."""
    ids = {column: set(db.scalars(parent(org_id)).all()) for column, parent in PARENTS.items()}
    return {**ids, ORG_COLUMN: {org_id}}


def _rows_naming(db: Session, table: Table, ids: dict[str, set[str]]) -> int:
    """How many rows of the whole table hold one of `ids` in a tie column, read from the ids themselves,
    not through parents that may already be gone."""
    named = [table.c[column].in_(values) for column, values in ids.items() if column in table.c and values]
    if table.name == "organizations":
        named.append(table.c.id.in_(ids[ORG_COLUMN]))
    if table.name == "investigation_links":
        named += [table.c.from_id.in_(ids["investigation_id"]), table.c.to_id.in_(ids["investigation_id"])]
    if not named:
        return 0
    return int(db.scalar(select(func.count()).select_from(table).where(or_(*named))) or 0)


def _totals(db: Session) -> dict[str, int]:
    return {t.name: int(db.scalar(select(func.count()).select_from(t)) or 0) for t in METADATA.tables.values()}


def test_deleting_an_organizations_rows_in_order_leaves_none_and_spares_another(app, demo, db):
    other = SmallOrg(app, db)
    new_board(other.lead, other.ws_id)
    demo_id = demo["org"].id
    demo_ids = _ids_of(db, demo_id)
    demo_rows = {t.name: count_rows(db, t, demo_id) for t in org_tables()}
    totals = _totals(db)
    assert demo_rows["evidence"] > 0 and demo_rows["audit_log"] > 0

    deleted = {t.name: delete_rows(db, t, demo_id) for t in org_tables()}
    db.commit()

    assert deleted == demo_rows
    assert {t.name: n for t in METADATA.tables.values() if (n := _rows_naming(db, t, demo_ids))} == {}
    assert _totals(db) == {name: n - demo_rows.get(name, 0) for name, n in totals.items()}
