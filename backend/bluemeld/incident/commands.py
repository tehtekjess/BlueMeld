"""The operator's commands for an incident deployment (docs/user-guide.md), which `cli.py` adds to its
own. Each part of the work keeps its commands in a module of its own; this gathers them.
`command_line.py` holds what they share."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

from . import archive_commands, closeout_commands, handover_commands, purge_commands, setup_commands
from .command_line import OperatorCommand

COMMANDS: Final[Mapping[str, OperatorCommand]] = {
    **setup_commands.COMMANDS,
    **archive_commands.COMMANDS,
    **closeout_commands.COMMANDS,
    **handover_commands.COMMANDS,
    **purge_commands.COMMANDS,
}
