"""The command line: parse the options, select the steps, run them and report."""

from __future__ import annotations

import argparse
import sys
import time
from collections.abc import Iterable, Sequence
from dataclasses import replace
from pathlib import Path

from .config import load_config
from .model import (
    EXIT_INTERRUPTED,
    EXIT_OK,
    EXIT_USAGE,
    Config,
    ConfigError,
    Profile,
    SelectionError,
    Step,
)
from .report import ConsoleListener, describe, exit_code, summary_text, write_json, write_junit
from .runner import RunOptions, run_pipeline, terminate_all
from .selection import Selection, changed_files, expand_items, select_steps, triggered_steps
from .tools import resolve_tools

DEFAULT_CONFIG = Path(__file__).resolve().parents[2] / "check.toml"
EPILOG = """\
examples:
  check.py                      run the default profile (every enabled step)
  check.py quick                format, lint, types and unit tests
  check.py merge                before merging into dev: full, plus the release steps the branch needs
  check.py lint types -j 4      two stages, four steps at a time
  check.py --only web-lint      one step
  check.py --changed            only steps whose files changed since the last commit
  check.py --fix static         apply formatters and auto-fixes, then re-check
  check.py --list               every profile, stage and step
"""


def build_parser() -> argparse.ArgumentParser:
    """The argument parser (kept separate so tests can inspect it)."""
    parser = argparse.ArgumentParser(
        prog="check.py",
        description="Run the project's static checks and tests like the CI pipeline does.",
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "targets", nargs="*", help="profiles, stages or steps to run; a profile alone runs as that profile"
    )
    _add_selection_options(parser)
    _add_run_options(parser)
    _add_output_options(parser)
    return parser


def _add_selection_options(parser: argparse.ArgumentParser) -> None:
    group = parser.add_argument_group("what to run")
    group.add_argument("-c", "--config", type=Path, default=DEFAULT_CONFIG, help="check.toml to use")
    group.add_argument("-p", "--profile", help="profile to run (default: from check.toml)")
    group.add_argument(
        "--only",
        action="append",
        default=[],
        metavar="NAMES",
        help="comma-separated profiles, stages or steps; overrides targets",
    )
    group.add_argument(
        "--skip",
        action="append",
        default=[],
        metavar="NAMES",
        help="comma-separated stages or steps to leave out",
    )
    group.add_argument(
        "--changed",
        nargs="?",
        const="",
        metavar="BASE",
        help="only steps whose paths changed (since BASE, e.g. origin/main; default: uncommitted)",
    )
    group.add_argument("--no-needs", action="store_true", help="do not add the steps the selected steps need")
    group.add_argument(
        "--advisory",
        action="append",
        default=[],
        metavar="NAMES",
        help="report these steps' failures as warnings",
    )


def _add_run_options(parser: argparse.ArgumentParser) -> None:
    group = parser.add_argument_group("how to run")
    group.add_argument(
        "--fix",
        action="store_true",
        help="run each step's fix command (formatters, auto-fixes) where it has one",
    )
    group.add_argument("-j", "--jobs", type=int, help="steps to run at once within a stage")
    fail = group.add_mutually_exclusive_group()
    fail.add_argument(
        "--fail-fast",
        dest="fail_fast",
        action="store_true",
        default=None,
        help="stop after the first failing stage",
    )
    fail.add_argument(
        "--keep-going",
        dest="fail_fast",
        action="store_false",
        help="run every stage even after failures",
    )
    group.add_argument("--timeout", type=float, help="seconds a step may take when it sets no timeout")
    group.add_argument("--dry-run", action="store_true", help="show the commands without running them")


def _add_output_options(parser: argparse.ArgumentParser) -> None:
    group = parser.add_argument_group("output")
    group.add_argument("-l", "--list", action="store_true", help="list profiles, stages and steps, then exit")
    group.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        help="stream every step's output (runs one step at a time)",
    )
    group.add_argument("--log-dir", type=Path, help="where step logs go (default: from check.toml)")
    group.add_argument("--report", type=Path, help="JSON report path (default: from check.toml)")
    group.add_argument("--junit", type=Path, help="also write a JUnit XML report here")


def main(argv: Sequence[str] | None = None) -> int:
    """Run the pipeline and return the process exit code."""
    _use_utf8_console()
    args = build_parser().parse_args(argv)
    try:
        return _run(args)
    except (ConfigError, SelectionError) as exc:
        print(f"check: error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    except KeyboardInterrupt:
        terminate_all()
        print("\ncheck: interrupted", file=sys.stderr)
        return EXIT_INTERRUPTED


def _run(args: argparse.Namespace) -> int:
    config = load_config(args.config)
    if args.list:
        print(describe(config), end="")
        return EXIT_OK
    args = _as_profile(config, args)
    profile = _profile(config, args.profile)
    steps = _selected_steps(config, profile, args)
    if not steps:
        print("check: nothing to run")
        return EXIT_OK
    options = _options(config, profile, args)
    print(f"check: {len(steps)} step(s), profile '{profile.name}', {options.jobs} at a time\n")
    started = time.monotonic()
    listener = ConsoleListener(sys.stdout, tail_lines=config.settings.tail_lines, root=config.root)
    results = run_pipeline(steps, options, listener=listener)
    print(summary_text(results, time.monotonic() - started), end="")
    write_json(
        results,
        args.report or config.root / config.settings.report,
        profile=profile.name,
        root=config.root,
    )
    if args.junit:
        write_junit(results, args.junit, tail_lines=config.settings.tail_lines)
    return exit_code(results)


def _as_profile(config: Config, args: argparse.Namespace) -> argparse.Namespace:
    """A lone target that names a profile (`check.py merge`) runs as that profile, so its
    `when_changed` steps and advisory list apply as they do with `-p`."""
    if args.profile is None and len(args.targets) == 1 and args.targets[0] in config.profiles:
        return argparse.Namespace(**{**vars(args), "profile": args.targets[0], "targets": []})
    return args


def _profile(config: Config, name: str | None) -> Profile:
    chosen = name or config.settings.default_profile
    if chosen not in config.profiles:
        raise SelectionError(f"no profile called '{chosen}' (profiles: {', '.join(config.profiles)})")
    return config.profiles[chosen]


def _selected_steps(config: Config, profile: Profile, args: argparse.Namespace) -> list[Step]:
    selection = Selection(
        profile=profile.name,
        targets=tuple(args.targets),
        only=_names(args.only),
        skip=_names(args.skip),
        changed=None if args.changed is None else changed_files(config.root, args.changed or None),
        with_needs=not args.no_needs,
        branch_changes=_branch_changes(config, profile, args),
    )
    steps = select_steps(config, selection)
    advisory = expand_items(config, (*profile.advisory, *_names(args.advisory)))
    return [replace(s, required=False) if s.name in advisory else s for s in steps]


def _branch_changes(config: Config, profile: Profile, args: argparse.Namespace) -> tuple[str, ...] | None:
    """What the branch changed since the profile's `changed_since`, when the profile has
    `when_changed` steps and is run as a whole; the steps that join, and those left out, are
    printed."""
    if not profile.when_changed or not profile.changed_since or args.targets or args.only:
        return None
    files = changed_files(config.root, profile.changed_since)
    _print_triggered(config, profile, files)
    return files


def _print_triggered(config: Config, profile: Profile, files: tuple[str, ...]) -> None:
    """Which of the profile's `when_changed` steps the branch's changes bring in, and which not."""
    conditional = sorted(expand_items(config, profile.when_changed))
    joined = triggered_steps(config, Selection(profile=profile.name, branch_changes=files))
    print(f"check: changes since {profile.changed_since}: {len(files)} file(s)")
    print("  runs for these changes: " + _names_or_none(n for n in conditional if n in joined))
    print("  not needed: " + _names_or_none(n for n in conditional if n not in joined))


def _names_or_none(names: Iterable[str]) -> str:
    return ", ".join(names) or "none"


def _options(config: Config, profile: Profile, args: argparse.Namespace) -> RunOptions:
    settings = config.settings
    jobs = 1 if args.verbose else (args.jobs or profile.jobs or settings.jobs)
    fail_fast = next(v for v in (args.fail_fast, profile.fail_fast, settings.fail_fast) if v is not None)
    return RunOptions(
        root=config.root,
        log_dir=args.log_dir or config.root / settings.log_dir,
        tools=resolve_tools(settings.tools, config.root),
        jobs=max(jobs, 1),
        fail_fast=fail_fast,
        fix=args.fix,
        verbose=args.verbose,
        dry_run=args.dry_run,
        default_timeout=args.timeout or settings.default_timeout,
        plain_output=settings.plain_output,
        env=settings.env,
    )


def _names(values: Sequence[str]) -> tuple[str, ...]:
    """Comma-separated, repeatable option values as one tuple of names."""
    return tuple(name.strip() for value in values for name in value.split(",") if name.strip())


def _use_utf8_console() -> None:
    """Tool output can hold any character; never crash on a narrow Windows console code page."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(errors="replace")
