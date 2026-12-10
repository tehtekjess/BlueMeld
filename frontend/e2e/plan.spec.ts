// A team's plan, its top (SPEC 2.21): the working theory and what the team knows, on the demo's Blue team 1. Its
// layout at every supported width, a team member's work on it by keyboard, and accessibility in what the crawl
// can't open (the versions dialog, a row's editor and menu, the confirmation).
import type { APIRequestContext, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize } from "./a11y";
import { test, expect, signIn, settle, type Watcher } from "./fixtures";
import { atEveryWidth, layoutProblems, unevenRows } from "./widths";

async function teamOf(request: APIRequestContext): Promise<string> {
  const me = (await (await request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  return me.workspaces[0]!.id;
}

async function openPlan(page: Page, watcher: Watcher, ws: string): Promise<void> {
  await page.goto(`/app/w/${ws}/plan`);
  await settle(page, watcher);
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
}

test("the plan's top holds at every width, its two lists side by side at one height", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  await openPlan(page, watcher, await teamOf(context.request));

  const found = await atEveryWidth(page, async () => [
    ...(await layoutProblems(page)),
    ...(await unevenRows(page.locator(".plan-know > .plan-know-col"), "the facts and the assumptions")),
  ]);

  expect(found).toEqual([]);
  watcher.expectNone();
});

test("a team member adds a fact and gives it a source, by keyboard", async ({ page, context, watcher }) => {
  await signIn(context, "alice");
  await openPlan(page, watcher, await teamOf(context.request));
  const fact = `FS-02 holds the payroll share (${Date.now()}).`;

  await page.getByRole("textbox", { name: "Add a fact" }).focus();
  await page.keyboard.type(fact);
  await page.keyboard.press("Enter");
  const row = page.getByRole("list", { name: "Facts" }).getByRole("listitem").filter({ hasText: fact });
  await expect(row).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Add a fact" })).toHaveValue("");

  await row.getByRole("button", { name: "Add one" }).focus(); // "No source yet · Add one"
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Source" })).toBeFocused();
  await page.keyboard.type("Share listing on FS-02");
  await page.getByRole("button", { name: "Save" }).focus();
  await page.keyboard.press("Enter");

  await expect(row.getByText("Share listing on FS-02", { exact: false })).toBeVisible(); // this run's fact
  watcher.expectNone();
});

test("the working theory's earlier versions open and close by keyboard, the focus going back", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  await openPlan(page, watcher, await teamOf(context.request));
  const earlier = page.getByRole("button", { name: /earlier versions?$/ });

  await earlier.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Versions of the working theory" });
  await expect(dialog.getByRole("listitem").first()).toContainText("Current");
  await page.keyboard.press("Escape");

  await expect(dialog).toBeHidden();
  await expect(earlier).toBeFocused();
  watcher.expectNone();
});

test("the plan's dialogs, editors and menus pass axe in both themes", async ({
  page,
  context,
  watcher,
  browserName,
}, info) => {
  await signIn(context, "lee");
  await openPlan(page, watcher, await teamOf(context.request));
  const known = loadKnown();
  const where = { user: "lee", browser: browserName };
  const found = [];

  found.push(...(await scanThemes(page, where, known)));
  await page.getByRole("button", { name: /earlier versions?$/ }).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Suggest a change", exact: true }).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.getByRole("button", { name: "Cancel" }).click();
  const assumption = page.getByRole("list", { name: "Assumptions" }).getByRole("listitem").first();
  await assumption.getByRole("button", { name: "More actions" }).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.getByRole("button", { name: "Remove…" }).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");

  save(info, "plan-top", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  watcher.expectNone();
});
