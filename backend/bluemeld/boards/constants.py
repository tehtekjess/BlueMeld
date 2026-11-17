"""Rule parameters that several of the boards modules share, kept here so that none of them has to
import another only for a number."""

from __future__ import annotations

from typing import Final

# The most observables one event names: an event suggestion keeps the first this many, in reading
# order (`suggestions`), and Add findings refuses a saved event with more (`findings`).
MAX_EVENT_VALUES: Final = 100
# The longest query a query card or a check records (Add findings, Log a check), and the longest platform
# either names.
QUERY_MAX_CHARS: Final = 20_000
PLATFORM_MAX_CHARS: Final = 120
