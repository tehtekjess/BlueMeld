"""A workspace's counters (the next board number, the next TTP report number), taken atomically, so
two requests that number something in one workspace at the same instant never get the same number.

The counter is read and moved by one UPDATE … RETURNING. The UPDATE locks the workspace's row (on
SQLite, the database) until the caller's transaction ends, so a second request waits and then reads
the number the first left. Reading the counter from a loaded `Workspace` and writing it back at flush
time let both requests read the same value.
"""

from __future__ import annotations

from sqlalchemy import func, update
from sqlalchemy.orm import InstrumentedAttribute, Session

from .models import Workspace


def take_number(db: Session, ws: Workspace, counter: InstrumentedAttribute[int]) -> int:
    """Take the workspace's next number from `counter` and move it on by one.

    Args:
        db: The request's session; the number is the caller's once it commits.
        ws: The workspace.
        counter: `Workspace.next_number` (boards) or `Workspace.next_ttp_number` (TTP reports).

    Returns:
        The number taken (the first is 1).
    """
    moved = db.execute(
        update(Workspace)
        .where(Workspace.id == ws.id)
        .values({counter: func.coalesce(counter, 1) + 1})
        .returning(counter)
        .execution_options(synchronize_session=False)
    ).scalar_one()
    db.expire(ws, [counter.key])  # the loaded value is stale now
    return int(moved) - 1
