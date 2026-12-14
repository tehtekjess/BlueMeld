"""The first-run setup at start (SPEC 7, "First-run setup"): while the server has no organization,
each start makes a new setup code, replacing the last, and writes it to the log with the setup's
address, so `docker compose logs app` shows it.

The line has a handler of its own. The image runs uvicorn, which sets up only its own loggers: a
record from any other logger finds no handler, and Python's last resort shows warnings and worse, so
an INFO line would be lost. This one is always written to standard error, as uvicorn's own lines
are, whatever else is configured, because the operator can't set BlueMeld up without it.
"""

from __future__ import annotations

import logging
import sys
from typing import Final

from ..db import new_session
from .codes import issue_code, setup_message, setup_open

SETUP_LOGGER: Final = "bluemeld.setup"
SETUP_LINE_FORMAT: Final = "%(levelname)s:     %(message)s"


class _StandardError(logging.Handler):
    """Writes each record to standard error as it is when the record comes, not as it was when the
    handler was made, so a stream swapped meanwhile (a test's capture) is the one written to."""

    def emit(self, record: logging.LogRecord) -> None:
        try:
            sys.stderr.write(self.format(record) + "\n")
            sys.stderr.flush()
        except (OSError, ValueError):  # a closed or broken stream: logging's own report of it
            self.handleError(record)


def _setup_log() -> logging.Logger:
    """The setup's logger, given its handler the first time."""
    logger = logging.getLogger(SETUP_LOGGER)
    if not logger.handlers:
        handler = _StandardError()
        handler.setFormatter(logging.Formatter(SETUP_LINE_FORMAT))
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False  # written once, here, whatever the root logger has
    return logger


def offer_setup() -> str | None:
    """At start, while the server has no organization: make a new setup code (the one before it
    stops working) and write it to the log. The setup code is a secret meant for the log: it works
    once, only until the first organization is made, and for a day at most.

    Returns:
        The new code, or None when the server has an organization and needs none.
    """
    db = new_session()
    try:
        if not setup_open(db):
            return None
        code = issue_code(db)
        db.commit()
    finally:
        db.close()
    _setup_log().info(setup_message(code))
    return code
