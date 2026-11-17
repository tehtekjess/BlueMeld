"""team code on workspaces: the unique prefix on every TTP report key

Revision ID: 0003_team_code
Revises: 0002_device_type
Create Date: 2026-09-29 19:30:00
"""

from __future__ import annotations

import re

import sqlalchemy as sa
from alembic import op

revision = "0003_team_code"
down_revision = "0002_device_type"
branch_labels = None
depends_on = None


def _derive(slug: str, used: set[str]) -> str:
    # the prefix keys used before codes existed ("blue-1" -> BLUE1), made unique per organization
    base = re.sub(r"^[0-9]+", "", re.sub(r"[^A-Z0-9]", "", (slug or "").upper()))
    base = base[:10] if len(base) >= 2 else "TEAM"
    code, n = base, 2
    while code in used:
        suffix = str(n)
        code, n = base[: 10 - len(suffix)] + suffix, n + 1
    used.add(code)
    return code


def upgrade() -> None:
    with op.batch_alter_table("workspaces") as batch_op:
        batch_op.add_column(sa.Column("code", sa.String(length=10), nullable=False, server_default=""))
    conn = op.get_bind()
    used: dict[str, set[str]] = {}
    for ws_id, org_id, slug in conn.execute(
        sa.text("SELECT id, org_id, slug FROM workspaces ORDER BY created_at, id")
    ).fetchall():
        conn.execute(
            sa.text("UPDATE workspaces SET code = :code WHERE id = :id"),
            {"code": _derive(slug, used.setdefault(org_id, set())), "id": ws_id},
        )
    op.create_index("ix_workspaces_org_code", "workspaces", ["org_id", "code"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_workspaces_org_code", table_name="workspaces")
    with op.batch_alter_table("workspaces") as batch_op:
        batch_op.drop_column("code")
