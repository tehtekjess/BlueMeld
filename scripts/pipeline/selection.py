"""Choose which steps to run: from a profile, named stages or steps, changed files, and needs."""

from __future__ import annotations

import difflib
import fnmatch
import subprocess
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

from .config import WILDCARD
from .model import Config, SelectionError, Step


@dataclass(frozen=True)
class Selection:
    """What the user asked for.

    `targets` and `only` hold profile, stage or step names (an empty `only` means "use the
    targets, or else the profile"). `changed` is None for no file filter, or the files that
    changed: a step whose `paths` match none of them is left out. `branch_changes` are the files
    the branch changed since the profile's `changed_since`: they decide which of its
    `when_changed` steps join (None when the profile has none, or names were asked for).
    """

    profile: str
    targets: tuple[str, ...] = ()
    only: tuple[str, ...] = ()
    skip: tuple[str, ...] = ()
    changed: tuple[str, ...] | None = None
    with_needs: bool = True
    branch_changes: tuple[str, ...] | None = None


def select_steps(config: Config, selection: Selection) -> list[Step]:
    """The steps to run, in stage order, then in the order check.toml lists them.

    Raises:
        SelectionError: a name matches no profile, stage or step.
    """
    requested = selection.only or selection.targets or (selection.profile,)
    names = expand_items(config, requested)
    if selection.changed is not None:
        names = {n for n in names if touches(_step(config, n), selection.changed)}
    names |= triggered_steps(config, selection)
    if selection.with_needs:
        names |= needs_of(config, names)
    names -= expand_items(config, selection.skip) if selection.skip else set()
    return ordered(config, names)


def triggered_steps(config: Config, selection: Selection) -> set[str]:
    """The profile's `when_changed` steps that the branch's changes call for. None join when names
    or stages were asked for instead of the profile."""
    profile = config.profiles.get(selection.profile)
    if selection.only or selection.targets or profile is None or selection.branch_changes is None:
        return set()
    files = selection.branch_changes
    return {n for n in expand_items(config, profile.when_changed) if touches(_step(config, n), files)}


def expand_items(config: Config, items: Iterable[str]) -> set[str]:
    """Step names for a mix of profile, stage and step names, and "*" for every enabled step.

    A step named directly is included even when it is disabled; profiles and stages include
    only enabled steps.
    """
    names: set[str] = set()
    for item in items:
        names |= _expand_item(config, item, ())
    return names


def _expand_item(config: Config, item: str, seen: tuple[str, ...]) -> set[str]:
    if item == WILDCARD:
        return _enabled(config, stage=None)
    if item in config.profiles:
        return _expand_profile(config, item, seen)
    if item in config.settings.stages:
        return _enabled(config, stage=item)
    if config.step_named(item):
        return {item}
    raise SelectionError(_unknown(config, item))


def _expand_profile(config: Config, name: str, seen: tuple[str, ...]) -> set[str]:
    if name in seen:
        raise SelectionError("profiles include each other in a loop: " + " -> ".join(seen))
    nested = (*seen, name)
    return set().union(*(_expand_item(config, i, nested) for i in config.profiles[name].items))


def _enabled(config: Config, *, stage: str | None) -> set[str]:
    """Enabled steps, in one stage or (with no stage) in all of them."""
    return {s.name for s in config.steps if s.enabled and stage in (None, s.stage)}


def needs_of(config: Config, names: Iterable[str]) -> set[str]:
    """Every step the given steps need, directly or through other steps."""
    found: set[str] = set()
    pending = list(names)
    while pending:
        for need in _step(config, pending.pop()).needs:
            if need not in found:
                found.add(need)
                pending.append(need)
    return found


def touches(step: Step, files: Sequence[str]) -> bool:
    """Whether any of `files` matches the step's `paths` globs. A step without paths always
    runs, because nothing says what it depends on."""
    if not step.paths:
        return True
    return any(fnmatch.fnmatch(f, pattern) for f in files for pattern in step.paths)


def ordered(config: Config, names: set[str]) -> list[Step]:
    """The named steps in stage order, then file order."""
    stage_rank = {stage: i for i, stage in enumerate(config.settings.stages)}
    chosen = [(i, s) for i, s in enumerate(config.steps) if s.name in names]
    chosen.sort(key=lambda pair: (stage_rank[pair[1].stage], pair[0]))
    return [s for _, s in chosen]


def changed_files(root: Path, base: str | None) -> tuple[str, ...]:
    """Files changed since the git ref `base` (or uncommitted, without a base), plus untracked
    files, as paths relative to `root` with forward slashes.

    Raises:
        SelectionError: git is not available or `base` is not a known ref.
    """
    commands = [
        ["git", "diff", "--name-only", "HEAD"],
        ["git", "ls-files", "--others", "--exclude-standard"],
    ]
    if base:
        commands.append(["git", "diff", "--name-only", f"{base}...HEAD"])
    files: set[str] = set()
    for command in commands:
        files.update(_git_lines(command, root))
    return tuple(sorted(files))


def _git_lines(command: list[str], root: Path) -> list[str]:
    try:
        result = subprocess.run(command, cwd=root, capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError) as exc:
        raise SelectionError(f"could not list changed files with git: {exc}") from exc
    return [line.strip() for line in result.stdout.splitlines() if line.strip()]


def _step(config: Config, name: str) -> Step:
    step = config.step_named(name)
    if step is None:
        raise SelectionError(_unknown(config, name))
    return step


def _unknown(config: Config, name: str) -> str:
    known = [*config.profiles, *config.settings.stages, *(s.name for s in config.steps)]
    close = difflib.get_close_matches(name, known, n=3)
    hint = f"; did you mean {', '.join(close)}?" if close else "; run with --list to see them all"
    return f"no profile, stage or step called '{name}'{hint}"
