# BlueMeld engineering standards

These are the standards every change to BlueMeld is held to. The whole codebase meets them: `python scripts/check.py` passes, and a change keeps it passing. Defects that are known but not yet fixed are listed in [known-defects.md](../known-defects.md).

| Guide | Covers |
|---|---|
| This page | The principles behind every guide: design, size limits, constants, comments, errors, and how each rule is enforced |
| [python.md](python.md) | Python: the backend (`backend/`) and the repository tooling (`scripts/`). PEP 8 through black and pylint, PEP 484 typing through mypy `--strict` |
| [typescript.md](typescript.md) | TypeScript and React: the frontend (`frontend/`) |
| [css.md](css.md) | CSS: the frontend's stylesheets |
| [testing.md](testing.md) | How we test: unit, functional, regression, end-to-end and contract tests, how to design the cases, the UI and UX tests a feature needs, and what to do when a test fails |
| [ux.md](ux.md) | UX and design: who the product is for, what a finished screen has, screen sizes and browsers, and the design review |

The other file types (TOML, YAML, JSON, HTML entry points) are formatted by their tools and have no guide of their own.

**How the rules are checked.** `python scripts/check.py` runs every check locally, the way CI does (see [DEV.md, "Checks and the local pipeline"](../../DEV.md#checks-and-the-local-pipeline)). A rule that a tool can check is checked by a tool; the rest are for code review. The table at the end of this page lists which is which.

---

## 1. Principles

1. **Correct first, clear second, fast third.** Optimise only what a measurement shows is slow, and leave a comment with the measurement.
2. **Types are the first line of tests.**
   - Every function, parameter, return value and field is typed.
   - `Any` (Python) and `any` (TypeScript) are not allowed except at an untyped boundary, where the value is narrowed at once.
3. **Small units with one job.** A function does one thing at one level of abstraction, a module holds one concept, and a component renders one thing.
4. **Make illegal states unrepresentable.**
   - Use enums and union types for closed sets.
   - Use immutable values (frozen dataclasses, `readonly`, `as const`).
   - Validate at the boundary (pydantic models, typed API responses), so the inside of the system can trust its data.
5. **Fail loudly and early.**
   - Never swallow an error.
   - A failure that can't be handled where it happens goes up to a layer that can tell the user, in a complete sentence.
6. **Leave it better.** A change that touches a function leaves that function within the limits below.

## 2. Design: SOLID, applied to BlueMeld

| Principle | What it means here | Example |
|---|---|---|
| **Single responsibility** | One reason to change per unit. Routers translate HTTP and nothing else; services hold the domain rules; `core/scoping.py` decides visibility; serializers shape responses. In React, a page composes, hooks fetch and mutate, and small components render. | A rule such as "a closed board refuses new cards" lives in `boards/guards.py`, and the router reaches it through `boards/service.py`. It is not written inline in the route handler, nor repeated in the frontend as anything more than a hint. |
| **Open/closed** | Add behaviour by adding an entry, not by editing a chain of conditions. Use dispatch tables, registries and strategy objects. | Webhook chat templates are a table keyed by event (`integrations/chat.py`). The observable taxonomy is data (`taxonomy.json`). A new event or type is one new entry. |
| **Liskov substitution** | Implementations of one interface are interchangeable, including their errors and edge cases. | `LocalStorage` and `S3Storage` raise the same exceptions for a missing or locked object; code that takes `Storage` never checks which one it has. |
| **Interface segregation** | Depend on the smallest interface that does the job. Python `Protocol`s and TypeScript interfaces list only what the caller uses; React props carry only what the component renders. | `scripts/pipeline/runner.py` takes a `CommandRunner` protocol with one method, so tests pass a fake. A component that shows a title takes `title: string`, not the whole board. |
| **Dependency inversion** | High-level code depends on abstractions it is given, not on concrete things it creates. Inject the clock, storage, the model adapter, the HTTP client and settings. | FastAPI `Depends` supplies the session and the principal. The model `Adapter` and `Storage` are looked up through one function each. Frontend pages get data through hooks over `shared/api.ts`, which tests replace with `mockApi`. |

**Layering.** Dependencies point one way only:
- **Backend:** `router` → `service` → `models` / `scoping` / `serialize`. A router never imports another module's router. Shared helpers move to a shared module, not "borrowed" through another router's private function.
- **Frontend:** bundle pages → bundle hooks and components → `shared/`. `shared/` never imports from a bundle. Bundles never import from each other.

**Composition over inheritance.** Inherit only to satisfy a framework (SQLAlchemy models, `Exception` subclasses, React's `Component` for error boundaries). Share behaviour by composing functions and objects.

## 3. Size and complexity limits

Small units are easier to name, test, review and change. These limits are enforced by the tools in brackets. A unit over a limit is split, not given an exception, unless it is data (a table, a configuration record) rather than logic.

| Limit | Python | TypeScript | CSS |
|---|---|---|---|
| Line length | 120 (black, pylint) | 120 (Prettier) | 120 (Prettier) |
| Cyclomatic complexity per function | 10 (pylint mccabe; xenon rank B) | 10 (ESLint `complexity`) | — |
| Cognitive complexity per function | — | 15 (sonarjs) | — |
| Statements per function | 40 (pylint) | 25 (ESLint `max-statements`) | — |
| Lines per function | aim for 30 | 60; components 100 (ESLint) | — |
| Parameters | 6, of which at most 4 positional (pylint) | 4 (ESLint); beyond that, one options object | — |
| Nesting depth | 4 blocks (pylint) | 4 (ESLint `max-depth`); 3 nested callbacks | 2 levels of nesting (stylelint) |
| Local variables | 15 (pylint) | — | — |
| Branches / returns | 12 / 6 (pylint) | — | — |
| Module / file length | 500 lines (pylint) | 400 lines (ESLint) | aim for 400 |
| Module average complexity | rank A (xenon) | — | — |
| Selector complexity | — | — | no IDs; at most 4 compound selectors (stylelint) |

The limits live in one place per language: `backend/pyproject.toml` (`[tool.pylint.design]`) and `frontend/eslint.complexity.js` (`LIMITS`). Change a limit there and in this table together.

## 4. Constants and configuration

A literal in logic is a question for the reader ("why 25?"). Give every meaningful value a name, and put it where it belongs:

| Kind of value | Where it lives | Example |
|---|---|---|
| Deployment settings (URLs, secrets, limits an operator tunes) | Environment variables read by `backend/bluemeld/config.py` (`Settings`) | `BLUEMELD_MAX_UPLOAD_MB` |
| Organization settings (what an admin tunes) | The `Organization` model, edited in Admin | IOC mode, retention days |
| Domain enumerations (statuses, kinds, roles) | A `StrEnum` in the module's `models.py` or `constants.py` (Python); an `as const` object and its union type (TypeScript) | TTP report statuses, card kinds |
| Rule parameters (timeouts, sizes, thresholds) | A module-level `UPPER_SNAKE_CASE` constant with a `Final` annotation (Python) or a `const` (TypeScript), next to the code that uses it, or in the package's `constants.py` / `constants.ts` when shared | `CARD_LOCK_SECONDS: Final = 30`, `AUTOSAVE_DELAY_MS = 500` |
| Visual values (colour, spacing, radius, z-index, font) | Design tokens on `:root` in `frontend/src/shared/styles/base.css` | `var(--danger)`, `var(--radius-sm)` |
| User-facing nouns that organizations rename | Display labels (`useLabels()` / the org's labels) | `{intel_cell}` |
| Storage keys, query keys, SSE topics | One constant or key factory per bundle (`qk`, `mk`) | `qk.board(id)` |

**Rules**
- **Allowed literals.** No literal other than `0`, `1`, `-1`, `""`, `true`/`false`/`None` appears in logic without a name. Tests are exempt where the literal *is* the case under test.
- **Units in names.** Durations end in the unit (`TIMEOUT_SECONDS`, `DEBOUNCE_MS`), and so do sizes (`MAX_UPLOAD_BYTES`).
- **One source of truth.** A value needed by both backend and frontend is defined once and copied by a generator or checked by a test, never typed twice. The taxonomy's golden-vector test is the model to follow.
- **Visual values never appear in TypeScript.** Use a CSS class or a token.

## 5. Naming

- **Names say what a thing is or does, in the domain's words:** investigation, TTP report, observable, Intel cell. A name that needs a comment is the wrong name.
- **Abbreviations.** Use only the ones the domain uses (TTP, IOC, TLP, COP, ATT&CK). Two project conventions are allowed in Python: `db` (the request's SQLAlchemy session) and `p` (the request's `Principal`).
- **Booleans** read as questions: `is_closed`, `has_evidence`, `canEdit`.
- **Functions** are verbs: `submit_report`, `useBoardHeader`. Classes and components are nouns.
- **Case.** Follow each language's conventions (python.md, typescript.md).

## 6. Comments and documentation

- **Comment the why, not the what.** Code shows what it does. A comment explains intent, a constraint, a trade-off, or a non-obvious consequence: "Escape is handled on window in the capture phase so the topmost layer wins".
- **Every public module, class and function has a docstring or JSDoc** that says what it is for and anything the signature doesn't: units, side effects, errors raised, ordering guarantees. Private helpers need one only when the name isn't enough.
- **Keep comments true.** A change that makes a comment wrong fixes the comment in the same change. A stale comment is a defect.
- **No commented-out code.** Git remembers it.
- **TODOs carry a ticket:** `TODO(#123): …`. A TODO without a ticket is a request for review, not a plan.
  - Until BlueMeld has an issue tracker, a known defect gets an entry in [known-defects.md](../known-defects.md), and its TODO names the entry: `TODO(KD-12): …`.
- **Disabling a rule needs a reason.** Disable it on the narrowest line, and say why on the same line, for example `# pylint: disable=too-many-instance-attributes  # one field per check.toml key`. A bare disable is rejected in review.
- **Documents.** SPEC.md, DEV.md and README.md are part of the code. A change in behaviour updates SPEC.md in the same change.

## 7. Errors

- **Raise specific exceptions or errors,** never bare `Exception`. Catch only what you can handle, as narrowly as possible, and never `except Exception: pass`.
- **Messages for users are complete sentences** that say what happened and what to do: "The board is closed; a lead can reopen it". The backend's `detail` is shown to users as written.
  - A `detail` has no closing period, because the frontend sometimes appends to it ("…. Reload and try again").
  - `tests/test_error_messages.py` rejects fragments and internal names.
- **Domain code raises domain errors; the edge translates them.** The HTTP layer maps them to status codes: 404 not visible, 403 not allowed, 409 wrong state, 422 bad input. The frontend shows them with `toastError`, `LoadError` or an inline message.
- **No silent fallbacks.** A failed load shows `LoadError`, not an empty list. A dialog whose action failed stays open and says why (`Confirm`).

## 8. Security basics

- **Secrets** live in environment variables or the platform's secret store, never in code, logs or test fixtures.
- **Validate input at the boundary.** Pydantic models with constraints on the backend, typed parsing on the frontend. Limit sizes.
- **Queries.** Build SQL with SQLAlchemy expressions only, never by string formatting.
- **Scoping.** Every route loads rows through `core/scoping.py`. "Not visible" is 404, never 403.
- **Logs.** Never log passwords, tokens, evidence contents or personal data.

## 9. How each rule is enforced

| Rule | Python | TypeScript | CSS | Step in `check.py` |
|---|---|---|---|---|
| Layout and formatting | black, isort | Prettier | Prettier | `python-format`, `python-imports`, `web-format` |
| Naming, docstrings, idioms | pylint | ESLint (typescript-eslint strict) | Stylelint | `python-lint`, `web-lint`, `css-lint` |
| Strict typing | mypy `--strict` (PEP 484) | `tsc` with `tsconfig.json` (and `tsconfig.node.json` for Node code) | — | `python-types`, `web-types` |
| Size and complexity | pylint design checks, xenon | ESLint complexity and sonarjs | Stylelint selector limits | `python-complexity`, `web-complexity` |
| Magic values | pylint `magic-value-comparison` | `@typescript-eslint/no-magic-numbers` | Stylelint: tokens for colours, z-index, fonts | lint steps |
| Tests pass; every kind of test exists | pytest markers | vitest projects, Playwright | — | `*-unit`, `*-functional`/`web-component`, `*-regression`, `web-e2e` |
| Coverage floors | coverage.py (`fail_under`) | vitest coverage thresholds | — | `python-coverage`, `web-coverage` |
| API contract with the frontend | `tests/test_api_samples.py` | recorded fixtures | — | `python-functional` |
| The interface at each supported width, in both themes and every engine | — | Playwright layout specs and journeys; axe in the crawl | `contrast.test.ts` | `web-e2e`, `web-e2e-browsers`, `web-unit` |
| SOLID, layering, comment quality, test design | code review | code review | code review | — |
| No test weakened to pass (testing.md §9) | code review | code review | — | — |
| Look and feel (ux.md) | — | the design review | the design review | — |

**Exceptions.** A rule can be relaxed only by changing its configuration (with a reason in the commit message) or by an inline disable with a reason (§6). Review rejects anything else.
