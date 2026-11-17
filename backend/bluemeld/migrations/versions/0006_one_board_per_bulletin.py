"""one board per bulletin and workspace: a unique index on investigations (workspace_id, bulletin_id)

Two people starting a board from the same bulletin at the same instant could each create one. The
index makes the database refuse the second board, and the route then returns the first.

Existing duplicates (from that race, or from the create route's `bulletin_id`) keep one link to
the bulletin: on the board that starting from the bulletin already opened, the lowest-numbered one
not merged away (else the lowest-numbered). The others keep their cards and their "bulletin"
origin, but no longer point at the bulletin (`bulletin_id` is cleared). A downgrade drops the
index; the cleared links stay cleared.

Boards without a bulletin have a NULL `bulletin_id`, which SQLite and PostgreSQL both leave out of
a unique index.

Revision ID: 0006_one_board_per_bulletin
Revises: 0005_custom_types
Create Date: 2026-10-03 16:10:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision = "0006_one_board_per_bulletin"
down_revision = "0005_custom_types"
branch_labels = None
depends_on = None

INDEX = "ix_investigations_workspace_bulletin"
MERGED = "merged"
# Every board of a (workspace, bulletin) pair that has more than one, in board-number order.
DUPLICATES = sa.text(
    "SELECT i.id, i.workspace_id, i.bulletin_id, i.status FROM investigations i "
    "JOIN (SELECT workspace_id, bulletin_id FROM investigations WHERE bulletin_id IS NOT NULL "
    "GROUP BY workspace_id, bulletin_id HAVING COUNT(*) > 1) d "
    "ON d.workspace_id = i.workspace_id AND d.bulletin_id = i.bulletin_id "
    "ORDER BY i.workspace_id, i.bulletin_id, i.number"
)
CLEAR_LINK = sa.text("UPDATE investigations SET bulletin_id = NULL WHERE id = :id")


def _links_to_clear(boards: Sequence[tuple[str, str, str, str]]) -> list[str]:
    """All but one board of each (workspace, bulletin) pair: the one kept is the first not merged
    away, else the first. `boards` are (id, workspace_id, bulletin_id, status) in number order."""
    pairs: dict[tuple[str, str], list[tuple[str, str]]] = {}
    for inv_id, ws_id, bulletin_id, status in boards:
        pairs.setdefault((ws_id, bulletin_id), []).append((inv_id, status))
    clear: list[str] = []
    for started in pairs.values():
        keep = next((inv_id for inv_id, status in started if status != MERGED), started[0][0])
        clear.extend(inv_id for inv_id, _ in started if inv_id != keep)
    return clear


def upgrade() -> None:
    conn = op.get_bind()
    boards = [(r.id, r.workspace_id, r.bulletin_id, r.status) for r in conn.execute(DUPLICATES)]
    for inv_id in _links_to_clear(boards):
        conn.execute(CLEAR_LINK, {"id": inv_id})
    op.create_index(INDEX, "investigations", ["workspace_id", "bulletin_id"], unique=True)


def downgrade() -> None:
    op.drop_index(INDEX, table_name="investigations")
