"""What the coach shares when it asks a model, on a board (`coach.py`) and on a team's plan (`plan_coach.py`,
`plan_coach_job.py`, `plan_context.py`): the longest question it takes, the message that asks for a second answer
naming the rules the first broke, and the error an empty answer is logged with."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from .guard import GuardHit
from .redaction import Redactor

# The longest question a person asks the coach: a board's is cut to it, a plan's refused past it.
MAX_QUESTION_CHARS: Final = 4000
# The most broken rules the message asking for a second answer names.
MAX_BROKEN_RULES_NAMED: Final = 6
EMPTY_ANSWER: Final = "the model's answer was empty"


def broken_rules(hits: Sequence[GuardHit], red: Redactor) -> str:
    """The message that asks the model for a second answer, naming the rules its first broke (at most
    `MAX_BROKEN_RULES_NAMED`) with what broke each. The guard read the answer with personal data put back, so what a
    hit quotes is redacted again, as everything else sent to the model is: the same value gets the same token."""
    named = "; ".join(f"{h['rule']} ({red.redact(h['match'])})" for h in hits[:MAX_BROKEN_RULES_NAMED])
    return f"Your previous answer broke these rules: {named}. Answer again without breaking them."
