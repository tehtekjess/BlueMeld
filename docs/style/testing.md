# Testing guide

How BlueMeld is tested, and how to design tests that find defects. The language-specific conventions are in [python.md](python.md#12-tests-pytest) and [typescript.md](typescript.md#9-tests); commands and tools are in [DEV.md, "Testing"](../../DEV.md#testing).

## 1. The kinds of test

Every behaviour is tested at the lowest layer that can show it working, and once more at a higher layer when the layers must cooperate.

| Kind | Proves | Backend | Frontend | Speed |
|---|---|---|---|---|
| **Unit** | One function or class behaves correctly in isolation | `pytest -m unit`; `tests/unit/` or `pytestmark = pytest.mark.unit`. No app, no database, no network. | `src/**/*.test.ts` (`vitest --project unit`): pure modules | milliseconds |
| **Functional** | A feature behaves correctly through its public interface, with its real collaborators | `pytest -m functional` (the default): requests through the API with a real database and the demo data | `src/**/*.test.tsx` (`vitest --project component`): a screen rendered with a mocked API built from recorded responses | tens of milliseconds to seconds |
| **Regression** | A defect that was fixed stays fixed | `pytest -m regression`; `tests/regression/` or the marker | tests named with `regression` (`vitest -t regression`) | as above |
| **End-to-end** | The real system works for real users, across roles, in a browser | — | `frontend/e2e/` (Playwright): a crawl of every page each demo user can reach, plus the main journeys | minutes |
| **Contract** | The API still returns what the frontend reads | `tests/test_api_samples.py` against `src/test/fixtures/api/*.json` | the same recordings | seconds |

**The pyramid.** Many unit tests, a solid layer of functional tests, a handful of end-to-end journeys. Push a test down a layer whenever it doesn't need what the higher layer provides. A permission rule needs the API, but not a browser.

## 2. Designing the cases

For every behaviour, write down the cases before the tests. Four groups must be covered:

| Group | Ask | BlueMeld examples |
|---|---|---|
| **Normal use** | Does it do the job in the usual case, for each kind of user who does it? | An investigator submits a complete report; the Intel lead forwards it; Management accepts. |
| **Errors** | What does it do with bad input, a missing thing, no permission, or the wrong state? Is the message right? Is nothing half-done? | Submitting with a required gap is refused with 409 and stores the gaps. Another workspace's board is 404. A closed board refuses a card with "The board is closed". |
| **Boundaries** | What happens exactly at, just below and just above every limit? | A 25 MB upload passes and 25 MB + 1 byte is refused. A card lock at 29 s and 31 s. A title of 300 and 301 characters. Team codes of 2 and 10 characters, then 1 and 11. TLP exactly at the clearance and one level above. An empty list, one item, and the maximum. |
| **Edge cases** | What unusual but legal situations exist? | Unicode and right-to-left text in titles. Duplicate submissions and double clicks. Two people editing at once. Time zones and timestamps without a zone. Ties in ordering. Nulls in optional fields. A merged or withdrawn object. The organization's custom labels. Retries after a timeout (idempotency). A large data set (2,000 systems). |

**Techniques**
- **Equivalence partitioning.** Split the inputs into classes the code should treat alike. Test one value per class, and every class, including the invalid ones.
- **Boundary value analysis.** For each limit, test the limit itself and the values on either side of it. Off-by-one errors live there.
- **State transitions.** For every status-bearing object (SPEC.md, Part 2), test every allowed transition and at least one forbidden transition from each state.
- **Roles × actions.** For permission rules, cover each role that may do it and the closest role that may not. The tenancy test walks every route as an outsider; add a positive test for each new route.
- **Decision tables.** When several conditions combine (the IOC mode × who flags × Intel's decision), list the combinations and test each row.

## 3. Writing a good test

- **One behaviour per test,** and the name states it: `test_closed_board_refuses_new_cards`, or `it("keeps the dialog open when the action fails")`. A failing test's name should tell you what broke.
- **Arrange, act, assert,** separated by blank lines. Act once.
- **Assert on outcomes the user or caller can observe:** the response, the stored state through the API, what's on the screen, the calls made to a boundary. Don't assert on private helpers or internal state.
- **No logic in tests.** No `if`, no loops over cases (use `parametrize` / `it.each`), no try/except to make a test pass.
- **Realistic data.**
  - Build objects through the API helpers (`new_board`, `to_management`) and recorded samples.
  - Use the demo data for scenarios.
  - Never hard-code IDs.
- **Fakes at the boundaries only.** Fake the network, the model adapter, the clock, storage and the process runner. Never mock the unit under test or its internal collaborators: that tests the mock.
- **Deterministic.**
  - No `sleep` to wait for something; wait for the condition.
  - No dependence on the wall clock or on test order.
  - Seed any randomness.
  - Each test gets a fresh database and store.
- **Fast.** A slow test is marked `slow` and justified. The demo fixture is a known cost: prefer the bare `app` fixture when the demo isn't needed.

## 4. Regression tests

- **Every defect gets a regression test before it is fixed.** Write the test, watch it fail for the reason in the report, then fix the code and watch it pass.
- **Name the defect.**
  - Backend: put the test in `tests/regression/` or mark it `regression`, and say in its docstring what broke.
  - Frontend: include `regression` and the defect reference in the test name.
- **Test the behaviour, not the patch,** so the test still holds when the code is later refactored.

## 5. End-to-end tests

- **The crawl** (`e2e/crawl.spec.ts`) visits every page each demo user can reach and fails on any crash, failed load, server error, unexpected 4xx or stuck spinner. A new page only needs to be reachable by a link, or seeded in `seeds()`.
- **Journeys** (`e2e/flows.spec.ts`, or a spec of the feature's own) cover what people come to the product to do, as the people who do it: the report pipeline, the action-request lane, asking Gold, admin onboarding. A feature that gives someone a new task adds a journey for that task (§8). Write one journey per task, not one per screen.
- **Layout** (`e2e/layout.spec.ts`) checks what only real CSS shows, at the widths the app supports (§8). Component tests run without the stylesheets, so they can't.
- **Engines.** Every spec runs in Chromium in `web-e2e`. Firefox and WebKit run in `web-e2e-browsers`: at a merge when the branch changed CSS, the live stream, the map or the replay, and before every release.
- **Stable selectors.** Use roles, labels and visible text. Add `data-testid` only where users have nothing to see.
- **Self-check.** `e2e/harness.spec.ts` breaks pages on purpose to prove the watcher still notices. Keep it passing.

## 6. Coverage

- **Floors.**
  - Backend: 85% lines and branches (`fail_under` in `backend/pyproject.toml`).
  - Frontend: 80% lines, statements and functions, 75% branches (`vitest.config.ts`).
- **Coverage is a floor, not a goal.** It shows what is untested, not what is tested well. A covered line with no assertion about its effect is untested.
- **Raise the floors, never lower them.** Excluding code (`# pragma: no cover`, `/* v8 ignore next */`) needs a reason on the same line, and is for unreachable defensive code only.

## 7. Flaky tests

- **A flaky test is a defect.** Fix it at once, or quarantine it (skip it with a reason and a ticket) and fix it within the week.
- **Never "fix" flakiness with a longer sleep or a retry.** Find the race and wait for the real condition.

## 8. UI and UX tests for a feature

A feature that changes what people see or do ships with its own interface tests. They are written with the feature, not after it, and they run in the pipeline from then on.

| Test | Proves | Where |
|---|---|---|
| **States** | Each new screen and dialog draws its loading, error, empty, one-item, typical and heaviest states, and long text | Component tests |
| **The task** | A person can do what the feature is for, from start to finish, as each role that does it | A journey in `e2e/` |
| **Layout** | At 1440, 1280, 1000, 800 and 720 px wide, the page never scrolls sideways, nothing overlaps or is cut off, boxes side by side are one height, and the main action is on screen | `e2e/layout.spec.ts`, or the feature's own spec, with the helpers in `e2e/widths.ts`: `atEveryWidth`, `layoutProblems`, `withinWidth`, `unevenRows` |
| **Themes** | The screen reads well in the light and the dark theme | The crawl's axe check; `contrast.test.ts` for a new token |
| **Accessibility** | No serious or critical axe violation on a new page, dialog or drawer | The crawl for pages; the journey runs axe on what the crawl can't open |
| **Keyboard** | The task can be done without a mouse, focus is visible, and it returns when a dialog closes | The journey, once by keyboard |
| **Browsers** | The same in Chromium, Firefox and WebKit | `web-e2e`, and `web-e2e-browsers` (§5) |

- **UI tests ask whether the screen is drawn right. UX tests ask whether a person can do the job.** A feature needs both: a screen that draws perfectly and can't be used has failed.
- **Test with what the limits allow,** not three tidy rows: the longest list, the longest name, one unbroken string of 80 characters, every optional field filled, and every one empty.
- **Tests don't replace looking.** A change to what people see also passes the design review in [ux.md §4](ux.md#4-the-design-review).
- **What runs when.** While building a feature, run its own tests and `quick`. The `merge` profile runs before the branch joins `dev`, and the release steps run once before a release ([DEV.md](../../DEV.md#checks-and-the-local-pipeline)). A feature does not wait for the full release run, and it does not ship without its own tests.
- **People.** A feature that changes what a role does also updates that role's script in a `ux-testing/` story and `ux-testing/coverage.md` ([ux.md §5](ux.md#5-testing-with-people)).

## 9. A failing test is information

Tests exist to catch defects. A test that can't fail, or that was changed until it passed, is worse than no test: it reports safety that isn't there.

- **Find out why it fails before changing anything.** The code is wrong, the test is wrong, or the behaviour was changed on purpose. Say which in the commit message.
- **Never make a failing test pass by weakening it.** That rules out all of these:
  - deleting the assertion, the case or the test;
  - loosening the expectation until it matches what the code now does: `toBeTruthy()` for a value, `>= 0` for a count, a pattern that matches anything;
  - wrapping the failing part in an `if` or a `try`, or mocking the code under test;
  - `skip`, `xfail`, `it.skip`, `it.fails` or `test.fixme`, or an `it.only` left in;
  - a longer timeout, a sleep or a retry (§7);
  - lowering a coverage floor, widening a lint exception, or adding an entry to `e2e/a11y-known.json`.
- **A changed expectation is a changed behaviour.** When the new behaviour is intended, the test and SPEC.md change in the same commit, and the test pins the new behaviour as exactly as it pinned the old.
- **Every test has been seen to fail.** Write it before the code, or break the code on purpose once and watch the test catch it. A test that passes whatever the code does is fixed or deleted.
- **Every test asserts something a user or caller would notice** (§3). Not only that nothing was thrown, and not that a fake received what the test itself gave it.
- **Removing a test needs a reason** in the commit message: the behaviour is gone, or a named test covers it better.
- **Only two kinds of test are marked to fail or skip on purpose:** a known defect's test, listed in [known-defects.md](../known-defects.md), and a flaky test in quarantine (§7). Each carries its reason and its entry.
- **When you can't tell whether the test or the code is right, stop and ask** whoever owns the behaviour. Don't settle it in the direction that turns the run green.

## 10. Review checklist

- [ ] Normal use, errors, boundaries and edge cases are covered for the changed behaviour.
- [ ] A fixed defect has a regression test that failed before the fix.
- [ ] A new route has a positive permission test and is covered by the tenancy walk.
- [ ] A new screen has a component test, including its loading, error and empty states, and is reachable by the crawl.
- [ ] Anything people see has its UI and UX tests (§8) and has passed the design review ([ux.md §4](ux.md#4-the-design-review)).
- [ ] No test was weakened, skipped or removed to make the run pass (§9).
- [ ] Tests are named for behaviour, assert observable outcomes, and are deterministic.
- [ ] `python scripts/check.py` passes.
