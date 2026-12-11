"""The lists the docs keep of things the code owns stay in step with it: the webhook events (SPEC 4.18
and the README), the audited actions (SPEC 4.21), the organization settings (SPEC 3) and the card
kinds (SPEC 2.2 and the front end's `CardKind`). Each test fails naming what one side has and the
other lacks, so a new event, action, setting or kind is documented when it is added."""

from __future__ import annotations

import ast
import importlib
import re
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Final

from bluemeld.admin.settings import SETTING_CHOICES, SETTING_COUNTS, SETTING_FLAGS, SETTING_SECONDS, OrgIn
from bluemeld.agents.routing import MODELS_SETTING
from bluemeld.boards.models import CardKind
from bluemeld.core.models import AckTarget
from bluemeld.environment.models import EnvRowKind
from bluemeld.integrations.models import WEBHOOK_EVENTS
from bluemeld.observables.internal_names import SETTING as INTERNAL_DOMAINS
from bluemeld.plan.models import PlanHypothesis, PlanQuestion
from bluemeld.plan.suggested import Act
from bluemeld.ttp.constants import SuggestionAction

ROOT: Final = Path(__file__).resolve().parents[2]
PACKAGE: Final = ROOT / "backend" / "bluemeld"
SPEC: Final = (ROOT / "SPEC.md").read_text(encoding="utf-8")
README: Final = (ROOT / "README.md").read_text(encoding="utf-8")
# A dotted name in backticks: an event or an action (`ttp_report.submitted`, `admin.user.created`).
DOTTED: Final = re.compile(r"`([a-z_<>]+(?:\.[a-z_<>]+)+)`")


def _section(text: str, heading: str) -> str:
    """The text under the heading that starts with `heading`, up to the next heading of its level or higher."""
    start = text.index(f"\n{heading}")
    level = len(heading) - len(heading.lstrip("#"))
    rest = text[start + 1 :]
    stop = re.search(rf"\n#{{1,{level}}} ", rest[len(heading) :])
    return rest if stop is None else rest[: len(heading) + stop.start()]


def _missing(name: str, have: Iterable[str], want: Iterable[str]) -> str:
    """A failure message: what `want` has that `have` lacks."""
    return f"{name}: " + ", ".join(sorted(set(want) - set(have)))


# ---- webhook events ----------------------------------------------------------------------------------


def _events_named(lines: Iterable[str]) -> set[str]:
    """The events each line names, as both docs write them: `.approved` after `action_request.endorsed`
    on one line is `action_request.approved`."""
    events: set[str] = set()
    for line in lines:
        prefix = ""
        for token in re.findall(r"`([a-z_]*\.[a-z_]+)`", line):
            if not token.startswith("."):
                prefix = token.split(".", 1)[0]
            events.add(f"{prefix}{token}" if token.startswith(".") else token)
    return events


def _event_table_events() -> set[str]:
    """The events in the first column of SPEC 4.18's table."""
    table = _section(SPEC, "### 4.18 Webhooks").split("**Events**", 1)[1].split("**Delivery**", 1)[0]
    return _events_named(line.split("|")[1] for line in table.splitlines() if line.startswith("| `"))


def _readme_events() -> set[str]:
    """The events in the README's list under **Webhooks.**: the bullets nested under it."""
    after = README.split("- **Webhooks.**", 1)[1].split("\n", 1)[1]
    return _events_named(line for line in after.split("\n\n", 1)[0].splitlines() if line.startswith("  - "))


def test_the_spec_lists_every_webhook_event_and_no_other():
    listed = _event_table_events()

    assert listed == set(WEBHOOK_EVENTS), (
        _missing("not in SPEC 4.18", listed, WEBHOOK_EVENTS) + "; " + _missing("not sent", WEBHOOK_EVENTS, listed)
    )


def test_the_readme_lists_every_webhook_event_and_no_other():
    listed = _readme_events()

    assert listed == set(WEBHOOK_EVENTS), (
        _missing("not in the README", listed, WEBHOOK_EVENTS) + "; " + _missing("not sent", WEBHOOK_EVENTS, listed)
    )


# ---- audited actions -------------------------------------------------------------------------------------

# Audit calls whose action is worked out as they run, by (module, the action expression): every action
# each can record. A new call of this kind fails `test_every_audit_call_is_understood` until it is added.
WORKED_OUT: Final[dict[tuple[str, str], frozenset[str]]] = {
    ("actions/execution.py", "'action_request.executed' if success else 'action_request.failed'"): frozenset(
        {"action_request.executed", "action_request.failed"}
    ),
    ("agents/router.py", "'coach.paused' if body.paused else 'coach.resumed'"): frozenset(
        {"coach.paused", "coach.resumed"}
    ),
    ("core/audit.py", "action"): frozenset(),  # audit_read passes its caller's action on (collected there)
    ("core/pictures.py", "action"): frozenset({"user.picture_removed", "admin.user.picture_removed"}),
    **{
        ("environment/rows.py", f"f'environment.{{kind}}.{verb}'"): frozenset(
            f"environment.{kind}.{verb}" for kind in EnvRowKind
        )
        for verb in ("created", "updated", "deleted")
    },
    ("linkchart/campaigns.py", "_update_action(changed, c)"): frozenset(
        {"campaign.updated", "campaign.closed", "campaign.reopened"}
    ),
    ("linkchart/questions.py", "action"): frozenset({"question.answered", "question.cant_answer"}),
    ("plan/rows.py", "action"): frozenset({"plan.row_added", "plan.row_changed", "plan.row_removed"}),
    ("plan/suggested.py", "f'plan.{row.noun}_{act}'"): frozenset(
        f"plan.{kind.noun}_{act}" for kind in (PlanHypothesis, PlanQuestion) for act in Act
    ),
    ("reports/pipeline/decisions.py", "'ttp_report.held' if held else 'ttp_report.unheld'"): frozenset(
        {"ttp_report.held", "ttp_report.unheld"}
    ),
    ("reports/portal.py", "f'{target_type}.acknowledged'"): frozenset(f"{t}.acknowledged" for t in AckTarget),
    ("ttp/service.py", "f'suggestion.{action}'"): frozenset(f"suggestion.{a}" for a in SuggestionAction),
}


def _audit_calls() -> Iterator[tuple[str, ast.expr | None]]:
    """Every audit() and audit_read() call in the backend: its module (relative, with slashes) and the
    expression it passes as the action."""
    for path in sorted(PACKAGE.rglob("*.py")):
        module = path.relative_to(PACKAGE).as_posix()
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", None)
            if name in {"audit", "audit_read"}:
                kwarg = next((k.value for k in node.keywords if k.arg == "action"), None)
                yield module, node.args[2] if len(node.args) > 2 else kwarg


def _actions(module: str, arg: ast.expr | None) -> frozenset[str] | None:
    """The actions one call can record, or None when the test can't tell."""
    if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
        return frozenset({arg.value})
    if isinstance(arg, ast.Name) and arg.id.isupper():  # a module constant, its own or imported
        value = getattr(importlib.import_module("bluemeld." + module[:-3].replace("/", ".")), arg.id, None)
        return frozenset({value}) if isinstance(value, str) else None
    return WORKED_OUT.get((module, ast.unparse(arg) if arg is not None else ""))


def _audited_in_code() -> set[str]:
    return {a for module, arg in _audit_calls() for a in (_actions(module, arg) or ())}


def _audited_in_spec() -> set[str]:
    """The actions SPEC 4.21's list of every audited action names (`environment.<kind>.created` stands
    for each kind of environment row)."""
    block = _section(SPEC, "### 4.21 Audit log").split("**Every audited action**", 1)[1].split("\n\n", 2)[1]
    named: set[str] = set()
    for token in DOTTED.findall(block):
        if "<kind>" in token:
            named |= {token.replace("<kind>", kind) for kind in EnvRowKind}
        else:
            named.add(token)
    return named


def test_every_audit_call_is_understood():
    unknown = [
        f"{module}: {ast.unparse(arg) if arg else '?'}"
        for module, arg in _audit_calls()
        if _actions(module, arg) is None
    ]

    assert not unknown, f"add these audit calls' actions to WORKED_OUT: {unknown}"


def test_the_spec_lists_every_audited_action_and_no_other():
    code, spec = _audited_in_code(), _audited_in_spec()

    assert spec == code, (
        _missing("audited but not in SPEC 4.21", spec, code)
        + "; "
        + _missing("in SPEC 4.21 but never audited", code, spec)
    )


# ---- organization settings ---------------------------------------------------------------------------------

# OrgIn fields that are not settings of their own: the name, the free-form settings, and the switch
# that clears the retention (the retention row names it).
NOT_SETTINGS: Final = frozenset({"name", "settings", "clear_retention"})


def _settings_in_spec() -> set[str]:
    """The keys in the first column of SPEC 3's settings table."""
    table = _section(SPEC, "## 3. Organization settings").split("\n### ", 1)[0]
    return {
        key
        for line in table.splitlines()
        if line.startswith("| `")
        for key in re.findall(r"`([a-z_.]+)`", line.split("|")[1])
    }


def test_the_spec_lists_every_organization_setting():
    spec = _settings_in_spec()
    fields = set(OrgIn.model_fields) - NOT_SETTINGS
    checked = (*SETTING_CHOICES, *SETTING_SECONDS, *SETTING_COUNTS, *SETTING_FLAGS, MODELS_SETTING, INTERNAL_DOMAINS)
    stored = {f"settings.{key}" for key in checked}

    assert fields <= spec, _missing("admin settings not in SPEC 3", spec, fields)
    assert stored <= spec, _missing("checked settings not in SPEC 3", spec, stored)
    assert {k for k in spec if k.startswith("settings.")} <= stored, _missing(
        "SPEC 3 settings the code doesn't check", stored, {k for k in spec if k.startswith("settings.")}
    )


# ---- card kinds -----------------------------------------------------------------------------------------------


def test_the_spec_and_the_front_end_know_every_card_kind():
    kinds = {k.value for k in CardKind}
    spec = set(re.findall(r"`([a-z]+)`", _section(SPEC, "### 2.2 Card").split("**Kinds:**", 1)[1].split("\n", 1)[0]))
    types = (ROOT / "frontend" / "src" / "shared" / "types.ts").read_text(encoding="utf-8")
    union = types.split("export type CardKind =", 1)[1].split(";", 1)[0]
    front = set(re.findall(r'"([a-z]+)"', union))

    assert spec == kinds, _missing("not in SPEC 2.2", spec, kinds) + "; " + _missing("not a kind", kinds, spec)
    assert front == kinds, _missing("not in the front end's CardKind", front, kinds)
