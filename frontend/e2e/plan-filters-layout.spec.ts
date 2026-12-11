// The plan's filters, the tactics it doesn't expect and its tested assumptions, as only a browser with the real
// stylesheets shows them (SPEC 2.21): narrowed with every filter on, at the five widths the app supports; a tactic not
// expected with the longest reason; an assumption with a long question; the requirement filter's menu open at the
// narrowest width and the widest; and those states under axe, in both themes. The journeys are in plan-filters.spec.ts
// and plan-tactics.spec.ts.
/// <reference lib="dom" />
import type { Browser, Locator, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, allow } from "./fixtures";
import {
  addHypothesis,
  addMenu,
  addQuestion,
  arrange,
  as,
  asMember,
  cell,
  closeOpened,
  filters,
  list,
  newTeam,
  onScreen,
  openAt,
  own,
  planProblems,
  requirementButton,
  requirements,
  tick,
  toggle,
  type Person,
  type RunTeam,
} from "./plan-kit";
import { atEveryWidth, layoutProblems, unevenRows, withinWidth } from "./widths";

test.afterEach(closeOpened);

const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;

/** A sentence at the limit's scale. */
const LONG =
  "Which of the finance share's folders did the actor read before the archive was built, and did any of them hold card or payroll data that the regulator must be told about within the 72 hours?";
/** One unbroken string of 80 characters. */
const UNBROKEN = "a1b2c3d4".repeat(10);
/** The longest reason a tactic can have: 300 characters, in sentences; and one unbroken word of 300. */
const REASON = `${LONG} ${LONG}`.slice(0, 300);
const REASON_WORD = "a1b2c3d4".repeat(37) + "a1b2";
const HYPOTHESES = 8;
const QUESTIONS = 30;

// ---- the plan, narrowed ----

/** What the i-th question says: now and then a long sentence, or an unbroken string. */
function words(i: number, team: RunTeam): string {
  if (i % 7 === 0) return `${LONG} (q${i}, ${team.name})`;
  if (i % 11 === 0) return `Beacon ${UNBROKEN} (q${i}, ${team.name})`;
  return `Question ${i}: which hosts in group ${i} were reached (${team.name})?`;
}

/** A plan with questions at every priority under eight hypotheses and straight under requirements, a third of them
 * Pat's, a fourth answered, some with long words. */
async function dressedPlan(mara: Person, team: RunTeam): Promise<string> {
  const catalog = (
    (await (await mara.page.request.get(`/v1/workspaces/${team.id}/plan/list`)).json()) as {
      tactics: { id: string; name: string }[];
    }
  ).tactics;
  const tactics = catalog.map((t) => t.id);
  const reqs = (await requirements(mara, team)).map((r) => r.id);
  const hyps: string[] = [];
  for (let i = 0; i < HYPOTHESES; i++)
    hyps.push(
      await addHypothesis(mara, team, {
        tactic: tactics[i % tactics.length]!,
        text: i % 3 === 0 ? `${LONG} (${i})` : `Hypothesis ${i}: host group ${i} was reached (${team.name})`,
        requirement_ids: reqs.slice(0, 1 + (i % 3)),
      }),
    );
  for (let i = 0; i < QUESTIONS; i++) {
    const under = i % 10 === 9 ? { requirement_id: reqs[i % reqs.length]! } : { hypothesis_id: hyps[i % hyps.length]! };
    const id = await addQuestion(mara, team, {
      text: words(i, team),
      level: (["high", "medium", "low"] as const)[i % 3]!,
      ...under,
    });
    if (i % 3 === 0) await own(mara, team, id, "Pat Planner");
    if (i % 4 === 0)
      await mara.send("POST", `/workspaces/${team.id}/plan/questions/${id}/answer`, {
        text: i % 8 === 0 ? LONG : UNBROKEN,
      });
  }
  return catalog[3]!.name; // under it is one of Pat's that is still open, under the first requirement
}

/** The filters stay one height side by side, and the plan holds at the width the page is now. */
async function filterProblems(page: Page, action: Locator): Promise<string[]> {
  return [
    ...(await planProblems(page, action, "Suggest for the plan")),
    ...(await unevenRows(filters(page).locator(".btn-toggle"), "the filters")),
    ...(await unevenRows(page.locator(".plan-tactic-grid > li"), "the tactics' cells")),
  ];
}

/** Turn every filter on: still open, mine, the first two requirements and, from the strip, a tactic. */
async function narrow(page: Page, tactic: string): Promise<void> {
  await toggle(page, "Still open").click();
  await toggle(page, "Mine").click();
  await requirementButton(page).click();
  const box = page.getByRole("group", { name: "Only what would help answer" });
  await tick(box.getByRole("checkbox").nth(0));
  await tick(box.getByRole("checkbox").nth(1));
  await page.keyboard.press("Escape");
  await expect(requirementButton(page)).toHaveText("2 requirements");
  await cell(page, tactic).click();
  await expect(toggle(page, `Only ${tactic}`)).toHaveAttribute("aria-pressed", "true");
}

test("the plan narrowed by every filter holds at every width, by tactic and by priority, with something shown and with nothing", async ({
  browser,
}) => {
  allow(420_000);
  const team = await newTeam(browser, "Narrow team");
  const mara = await as(browser, "mara");
  const pat = await asMember(browser, team, "pat");
  const shown = await dressedPlan(mara, team);
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const action = addMenu(page, false);
  await expect(list(page).getByRole("article")).toHaveCount(HYPOTHESES);

  // all of them on, with a tactic that has something left
  await narrow(page, shown);
  await expect(list(page).getByRole("listitem").first()).toBeVisible(); // something is left to lay out
  await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();
  await expect(page.locator(".plan-list-head > .plan-meta")).toContainText("shown");
  const byTactic = await atEveryWidth(page, () => filterProblems(page, action));
  await arrange(page, "By priority");
  const byPriority = await atEveryWidth(page, () => filterProblems(page, action));

  // a tactic that nothing of Pat's is under: the way back is in view
  await cell(page, "Impact").click();
  await expect(list(page).getByRole("button", { name: "Show the whole plan" })).toBeVisible();
  const back = list(page).getByRole("button", { name: "Show the whole plan" });
  const nothing = await atEveryWidth(page, async () => [
    ...(await filterProblems(page, action)),
    ...((await withinWidth(back)) ? [] : ["Show the whole plan is outside the window"]),
  ]);

  expect(byTactic).toEqual([]);
  expect(byPriority).toEqual([]);
  expect(nothing).toEqual([]);
  pat.watcher.expectNone();
});

// ---- a tactic not expected ----

test("a tactic not expected holds at every width with the longest reason, as sentences and as one unbroken word, and its dialog's buttons stay in view", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Reason team");
  const mara = await as(browser, "mara");
  await mara.send("PUT", `/workspaces/${team.id}/plan/tactics/persistence/not-expected`, { reason: REASON });
  await mara.send("PUT", `/workspaces/${team.id}/plan/tactics/discovery/not-expected`, { reason: REASON_WORD });
  await addHypothesis(mara, team, { tactic: "execution", text: `The actor ran a macro (${team.name})` });
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;
  const action = addMenu(page, true);
  expect(REASON).toHaveLength(300);
  expect(REASON_WORD).toHaveLength(300);

  const found: string[] = [];
  for (const [tactic, reason] of [
    ["Persistence", REASON],
    ["Discovery", REASON_WORD],
  ] as const) {
    await cell(page, tactic).click();
    await expect(page.locator(".plan-none").filter({ hasText: reason })).toBeVisible();
    const problems = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));
    found.push(...problems.map((p) => `${tactic}: ${p}`));
    // the strip's cells stay one height beside each other
    found.push(
      ...(await atEveryWidth(page, () => unevenRows(page.locator(".plan-tactic-grid > li"), "the tactics' cells"))),
    );

    // its dialog, with the reason in it: nothing runs out of the window, and its buttons are in view
    await page.getByRole("button", { name: "Change the reason" }).click();
    const dialog = page.getByRole("dialog", { name: `Why ${tactic} is not expected` });
    await expect(dialog.getByRole("textbox", { name: "Why the team expects nothing here" })).toHaveValue(reason);
    const dialogProblems = await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await onScreen(dialog.getByRole("button", { name: "Save the reason" }), "Save the reason")),
      ...(await onScreen(dialog.getByRole("button", { name: "Cancel" }), "Cancel")),
    ]);
    found.push(...dialogProblems.map((p) => `${tactic}'s dialog: ${p}`));
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  expect(found).toEqual([]);
  mara.watcher.expectNone();
});

// ---- an assumption turned into a question ----

/** The assumptions' column holds what is in it: nothing past its edge, and what tests an assumption on one line. */
async function knownProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const col of Array.from(document.querySelectorAll<HTMLElement>(".plan-know-col"))) {
      const edge = col.getBoundingClientRect().right + 1;
      for (const e of Array.from(col.querySelectorAll<HTMLElement>("*"))) {
        const r = e.getBoundingClientRect();
        if (r.width > 0 && r.right > edge) out.push(`${e.tagName.toLowerCase()}.${e.className} runs out of its column`);
      }
    }
    for (const a of Array.from(document.querySelectorAll<HTMLElement>(".plan-know-test a"))) {
      const line = parseFloat(getComputedStyle(a).lineHeight) || a.getBoundingClientRect().height;
      if (a.getBoundingClientRect().height > line * 1.5) out.push("what tests an assumption is on more than one line");
    }
    return out.slice(0, 5);
  });
}

/** A question of the limit's length, with a long sentence, an unbroken string and an ordinary ending. */
const LONG_QUESTION = `${LONG} ${UNBROKEN} ${LONG} ${LONG} ${LONG} ${LONG}`.slice(0, 1000);

test("an assumption with a long question holds at every width: what tests it on one line, its dialog and its row", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Assumption team");
  const mara = await as(browser, "mara");
  const under = `The actor used a valid account to reach FS-01 (${team.name})`;
  await addHypothesis(mara, team, { tactic: "initial-access", text: under });
  const assumed = `${LONG} ${UNBROKEN} (${team.name})`;
  for (const text of [assumed, `Nobody else used the finance share that week (${team.name})`])
    await mara.send("POST", `/workspaces/${team.id}/plan/known`, { kind: "assumption", text });
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;
  const action = addMenu(page, true);
  const item = page.getByRole("list", { name: "Assumptions" }).getByRole("listitem").filter({ hasText: UNBROKEN });

  // before: what offers a question, at every width
  const before = await atEveryWidth(page, async () => [
    ...(await planProblems(page, action, "Add to the plan")),
    ...(await knownProblems(page)),
    ...(await unevenRows(page.locator(".plan-know > .plan-know-col"), "the facts and the assumptions")),
  ]);

  // its dialog, with the assumption's words and the question's
  await item.getByRole("button", { name: "Turn into a question" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a question" });
  await dialog.getByRole("textbox", { name: "What the team needs to find out" }).fill(LONG_QUESTION);
  await dialog.getByRole("radio", { name: under }).check();
  const inDialog = await atEveryWidth(page, async () => [
    ...(await layoutProblems(page)),
    ...(await onScreen(dialog.getByRole("button", { name: "Add", exact: true }), "Add")),
    ...(await onScreen(dialog.getByRole("button", { name: "Cancel" }), "Cancel")),
  ]);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();

  // after: the question tests it, in its line
  const tested = item.getByRole("link", { name: LONG_QUESTION });
  await expect(tested).toBeVisible();
  const after = await atEveryWidth(page, async () => [
    ...(await planProblems(page, action, "Add to the plan")),
    ...(await knownProblems(page)),
    ...(await unevenRows(page.locator(".plan-know > .plan-know-col"), "the facts and the assumptions")),
  ]);
  await expect(tested).toHaveAttribute("title", LONG_QUESTION);

  expect(before).toEqual([]);
  expect(inDialog).toEqual([]);
  expect(after).toEqual([]);
  mara.watcher.expectNone();
});

// ---- the requirement filter's menu ----

test("the requirement filter's menu opens inside the window at the narrowest width and at the widest", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Menu team");
  const mara = await as(browser, "mara");
  const pat = await asMember(browser, team, "pat");
  await dressedPlan(mara, team);
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const found: string[] = [];
  for (const width of [720, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const button = requirementButton(page);
    // the list's heading at the top of the window, as the line at the top of the page brings it
    await page
      .getByRole("heading", { name: "Hypotheses and questions" })
      .evaluate((h) => h.scrollIntoView({ block: "start" }));
    await button.click();
    const box = page.getByRole("group", { name: "Only what would help answer" });
    await expect(box).toBeVisible();
    const menu = page.locator(".filter-menu");
    found.push(...(await onScreen(menu, `the menu at ${width}px`)));
    if (!(await withinWidth(menu))) found.push(`the menu at ${width}px is wider than the window`);
    found.push(...(await layoutProblems(page)).map((p) => `${width}px: ${p}`));
    // a long list has its filter box in view, and its items inside the menu's own width
    const edge = (await menu.boundingBox())!;
    for (const item of await box.getByRole("checkbox").all()) {
      const at = await item.boundingBox();
      if (at && (at.x < edge.x - 1 || at.x + at.width > edge.x + edge.width + 1))
        found.push(`${width}px: a requirement's box is outside the menu`);
    }
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

// ---- accessibility ----

/** Who looks at the page, and what to scan it as. */
async function scanner(browser: Browser, browserName: string, who: "pat" | "mara", team: RunTeam) {
  const person = who === "pat" ? await asMember(browser, team, "pat") : await as(browser, "mara");
  await openAt(person, who === "pat" ? HUNTER(team) : MANAGEMENT(team));
  const known = loadKnown();
  const found: A11yViolation[] = [];
  const scan = async (): Promise<void> =>
    void found.push(...(await scanThemes(person.page, { user: who, browser: browserName }, known)));
  return { person, found, scan };
}

test("the plan narrowed, and the requirement filter open, pass axe in both themes, for a hunter", async ({
  browser,
  browserName,
}, info) => {
  allow(420_000);
  const team = await newTeam(browser, "Axe team");
  const mara = await as(browser, "mara");
  const shown = await dressedPlan(mara, team);
  const { person, found, scan } = await scanner(browser, browserName, "pat", team);
  const page = person.page;

  await scan(); // the whole plan, with its filters
  await requirementButton(page).click();
  await expect(page.getByRole("group", { name: "Only what would help answer" })).toBeVisible();
  await scan(); // the requirement filter open, nothing ticked
  await tick(page.getByRole("group", { name: "Only what would help answer" }).getByRole("checkbox").nth(0));
  await scan(); // with one ticked
  await page.keyboard.press("Escape");
  await toggle(page, "Still open").click();
  await toggle(page, "Mine").click();
  await cell(page, shown).click();
  await expect(list(page).getByRole("listitem").first()).toBeVisible();
  await scan(); // narrowed by tactic, with every filter on
  await arrange(page, "By priority");
  await scan(); // narrowed by priority
  await cell(page, "Impact").click();
  await expect(list(page).getByRole("button", { name: "Show the whole plan" })).toBeVisible();
  await scan(); // and with nothing left

  save(info, "plan-filters-hunter", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  person.watcher.expectNone();
});

test("a tactic not expected, its dialogs and an assumption tested by a question pass axe in both themes, for Management", async ({
  browser,
  browserName,
}, info) => {
  allow(240_000);
  const team = await newTeam(browser, "Axe team");
  const mara = await as(browser, "mara");
  const hyp = await addHypothesis(mara, team, {
    tactic: "collection",
    text: `The actor staged data on FS-01 (${team.name})`,
  });
  await mara.send("PUT", `/workspaces/${team.id}/plan/tactics/persistence/not-expected`, { reason: REASON });
  const known = await mara.send<{ id: string }>("POST", `/workspaces/${team.id}/plan/known`, {
    kind: "assumption",
    text: `Nobody else used the finance share that week (${team.name})`,
  });
  await mara.send("POST", `/workspaces/${team.id}/plan/questions`, {
    text: `Who else opened the finance share that week (${team.name})?`,
    hypothesis_id: hyp,
    known_id: known.id,
  });
  await mara.send("POST", `/workspaces/${team.id}/plan/known`, {
    kind: "assumption",
    text: `The archive was built on FS-01 alone (${team.name})`,
  });
  const { person, found, scan } = await scanner(browser, browserName, "mara", team);
  const page = person.page;

  await scan(); // the strip with a tactic not expected, an assumption tested and one that is not
  await cell(page, "Persistence").click();
  await scan(); // the tactic chosen: why it is not expected
  await page.getByRole("button", { name: "Change the reason" }).click();
  await scan(); // the dialog
  await page.keyboard.press("Escape");
  await cell(page, "Discovery").click();
  await page.getByRole("button", { name: "Mark as not expected" }).click();
  await expect(page.getByRole("dialog", { name: "Mark Discovery as not expected" })).toBeVisible();
  await scan(); // marking one
  await page.keyboard.press("Escape");
  await page
    .getByRole("list", { name: "Assumptions" })
    .getByRole("listitem")
    .filter({ hasText: "archive was built" })
    .getByRole("button", { name: "Turn into a question" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Add a question" }).getByText("It tests the assumption:"),
  ).toBeVisible();
  await scan(); // turning an assumption into a question
  await page.keyboard.press("Escape");

  save(info, "plan-tactics-management", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  person.watcher.expectNone();
});
