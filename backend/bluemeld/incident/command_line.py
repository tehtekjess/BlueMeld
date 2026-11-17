"""What the operator's commands share (`commands.py` registers them): how a command is described,
refusing it with a reason, finding its organization, reading a secret or a file, and standard output.

A command that makes a file (a kit, a package, a zip) writes it to standard output, as `pg_dump`
does, and its messages to standard error, so `docker compose exec -T app bluemeld close-out --org
acme > closeout.zip` saves the file on the host. A command that makes no file prints its report.
"""

from __future__ import annotations

import argparse
import csv
import getpass
import sys
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import BinaryIO, Final, NoReturn

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Organization
from ..core.request_errors import value_error_detail

# The exit status of a command refused for a reason it explains (argparse uses 2 for bad usage).
EXIT_REFUSED: Final = 1
# A secret flag given this value reads the secret from standard input, so it stays out of shell history.
FROM_STDIN: Final = "-"
# Windows PowerShell may start what it pipes with a byte-order mark.
BOM: Final = "﻿"


@dataclass(frozen=True)
class OperatorCommand:
    """One subcommand: its help line, the arguments it adds to its parser, and what runs it."""

    help: str
    arguments: Callable[[argparse.ArgumentParser], None]
    run: Callable[[Session, argparse.Namespace], None]


def refuse(command: str, message: str) -> NoReturn:
    """Stop the command: say why on stderr and exit with a failure status."""
    print(f"bluemeld {command}: {message}", file=sys.stderr)
    raise SystemExit(EXIT_REFUSED)


def refusal(e: Exception) -> str:
    """A refused change's sentence (a `StateError`'s, say) as the end of a command's message: lower
    case, with a full stop."""
    sentence = str(e)
    return f"{sentence[:1].lower()}{sentence[1:]}."


@contextmanager
def refusing(command: str, flag: str) -> Iterator[None]:
    """Refuse the command, naming the flag it came from, for what the step inside refuses: an HTTP
    error's detail, a ValueError's sentence (`value_error_detail`), or a CSV file the csv module
    can't read, worded as the API words it."""
    try:
        yield
    except HTTPException as exc:
        refuse(command, f"{exc.detail} ({flag}).")
    except ValueError as exc:
        refuse(command, f"{value_error_detail(exc)} ({flag}).")
    except csv.Error as exc:
        refuse(command, f"The file could not be read as CSV: {exc} ({flag}).")


def org_argument(parser: argparse.ArgumentParser) -> None:
    """Add the `--org` flag a command that works on one organization takes: its slug."""
    parser.add_argument("--org", required=True, help="the organization's slug")


def org_by_slug(db: Session, command: str, slug: str) -> Organization:
    """The organization with `slug`; the command is refused when there is none."""
    org = db.scalar(select(Organization).where(Organization.slug == slug))
    if org is None:
        refuse(command, f"there is no organization with the slug {slug}.")
    return org


def secret_value(command: str, flag: str, value: str) -> str:
    """A secret flag's value. `-` reads it from standard input instead: the first line, without its
    line ending or a byte-order mark, or, from a terminal, typed without being shown. The command is
    refused when nothing comes."""
    if value != FROM_STDIN:
        return value
    if sys.stdin.isatty():
        secret = getpass.getpass(f"{flag.lstrip('-').replace('-', ' ').capitalize()}: ")
    else:
        secret = sys.stdin.readline().rstrip("\r\n").lstrip(BOM)
    if not secret:
        refuse(command, f"nothing came on standard input ({flag} -).")
    return secret


def read_file(command: str, flag: str, path: str) -> bytes:
    """The file a flag names; the command is refused when it can't be read."""
    try:
        with open(path, "rb") as f:
            return f.read()
    except OSError as exc:
        refuse(command, f"{path} can't be read: {exc.strerror} ({flag}).")


def binary_stdout() -> BinaryIO:
    """Standard output as bytes, for what a command makes."""
    return sys.stdout.buffer
