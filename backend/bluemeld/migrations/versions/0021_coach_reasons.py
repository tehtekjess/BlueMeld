"""coach reasons and the question bank's new kinds: why the offline coach asked, and the gap and step questions

`agent_messages.reasons` keeps, for a run the question bank answered, why it asked each question (SPEC 5): the
words of the question, a gap on the board, the hunt's next step. Earlier runs have none.

The offline coach now also asks about what is missing on a board ("gap: event without evidence", ...), the hunt's
next step ("step: collect", ...) and scope. A new organization's bank has questions for these kinds; each
organization made before is given the default questions of each of these kinds it has none of, so its coach can
ask them. Its own questions, and any kind it already has, are left as they are. The wording is copied here as it
was when this ran. The downgrade removes the column and leaves the questions: they are ordinary bank rows.

The column is added in place: a JSON column, nullable with no default (see 0014_action_authority).

Revision ID: 0021_coach_reasons
Revises: 0020_coach_allowance
Create Date: 2026-11-13 18:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0021_coach_reasons"
down_revision = "0020_coach_allowance"
branch_labels = None
depends_on = None

# (kind, question), as the seeded bank had them when this migration was written.
NEW_QUESTIONS: Final[list[tuple[str, str]]] = [
    ("gap: event without evidence", "Which record shows {event} at {time}? It has no evidence yet."),
    ("gap: event without evidence", "Which record shows {event}? It has no evidence yet."),
    ("gap: event without time", "When did {event} happen, and which record sets that time?"),
    ("gap: event without host or account", "Which host or account was involved in {event}?"),
    (
        "gap: host without a role",
        "What is {host} for? Its role on the Environment page tells you what normal looks like for it.",
    ),
    (
        "gap: check not run",
        "You couldn't check {data_source}. Which other source in the data-source catalog could answer the same question?",
    ),
    (
        "gap: no hypothesis",
        "What do you think is happening, in one sentence? Record it as your hypothesis, with what would prove you wrong.",
    ),
    ("gap: report items open", "{report} still has {count} open template items. Which can your evidence close?"),
    (
        "gap: no management summary",
        "How would you tell a manager what happened, in three plain sentences? The management summary is still empty.",
    ),
    (
        "step: collect",
        "What raw record backs what you have so far? Paste or attach it, so the board has evidence to build on.",
    ),
    ("step: collect", "Where would the first sign of this show up, and which data source holds it?"),
    (
        "step: tag",
        "Which hosts, accounts and addresses in your evidence matter here? Tag them so the board can link them.",
    ),
    ("step: timeline", "What happened first, and what happened next? Put the first events on the timeline with times."),
    ("step: report", "Which behaviour does your evidence support best so far? Draft a TTP report for it."),
    ("step: submit", "What is still open on {report}, and which of it can your evidence close?"),
    ("scope", "Has any other host talked to {ip}? Which data source would show all of them?"),
    (
        "scope",
        "Which other hosts or accounts show the same activity, and over what period? Which source covers them all?",
    ),
]
ORGANIZATIONS: Final = sa.table("organizations", sa.column("id", sa.String))
BANK: Final = sa.table(
    "question_bank",
    sa.column("org_id", sa.String),
    sa.column("trigger_kind", sa.String),
    sa.column("question", sa.Text),
    sa.column("tags", sa.JSON),
    sa.column("enabled", sa.Boolean),
)


def upgrade() -> None:
    op.add_column(
        "agent_messages",
        sa.Column(
            "reasons", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=True
        ),
    )
    bind = op.get_bind()
    kinds = {kind for kind, _ in NEW_QUESTIONS}
    for (org_id,) in bind.execute(sa.select(ORGANIZATIONS.c.id)).all():
        has = {
            str(k).strip().lower()
            for (k,) in bind.execute(sa.select(BANK.c.trigger_kind).where(BANK.c.org_id == org_id)).all()
        }
        if not has:  # a bank the Intel cell emptied stays empty (DEV.md: seeded catalogs)
            continue
        rows = [
            {"org_id": org_id, "trigger_kind": kind, "question": q, "tags": [], "enabled": True}
            for kind, q in NEW_QUESTIONS
            if kind in kinds - has
        ]
        if rows:
            bind.execute(sa.insert(BANK), rows)


def downgrade() -> None:
    op.drop_column("agent_messages", "reasons")
