"""seeded defaults: the starter content each organization was given, so it is given only once

Every start-up gave each organization the starter content it lacked: a seed TTP template it had
deleted came back, and so did a question bank, data-source catalog or canned-question list it had
emptied. `seeded_defaults` now records what an organization was given (`question_bank`,
`template:T1566`, ...), and start-up gives only what is not recorded.

Every existing organization was given all of it, at its creation and again at every start, so all
of it is recorded for each one: the four catalogs and the seed templates `seed/ttp_templates.json`
held at this revision (listed here, so a template a later release adds still reaches them). A
downgrade drops the table, and start-up then gives back what was deleted, as before.

Revision ID: 0008_seeded_defaults
Revises: 0007_retired_stages
Create Date: 2026-10-04 15:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0008_seeded_defaults"
down_revision = "0007_retired_stages"
branch_labels = None
depends_on = None

CATALOGS: Final = ("question_bank", "data_sources", "action_types", "canned_questions")
# The templates in seed/ttp_templates.json at this revision ("base" is the base template).
SEED_TEMPLATES: Final = (
    "base",
    "T1003.001",
    "T1018",
    "T1021.001",
    "T1021.002",
    "T1021.006",
    "T1041",
    "T1048",
    "T1053.005",
    "T1059.001",
    "T1059.003",
    "T1071.001",
    "T1071.004",
    "T1078",
    "T1082",
    "T1087.002",
    "T1090",
    "T1105",
    "T1110.001",
    "T1110.003",
    "T1133",
    "T1190",
    "T1204.002",
    "T1486",
    "T1543.003",
    "T1547.001",
    "T1558.003",
    "T1560.001",
    "T1566",
    "T1566.001",
    "T1566.002",
    "T1566.003",
    "T1567.002",
    "T1573",
)


def upgrade() -> None:
    seeded = op.create_table(
        "seeded_defaults",
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("item", sa.String(length=60), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_seeded_defaults_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("org_id", "item", name=op.f("pk_seeded_defaults")),
    )
    orgs = sa.table("organizations", sa.column("id", sa.String()))
    for item in (*CATALOGS, *(f"template:{key}" for key in SEED_TEMPLATES)):
        op.execute(seeded.insert().from_select(["org_id", "item"], sa.select(orgs.c.id, sa.literal(item, sa.String()))))


def downgrade() -> None:
    op.drop_table("seeded_defaults")
