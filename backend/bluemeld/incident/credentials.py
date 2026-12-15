"""What a copy of an organization's data leaves out: its credentials (SPEC 4.17). The organization
export and the customer's handover drop these tables and columns, and `bluemeld scrub-sql` removes the
same ones from a copy of the database (`scripts/handover_dump.sh`), from this one list, so the two
kinds of copy can't drift apart."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final

from sqlalchemy import Delete, Update, delete, update
from sqlalchemy.dialects import postgresql

from ..models import METADATA

# Tables a copy never holds: sessions and service accounts' tokens (credentials), sign-ins in progress
# (their PKCE verifiers), the job queue (an organization's jobs are the server's work in progress, a
# webhook to send, a diagram to read, not the incident's record, and a restored copy must not run them
# again), people's profile pictures (SPEC 4.26): photos of whoever worked the incident are theirs,
# not part of its record, and the first-run setup's code (a credential's hash; empty anyway once the
# server has an organization).
LEFT_OUT_TABLES: Final = ("auth_sessions", "oidc_states", "jobs", "user_pictures", "setup_windows")
# Columns that are credentials: a password's hash, a service account's secret's hash, a webhook's
# signing secret and URL (a Slack or Teams URL lets whoever holds it post to the channel), and a
# delivery's last error, which may quote what the delivery was sent to.
CREDENTIAL_COLUMNS: Final[Mapping[str, tuple[str, ...]]] = {
    "users": ("password_hash",),
    "api_clients": ("secret_hash",),
    "webhooks": ("secret", "url"),
    "webhook_deliveries": ("last_error",),
}
# Rows a scrubbed database turns off, because what they sign in or deliver with is gone.
TURNED_OFF: Final = ("api_clients", "webhooks")
ACTIVE_COLUMN: Final = "active"
# A scrubbed database can't sign anyone in through the firm's identity provider, so it turns local
# accounts back on: its people sign in with the passwords `bluemeld reset-password` sets.
LOCAL_ACCOUNTS_COLUMN: Final = "local_accounts"


def without_credentials(table: str, row: Mapping[str, Any]) -> dict[str, Any]:
    """A row of `table` as a copy holds it: without its credential columns."""
    dropped = CREDENTIAL_COLUMNS.get(table, ())
    return {k: v for k, v in row.items() if k not in dropped}


def scrub_statements() -> list[Delete | Update]:
    """The statements that remove every credential from a database: they empty `LEFT_OUT_TABLES`,
    clear `CREDENTIAL_COLUMNS` (null where a column allows it, else empty), and turn off the service
    accounts and webhooks whose secrets are gone. They also turn local accounts on, so the copy's
    people can sign in with a password once one is set."""
    statements: list[Delete | Update] = [delete(METADATA.tables[name]) for name in LEFT_OUT_TABLES]
    for name, columns in CREDENTIAL_COLUMNS.items():
        table = METADATA.tables[name]
        cleared: dict[str, object] = {c: None if table.c[c].nullable else "" for c in columns}
        if name in TURNED_OFF:
            cleared[ACTIVE_COLUMN] = False
        statements.append(update(table).values(cleared))
    statements.append(update(METADATA.tables["organizations"]).values({LOCAL_ACCOUNTS_COLUMN: True}))
    return statements


def scrub_sql() -> str:
    """`scrub_statements` as PostgreSQL that `psql` runs in one transaction."""
    dialect = postgresql.dialect()  # type: ignore[no-untyped-call]  # SQLAlchemy's dialect constructors are untyped
    lines = [str(s.compile(dialect=dialect, compile_kwargs={"literal_binds": True})) + ";" for s in scrub_statements()]
    header = "-- BlueMeld: remove every credential from this copy of the database (bluemeld scrub-sql)."
    return "\n".join([header, "BEGIN;", *lines, "COMMIT;", ""])
