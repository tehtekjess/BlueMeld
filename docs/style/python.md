# Python style guide

This guide covers the backend (`backend/bluemeld`, `backend/tests`, `backend/scripts`) and the repository tooling (`scripts/`). It builds on [PEP 8](https://peps.python.org/pep-0008/), [PEP 257](https://peps.python.org/pep-0257/) and [PEP 484](https://peps.python.org/pep-0484/) (with PEPs 526, 544, 585, 604 and 612), and on the principles in [README.md](README.md).

**Target:** Python 3.11 (the minimum in `pyproject.toml`); the deployment runs 3.13.

## 1. Tools

| Tool | Enforces | Configured in |
|---|---|---|
| black | PEP 8 layout: line length 120, quotes, spacing, trailing commas | `[tool.black]` |
| isort | Import grouping and order (black profile) | `[tool.isort]` |
| pylint | PEP 8 naming, docstrings, idioms, design and complexity limits, magic values | `[tool.pylint.*]` |
| mypy `--strict` | PEP 484 typing, with the pydantic plugin | `[tool.mypy]` |
| xenon / radon | Cyclomatic complexity: no block above rank B (10), modules and the average at rank A | `check.toml` |
| pytest, pytest-cov | Tests, markers, coverage floor (85%) | `[tool.pytest.ini_options]`, `[tool.coverage.*]` |

All settings live in `backend/pyproject.toml`. `scripts/pyproject.toml` repeats only black's and isort's (they read the nearest file); a test keeps the two in step.

**Running them**
- `python scripts/check.py python` runs every backend check; `python scripts/check.py tooling` runs the tooling's.
- `python scripts/check.py --fix python-format python-imports` reformats.
- Editors should run black and isort on save, with the repository's configuration. **Never format with another line length:** it rewrites whole files.

## 2. Layout and formatting

- **Formatting is black's job.** Don't hand-format against it, and don't argue with it in review. Use `# fmt: off` only around data tables that are clearer aligned, and say why.
- **Line length is 120.** This is a team decision: PEP 8 suggests at most 99, but allows a team to agree otherwise, and 120 suits SQLAlchemy queries and FastAPI signatures. It matches the frontend's Prettier width. Wrap docstrings and comments at about 100 columns; shorter is better for prose.
- **Imports** come in three groups (standard library, third party, first party), sorted by isort. Within `bluemeld`, sibling and parent modules are imported with explicit relative imports (`from ..boards import service`). Tests and scripts import `bluemeld.…` absolutely. Never use `import *`.
- **Every module** starts with a docstring, then `from __future__ import annotations`.
- **Encoding and line endings.** UTF-8, LF line endings, and a final newline.

## 3. Naming (PEP 8)

| Thing | Style | Example |
|---|---|---|
| Modules, packages | `snake_case`, short | `scoping.py`, `linkchart` |
| Functions, methods, variables | `snake_case` | `submit_report`, `ttp_report` |
| Classes, exceptions, type aliases | `CapWords` | `TTPReport`, `BoardClosedError`, `Command` |
| Constants | `UPPER_SNAKE_CASE`, with `Final` | `CARD_LOCK_SECONDS: Final = 30` |
| Enum members | `UPPER_SNAKE_CASE` | `Status.WITH_MANAGEMENT` |
| Private (module- or class-internal) | leading underscore | `_resolve`, `_Context` |
| Type variables | `CapWords`, short | `T`, `RowT` |

- **Private names.** Don't import a private name (`_x`) from another module (pylint `private-import`). If two modules need it, make it public in a shared module.
- **Exceptions** end in `Error`.
- **Abbreviations.** Only the domain's, plus the two project conventions: `db` (the request's `Session`) and `p` (the request's `Principal`).

## 4. Typing (PEP 484, strict)

mypy runs with `--strict`, `warn_unreachable` and the error codes `ignore-without-code`, `redundant-expr`, `truthy-bool` and `possibly-undefined`. In practice:

- **Annotate everything.**
  - Every parameter and return type, `-> None` included.
  - Module-level variables whose type isn't obvious from the value.
  - Dataclass and model fields.
- **Use modern syntax.**
  - `list[str]`, `dict[str, int]`, `X | None`, `collections.abc.Sequence`, `Mapping` and `Iterator`.
  - Not `typing.List`, `Optional` or `Union`.
- **Accept the widest type you use; return the narrowest type you build.**
  - Take `Sequence[str]` or `Mapping[str, T]` as parameters.
  - Return `list[str]` or `dict[str, T]`.
- **`Any` is banned** except at a boundary with untyped data, such as parsed JSON or TOML. Narrow it at once with `isinstance`, a pydantic model, or a `TypedDict`, as `scripts/pipeline/config.py` does with TOML.
- **Use the right kind of type for each kind of data:**

  | Kind of data | Use | Example |
  |---|---|---|
  | Request and response bodies | pydantic `BaseModel`, with field constraints | `Field(min_length=1, max_length=300)` |
  | Immutable internal values | `@dataclass(frozen=True)` | `StepResult` |
  | Dict-shaped payloads you can't make a class (webhook bodies, snapshot JSON) | `TypedDict` | |
  | Closed sets | `StrEnum` or `Literal[...]` | statuses, kinds, roles |
  | Injected collaborators | `typing.Protocol` | storage, model adapter, clock, command runner |
  | IDs that must not be mixed up, where worth it | `NewType` | `InvestigationId = NewType("InvestigationId", str)` |
- **SQLAlchemy 2.** Models use `Mapped[...]` and `mapped_column`. Queries use `select()`, and `db.scalars(...)` / `db.scalar(...)` return typed results. Don't use the legacy `Query` API.
- **FastAPI.** New endpoints declare a pydantic response model (`response_model=` or a typed return), not a hand-built `dict`. Existing `ser_*` dict serializers are migrated as their routes are touched.
- **Suppressing a type error.**
  - `cast()` only after a runtime check that proves it.
  - `# type: ignore[code]` only with the code and a reason: `# type: ignore[import-untyped]  # python-docx ships no types`.

## 5. Functions

- **One job, one level of abstraction.** If you need "and" to describe it, split it. Read top to bottom like a story: a high-level function calls well-named helpers.
- **Limits** (pylint): complexity 10, 40 statements, 12 branches, 6 returns, 15 locals, 4 levels of nesting, 6 arguments of which at most 4 positional.
- **Keyword-only arguments** (`def f(a, b, *, timeout, retries)`) for anything past the obvious two or three, and always for booleans. `run(step, options, fix=True)`, never `run(step, options, True)`.
- **No flag arguments that switch behaviour.** Two behaviours are two functions.
- **Guard clauses and early returns** instead of nested `if`s.
- **No mutable default arguments.** Use `None`, or a `field(default_factory=...)` for dataclasses.
- **Pure where possible.** Compute values in pure functions; keep I/O (database, files, network, time) at the edges, so the logic is easy to unit test.
- **Time and randomness are dependencies.** Use `db.utcnow()` and inject a clock or seed where a test must control them.

## 6. Classes and modules

- **Prefer functions and frozen dataclasses.** Write a class when state and behaviour belong together, or to satisfy a `Protocol`.
- **Data classes don't need methods.** `too-few-public-methods` is disabled for that reason. A configuration record may exceed `max-attributes` with a reasoned inline disable.
- **Modules stay under 500 lines.**
  - Split a large `router.py` by resource (`boards/routes/cards.py`, `…/evidence.py`).
  - Split a large `service.py` by use case.
- **Layering.**
  - `router` → `service` → `models` / `scoping` / `serialize`.
  - Routers parse, authorize, call one service function, commit and serialize; they hold no rules.
  - Services hold the rules and don't know about HTTP.
- **No import cycles.** A function-level import to break a cycle is a design smell. Move the shared piece into a module both can import.

## 7. Errors

- **Domain errors.** Raise domain exceptions from services, for example `class BoardClosedError(BlueMeldError)`. An exception handler maps each to its HTTP status and user-facing message in one place.
  - *Migration note:* existing services raise `HTTPException` directly. New code uses domain errors; existing code moves over as it's touched.
- **Messages.** A complete sentence that a user can act on. Never expose internals (stack traces, SQL, file paths) in a message.
- **Catching.**
  - Catch the narrowest exception, as close to where you can handle it as possible.
  - Never write a bare `except:`, `except Exception:` without re-raising, or `pass` in a handler.
  - Use `raise … from exc` to keep the cause.
- **Assertions** are for invariants in tests and type narrowing, not for validating input (`python -O` strips them).

## 8. Constants and configuration

- **Constants.** Module-level `UPPER_SNAKE_CASE` with `Final`, placed next to the code that uses them, or in the package's `constants.py` when shared.
  - Name the unit: `TIMEOUT_SECONDS`, `MAX_UPLOAD_BYTES`.
  - Derive related values instead of repeating them: `MAX_UPLOAD_BYTES: Final = settings.max_upload_mb * 1024 * 1024`.
- **Statuses, kinds and roles** are `StrEnum`s in the domain's `models.py`, compared and assigned by member (`t.status == TTPStatus.SUBMITTED`), never by string literal. pylint's `magic-value-comparison` flags literal comparisons.
  - The columns stay `String`, so a loaded value is a plain `str`. Compare with `==` or `in`, never `is`.
  - A member *is* a `str`, so it can be stored, compared with a loaded value and serialized without conversion.
  - The tuples that predate the enums (`STATUSES`, `TTP_STATUSES`, …) are derived from them (`tuple(TTPStatus)`).
- **Configuration.** Read the environment only in `config.py` (`Settings`). Other modules call `get_settings()`; nothing else reads `os.environ`.

## 9. Docstrings and comments (PEP 257, Google style)

```python
def submit(db: Session, p: Principal, report: TTPReport) -> list[Gap]:
    """Send a draft or returned report to the Intel cell.

    Checks the report against its technique's template first. Blocking gaps that
    are not waived stop the submission and are stored so the team can waive them.

    Args:
        db: The request's session; the caller commits.
        p: Who is submitting; must be on the report's team.
        report: A report in `draft` or `returned`.

    Returns:
        The gaps that are still open (advisory ones), in template order.

    Raises:
        ReportStateError: The report is not a draft or returned.
        GapsOpenError: Required items are missing and not waived.
    """
```

- **The first line** is a one-line summary ending in a period.
- **`Args`, `Returns`, `Raises`** are needed when they add something the signature doesn't: meaning, units, preconditions or side effects. pylint's `docparams` checks they match the signature when present.
- **Module docstrings** say what the module is for and how it relates to its neighbours.
- **Comments** follow README.md §6: explain why, keep them true, no commented-out code, `TODO(#123):` or `TODO(KD-12):`.

## 10. Logging

- **One logger per module:** `log = logging.getLogger(__name__)`. No `print` in application code.
- **Lazy formatting:** `log.warning("webhook %s failed: %s", hook_id, exc)`, not an f-string.
- **Levels.**
  - `debug` for diagnostics.
  - `info` for lifecycle events.
  - `warning` for recoverable problems.
  - `error` / `exception` for failures that need attention.
- **Never log** secrets, tokens, passwords, evidence contents or personal data.

## 11. Framework rules

**FastAPI**
- **Sync handlers.** Write `def` handlers, which run in the threadpool. Use `async def` only to `await` the request body or a file, then hand the work to a sync function.
- **Dependencies.** The session and principal come from `Depends(get_db)` and `Depends(current_principal)`.
- **Streaming responses** must not depend on `get_db` or `current_principal`. FastAPI keeps those open until the stream ends; see `_open_stream` in `integrations/routes/live.py`.
- **Loading rows.** Load workspace-owned rows only through `core/scoping.py` helpers. A row the caller may not see is a 404.
- **Commit once,** at the end of the handler, after audit and live-update calls.

**SQLAlchemy**
- **One session per request.**
- **No queries in loops.** Load related rows in one query (`where(X.id.in_(ids))`) to avoid N+1.
- **JSON columns are not change-tracked.** Assign a new value instead of mutating in place.

**Alembic**
- **One migration per model change,** with a readable `--rev-id` (`0006_short_name`).
- **Review the generated script.** Data migrations are written by hand.

## 12. Tests (pytest)

See [testing.md](testing.md) for what to test. In Python specifically:

- **Layout.** Tests live in `tests/`, one file per topic (`test_<area>_<topic>.py`). Each test has exactly one kind (`conftest.py` assigns it):
  - **unit:** pure tests (no app, no database), marked with `pytestmark = pytest.mark.unit` or placed in `tests/unit/`;
  - **regression:** tests pinned to a fixed defect, marked `regression` or placed in `tests/regression/`;
  - **functional:** anything else, a test through the API.

  Markers are strict: an unknown marker fails the run.
- **Names say the behaviour:** `test_closed_board_refuses_new_cards`, not `test_cards_2`.
- **Cases.** Use `@pytest.mark.parametrize` for equivalence classes and boundaries, with `ids=` when the values aren't self-explanatory.
- **Fixtures** set up state; **helpers** (`tests/helpers.py`) build realistic objects through the API. Prefer them to inserting rows directly.
- **Fakes, not mocks.** Patch only at boundaries (the model `Adapter`, storage, the clock, the network) and where the name is looked up. Never patch the code under test.
- **Determinism.** No `time.sleep` to wait for something. No dependence on test order. No shared mutable state between tests.
- **Typing.** Tests type-check under mypy. Test functions and fixtures need not be annotated, but helpers do.
