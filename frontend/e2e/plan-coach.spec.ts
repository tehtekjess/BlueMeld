// The coach on a team's plan (SPEC 5): a hunter opens it, reviews the plan with the model off, and acts on a check,
// which opens the plan's own dialog filled in; Management does the same from its area; the whole task by keyboard; the
// panel at the five widths, with the most checks a review gives; and axe on the panel and the dialog over it, in both
// themes. The e2e server's model policy is off, so a review has its checks alone and asking gives way to why. Each
// journey works on a team made for it (plan-kit.ts), as the engines run at once.
/// <reference lib="dom" />
import type { Locator, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, allow } from "./fixtures";
import { as, asMember, clickForToast, closeOpened, newTeam, openAt, type Person, type RunTeam } from "./plan-kit";
import { atEveryWidth, layoutProblems } from "./widths";

test.afterEach(closeOpened);

const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;
const ASSUMPTION = "Only one mailbox was written to.";
const NO_MODEL = "No model is available under this organization's model policy, so this review has the checks alone.";

function panel(page: Page): Locator {
  return page.getByRole("dialog", { name: "Coach" });
}

/** The most presses of Tab it takes to reach a control in the panel. */
const MAX_TABS = 20;

/** Press Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < MAX_TABS; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

function checks(page: Page): Locator {
  return panel(page).getByRole("list", { name: "Checks" }).getByRole("listitem");
}

/** Open the coach from the plan's heading, and ask for a review. */
async function review(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Coach" }).click();
  await expect(panel(page)).toBeVisible();
  await panel(page).getByRole("button", { name: "Review the plan" }).click();
  await expect(panel(page).getByText(NO_MODEL)).toBeVisible();
}

/** A team of its own, with an assumption nothing tests. */
async function teamWithAssumption(browser: Parameters<typeof newTeam>[0], label: string): Promise<[RunTeam, Person]> {
  const team = await newTeam(browser, label);
  const lena = await asMember(browser, team, "lena");
  await lena.send("POST", `/workspaces/${team.id}/plan/known`, { kind: "assumption", text: ASSUMPTION });
  return [team, lena];
}

test("a hunter reviews the plan with the model off and suggests the question a check asks for, from the dialog it opens filled in", async ({
  browser,
}) => {
  allow(180_000);
  const [team, lena] = await teamWithAssumption(browser, "Coach team");
  await openAt(lena, HUNTER(team));
  const page = lena.page;

  await review(page);

  await expect(panel(page).getByText("Training mode")).toBeVisible(); // the demo's mode
  const untested = checks(page).filter({ hasText: `Nothing on the plan tests the assumption “${ASSUMPTION}”` });
  await expect(untested).toContainText("It read: What we know");
  await expect(panel(page).getByRole("textbox", { name: "Your question for the coach" })).toHaveCount(0);
  await expect(panel(page)).toContainText(
    "Asking needs a model, and none is available under this organization's model policy. An administrator sets the policy.",
  );

  await untested.getByRole("button", { name: "Suggest a question" }).click();
  const dialog = page.getByRole("dialog", { name: "Suggest a question" });
  await expect(dialog).toContainText(`It tests the assumption: ${ASSUMPTION}`);
  await dialog.getByRole("radio").first().check();
  await clickForToast(dialog.getByRole("button", { name: "Send for approval" }), page, "Question sent for approval");

  await expect(dialog).toBeHidden();
  await expect(untested).toContainText("A question that tests it waits for approval."); // the plan has moved on
  await expect(untested.getByRole("button")).toHaveCount(0);
  await expect(untested).toBeFocused(); // its button went, so the focus comes to the check
  lena.watcher.expectNone();
});

test("Management reviews a team's plan from its area and adds a hypothesis for a requirement nothing works toward", async ({
  browser,
}) => {
  allow(180_000);
  const team = await newTeam(browser, "Coach area team");
  const mara = await as(browser, "mara");
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;

  await review(page);

  const requirement = checks(page).filter({ hasText: "Nothing on the plan works toward requirement" }).first();
  await expect(requirement).toContainText("It read: What Management needs to know, and what sits under it");
  await requirement.getByRole("button", { name: "Add a hypothesis" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a hypothesis" });
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(1); // the requirement, ticked
  mara.watcher.expectNone();
});

test("the whole task by keyboard: Coach, Review the plan, a check's button, and Escape back out a layer at a time", async ({
  browser,
}) => {
  allow(180_000);
  const [team, lena] = await teamWithAssumption(browser, "Coach keys team");
  await openAt(lena, HUNTER(team));
  const page = lena.page;
  const coach = page.getByRole("button", { name: "Coach" });

  await coach.focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeFocused();
  const start = panel(page).getByRole("button", { name: "Review the plan" });
  await tabTo(page, start);
  await page.keyboard.press("Enter");
  const act = checks(page).first().getByRole("button");
  await expect(act).toBeVisible();
  await tabTo(page, act);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Suggest a question" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Suggest a question" })).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await expect(act).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(coach).toBeFocused();
  lena.watcher.expectNone();
});

/** What only the drawer can get wrong at a width: it scrolls sideways, it or something in it reaches past either edge
 * of the window, or its close button or its first action is out of view. */
async function drawerProblems(page: Page): Promise<string[]> {
  const found = await panel(page).evaluate((drawer) => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const body = drawer.querySelector(".side-drawer-body");
    if (body && body.scrollWidth > body.clientWidth + 1) out.push(`the panel scrolls sideways (${body.scrollWidth}px)`);
    const outside = (e: Element): boolean => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.left < -1 || r.right > width + 1);
    };
    const past = [drawer, ...Array.from(drawer.querySelectorAll("*"))].filter(outside);
    if (past.length) out.push(`${past.length} element(s) of the panel reach past the window's edges`);
    return out;
  });
  for (const name of ["Close Coach", "Review again"]) {
    const box = await panel(page).getByRole("button", { name }).boundingBox();
    const size = page.viewportSize();
    if (!box || !size || box.y + box.height > size.height) found.push(`${name} is out of view`);
  }
  return [...found, ...(await layoutProblems(page))];
}

test("the panel holds at every width, on a plan with many checks and long words", async ({ browser }) => {
  allow(240_000);
  const team = await newTeam(browser, "Coach layout team");
  const lena = await asMember(browser, team, "lena");
  const unbroken = "a1b2c3d4".repeat(10);
  for (let i = 0; i < 12; i++) {
    const text =
      i % 3 === 0
        ? `Beacon ${unbroken} ${i}`
        : `The actor kept the same foothold on host group ${i} after the reset, by a task that ran each night.`;
    await lena.send("POST", `/workspaces/${team.id}/plan/known`, { kind: "assumption", text });
  }
  await openAt(lena, HUNTER(team));
  await review(lena.page);
  await expect(checks(lena.page)).not.toHaveCount(0);

  expect(await atEveryWidth(lena.page, () => drawerProblems(lena.page))).toEqual([]);
  lena.watcher.expectNone();
});

test("the panel, and a dialog opened from it, pass axe in both themes", async ({ browser, browserName }, info) => {
  allow(240_000);
  const [team, lena] = await teamWithAssumption(browser, "Coach axe team");
  await openAt(lena, HUNTER(team));
  const page = lena.page;
  const known = loadKnown();
  const where = { user: "lena", browser: browserName };
  const found: A11yViolation[] = [];

  await page.getByRole("button", { name: "Coach" }).click();
  await expect(panel(page).getByRole("button", { name: "Review the plan" })).toBeVisible();
  found.push(...(await scanThemes(page, where, known))); // before a review
  await panel(page).getByRole("button", { name: "Review the plan" }).click();
  await expect(panel(page).getByText(NO_MODEL)).toBeVisible();
  found.push(...(await scanThemes(page, where, known))); // a review with its checks
  await checks(page).first().getByRole("button").click();
  await expect(page.getByRole("dialog", { name: "Suggest a question" })).toBeVisible();
  found.push(...(await scanThemes(page, where, known))); // the dialog over the panel

  save(info, "plan-coach", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  lena.watcher.expectNone();
});
