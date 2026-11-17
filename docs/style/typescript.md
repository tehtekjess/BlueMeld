# TypeScript and React style guide

This guide covers the frontend (`frontend/`): the five bundles in `src/`, the shared code in `src/shared/`, the standalone replay player, the tests and the end-to-end suite. It builds on the principles in [README.md](README.md).

## 1. Tools

| Tool | Enforces | Configured in |
|---|---|---|
| Prettier | Layout: 120 columns, double quotes, semicolons, trailing commas, LF line endings | `.prettierrc.json`, `.prettierignore` |
| ESLint with typescript-eslint (`strict-type-checked`, `stylistic-type-checked`), react-hooks and sonarjs | Type-aware correctness, idioms, React hook rules, magic numbers, complexity and size | `eslint.config.js`, `eslint.complexity.js` |
| `tsc` | Strict typing (`tsconfig.json` for the app, `tsconfig.node.json` for the end-to-end suite and tool configs) | `tsconfig*.json` |
| Stylelint | CSS (see [css.md](css.md)) | `.stylelintrc.json` |
| Vitest + Testing Library | Unit and component tests, coverage thresholds | `vitest.config.ts` |
| Playwright | End-to-end tests | `playwright.config.ts` |

- **Running them:** `python scripts/check.py web` runs every frontend check, and `python scripts/check.py --fix web-format web-lint` applies Prettier and ESLint's automatic fixes.
- **The build** (`npm run build`) type-checks with the same `tsconfig.json` as `check.py`, so a type error fails both.
- **Format with the repository's Prettier configuration only.** Running Prettier with other settings rewrites whole files.

## 2. Types

- **`strict` is on,** plus:
  - `noUncheckedIndexedAccess`: `array[i]` and `record[key]` may be `undefined`, so handle it;
  - `noImplicitReturns`, `noImplicitOverride`;
  - `noUnusedLocals`, `noUnusedParameters` (prefix a deliberately unused parameter with `_`).
- **No `any`.**
  - Use `unknown` and narrow it with a type guard, or describe the shape.
  - The one boundary is `JSON.parse` / `fetch`: `shared/api.ts` returns typed promises, and the types in `shared/types.ts` describe every response.
- **No non-null assertions (`x!`)** in application code. Narrow with a check, or restructure so the value can't be missing. Tests may use `!` on values they just asserted.
- **Explicit types at module boundaries.** Exported functions, hooks and components declare parameter and return types (`@typescript-eslint/explicit-module-boundary-types`). Inside a function, let inference work.
- **`interface` for object shapes**, `type` for unions, intersections and mapped types (`consistent-type-definitions`).
- **Closed sets.** Use union types of string literals, with an `as const` object when the values are needed at run time. Don't use `enum`.

  ```ts
  export const TTP_STATUSES = ["draft", "submitted", "intel_review", "with_management", "returned", "accepted", "withdrawn"] as const;
  export type TTPStatus = (typeof TTP_STATUSES)[number];
  ```
- **Discriminated unions** for values that come in kinds. Switch on the tag, and let `switch-exhaustiveness-check` prove every kind is handled.
- **`readonly`** for props, arrays and records that aren't meant to change: `readonly Card[]`, `Readonly<Record<…>>`.
- **Type imports** use `import type` (`consistent-type-imports`).
- **API types mirror the backend.**
  - `shared/types.ts` is the contract. A field the backend adds or renames changes there in the same change.
  - The recorded samples (`src/test/fixtures/api`) and the backend's contract test catch drift.

## 3. Naming and files

| Thing | Style | Example |
|---|---|---|
| Components, interfaces, type aliases | `PascalCase` | `TTPDrawer`, `BoardHeader` |
| Props interface | `ComponentNameProps` | `TTPDrawerProps` |
| Functions, variables, hooks | `camelCase`; hooks start with `use` | `fmtTime`, `useBoardHeader` |
| Constants | `UPPER_SNAKE_CASE` | `AUTOSAVE_DELAY_MS` |
| Component files | `PascalCase.tsx`, one exported component per file (small private helpers may sit beside it) | `EvidenceTab.tsx` |
| Other modules | `camelCase.ts` | `selection.ts`, `classify.ts` |
| Tests | beside the code: `Foo.test.tsx` (component), `foo.test.ts` (unit) | `Modal.test.tsx` |

- **Files stay under 400 lines.** Split by responsibility: a page, its hooks (`data.ts` / `useX.ts`), and its parts.
  - The one exception is `shared/types.ts`, the API contract: it holds declarations only (data, not logic; README.md §3), so `eslint.config.js` turns `max-lines` off for that file alone.
- **Avoid barrel files (`index.ts`).** Import from the module that defines the thing.
- **Import order.**
  1. External packages.
  2. `@shared/…`.
  3. Relative imports.
  4. Styles.
- **`shared/` never imports from a bundle,** and bundles never import from each other.

## 4. Functions

- **Limits** (ESLint): cyclomatic complexity 10, cognitive complexity 15, 25 statements, 60 lines (components 100), depth 4, 3 nested callbacks, 4 parameters.
- **More than three parameters,** or any boolean parameter, becomes a single options object with named fields.
- **Pure functions** for logic: formatting, classification, layout maths. Keep them in `.ts` modules with unit tests, out of components.
- **Early returns** instead of nesting. No nested ternaries (`no-nested-ternary`).
- **`const` by default.** Never reassign parameters (`no-param-reassign`).
- **`===` always** (`eqeqeq`).

## 5. React

**Components**
- **Function components only.** The one exception is an error boundary, which React requires to be a class (`ErrorBoundary` in `shared/ui/ErrorBoundary.tsx`).
- **One job per component.** A page composes; a hook fetches and mutates; a small component renders. A component past 100 lines, or with more than a handful of `useState`s, is two components or a component and a hook.
- **Props.**
  - Typed with an interface, destructured in the signature, and as narrow as the rendering needs.
  - Pass `title`, not the whole `board`.
  - Callbacks are named `onX`; handlers inside the component are named `handleX`.
- **State.**
  - Keep the minimum; derive the rest during render.
  - Don't mirror props or server data into state, except to edit a draft.
  - Lift state only as far as it is shared.
- **Effects** are for synchronising with something outside React (subscriptions, timers, the DOM, `localStorage`).
  - Not for deriving state, and not for responding to events, which belong in the event handler.
  - Every effect that subscribes cleans up.
  - `react-hooks/exhaustive-deps` is an error. Don't silence it; restructure.
- **Keys** are stable IDs, never array indexes for lists that change.
- **Memoisation** (`useMemo`, `useCallback`, `memo`) only where a measurement or a dependency array needs it.

**Data**
- **Server data goes through TanStack Query hooks,** keyed by the bundle's key factory (`qk`, `mk`, `["intel", …]`). Components never call `fetch`.
- **Writes.** New code uses `useMutation` (it gives pending and error states for free). Every write invalidates exactly the keys it changes.
- **Live updates** use `useLiveInvalidate` with the narrowest topics and keys.
- **Every query has three visible states:**
  - loading: `Loading`;
  - error: `LoadError` with **Try again**;
  - empty: `Empty` with a sentence saying what would fill it.

  A failed query never renders as "no data".

**UI building blocks** (`shared/ui/`, one module per component)
- **Dialogs** use `Modal` or `Confirm`.
  - `Confirm` shows the error and stays open if the action throws, so let errors propagate.
  - Drawers and overlays register with `useEscapeLayer`, so Escape closes the topmost layer only.
- **User-facing nouns** come from `useLabels()`, never literals such as "Fusion cell".
- **Keyboard shortcuts** use `useHotkeys`, and every shortcut has a visible control too.
  - Its key hint goes through `KeyHint` (`Button`'s `kbd` already does), so the simpler view can hide it.
- **BlueMeld's own words** are explained from the glossary (`shared/glossary.ts`): `Term` in running text, or `useTermTip` on a control that already does something. A control with a glossary tip has no native `title`, which would show beside it.

**Accessibility**
- Every control has an accessible name: visible text, a `<label>`, or `aria-label` for icon buttons.
- Use semantic elements (`button` for actions, `a` for navigation).
- Never remove focus outlines.
- Dialogs have `role="dialog"`.
- Status changes are announced (the toast region is `aria-live`).

## 6. Constants and styling

- **No magic numbers.** `@typescript-eslint/no-magic-numbers` allows only `0`, `1` and `-1` outside tests.
  - Name the value with its unit: `const DEBOUNCE_MS = 150`.
  - Put shared values in the bundle's `constants.ts`.
- **No visual values in TypeScript.**
  - Style with CSS classes and tokens.
  - `style={{…}}` is for values computed at run time only, such as a position or a measured width.
  - Canvas and SVG code that needs a theme colour reads its token through `getComputedStyle`, or sets `style.fill` / `style.stroke` to `var(--token)`.
  - **Identity palettes are the exception.** `shared/palettes.ts` holds the colours that tell people, threat actors and teams apart. They are data: the same id always gets the same colour in both themes, and they are drawn into SVG and canvas attributes that can't read custom properties. No other module holds colours.
- **Storage keys** (`bluemeld.…`) and query keys live in one constant or factory per bundle.

## 7. Errors

- **Never swallow an error.**
  - Show it with `toastError`, `LoadError`, or an inline message.
  - Or rethrow it to a caller that can (`Confirm`).
  - An empty `catch` needs a comment saying why ignoring is right.
- **Render errors** are caught by `ErrorBoundary` (around every page in `AppShell`). Don't add local try/catch around rendering.
- **`console.error` and `console.warn`** are for genuine problems only; the end-to-end watcher treats `console.error` as a failure. No `console.log` in committed code.

## 8. Comments

- **JSDoc** (`/** … */`) on exported functions, hooks and components whose purpose, units or side effects the name and types don't make obvious. Say what it is for and anything surprising.
- **Inline comments** explain why, never what (README.md §6).
- **Disables.** `// eslint-disable-next-line rule-name -- reason` on the narrowest line. A file-level disable needs a strong reason.

## 9. Tests

See [testing.md](testing.md) for what to test. In TypeScript specifically:

- **Unit tests** (`*.test.ts`) cover pure modules: no rendering, no API.
- **Component tests** (`*.test.tsx`) render a screen with `renderPage` and a mocked API (`mockApi`), using recorded samples from `src/test/fixtures/api` rather than hand-written data. Read IDs from the fixture; never hard-code them.
  - Record a new sample by adding it to `backend/tests/api_samples.py` and running `python scripts/record_api_samples.py` from `backend/`.
- **Shared test setup** for an area lives in a `<area>TestKit.ts(x)` beside its tests (`board/boardTestKit.tsx`, `intel/cop/copTestKit.tsx`). Test kits are test code, so coverage leaves them out.
- **Query like a user does.** Use `getByRole`, `getByLabelText` and `getByText`. Use `getByTestId` only for things users don't see (the error boundary, `LoadError`).
- **Interact with `@testing-library/user-event`,** or `fireEvent` for low-level events such as key presses on `window`.
- **Assert on what the user sees** and on the API calls made (`api.called("POST /…")`), not on component internals or state.
- **No snapshot tests:** they assert everything and so nothing.
- **Regression tests** include `regression` and the defect in the test name, so `vitest run -t regression` finds them: `it("stays open on failure (regression #50)")`.
- **End-to-end tests** (`e2e/`, Playwright):
  - Use role and label locators, and the `Watcher` and `settle` helpers from `e2e/fixtures.ts`.
  - Never use fixed waits.
  - Each journey signs in as the people who do it.
