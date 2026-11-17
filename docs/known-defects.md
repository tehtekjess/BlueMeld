# Known defects

Known defects that aren't fixed yet. Each is pinned so it can't be forgotten or fixed by accident:

- **The code** carries a `TODO(KD-n)` comment at the cause, saying what goes wrong.
- **A test** describes the correct behaviour and is marked to pass only while the defect exists: `it.fails(…)` in Vitest, `@pytest.mark.xfail(strict=True, …)` in pytest. Its name or reason includes the ID. Entries without a test say so.

**To fix one:** make the change, remove the `it.fails` / `xfail` marker so the test becomes an ordinary regression test (put `regression` and the ID in its name, testing.md §4), delete the `TODO(KD-n)` comment, and delete the entry here. `grep -rn "KD-12"` finds every place an ID appears.

**Severity**:
- **High**: loses or corrupts data, or weakens security.
- **Medium**: a feature misbehaves or misleads the user.
- **Low**: cosmetic, or an edge case with a workaround.

## Open defects

None. Every defect found so far is fixed, KD-57 included: the 51 from the clean-up (KD-1 to KD-51) and those the release bug hunts found. Each one's test is now an ordinary regression test that names its ID; `grep -rn "regression KD-" frontend/src` and `grep -rn "KD-" backend/tests` find them. New defects continue the numbering from KD-59 (KD-58 is the highest used so far).

## Awaiting a product decision

These work as coded, but a reviewer thinks they may be wrong. They change only after the product decides; until then a test pins the current behaviour (`xfail(strict=True)` with "needs a product decision" in its reason).

None. KD-52 to KD-56 and KD-58 were decided on 2026-10-04; each test that pinned them is now a regression test for the decided behaviour.
