// The requirements on a team's plan (SPEC 2.19, 2.21) on the demo: a team member suggests one, Management approves
// it, the Intel cell answers it for the team, and the team reads that answer on its plan. Also the Requirements page,
// with a suggestion waiting, at every width, and the plan's requirement dialogs under axe.
import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize } from "./a11y";
import { test, expect, signIn, settle, slowdown, Watcher, type Who } from "./fixtures";
import { atEveryWidth, layoutProblems } from "./widths";

/** Each journey's contexts, closed after the test: an open page holds a live-update stream (see flows.spec.ts). */
const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function as(browser: Browser, who: Who): Promise<{ page: Page; watcher: Watcher; request: APIRequestContext }> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  opened.push(context);
  await signIn(context, who);
  const page = await context.newPage();
  return { page, watcher: new Watcher(page), request: context.request };
}

async function teamOf(request: APIRequestContext): Promise<{ id: string; name: string }> {
  const me = (await (await request.get("/v1/me")).json()) as { workspaces: { id: string; name: string }[] };
  return me.workspaces[0]!;
}

/** How long a toast may take to appear after its click (scaled for the engine). */
const TOAST_WAIT_MS = 15_000;

/** Click `button` and expect a toast saying `text`; the wait starts first, as a toast shows for 3 s. */
async function clickForToast(button: Locator, page: Page, text: string): Promise<void> {
  const shown = page
    .locator(".toasts .toast")
    .filter({ hasText: text })
    .first()
    .waitFor({ timeout: TOAST_WAIT_MS * slowdown() });
  await Promise.all([shown, button.click()]);
}

async function openPlan(page: Page, watcher: Watcher, ws: string): Promise<Locator> {
  await page.goto(`/app/w/${ws}/plan`);
  await settle(page, watcher);
  const block = page.locator("section.plan-block").filter({ has: page.getByRole("list", { name: "Requirements" }) });
  await expect(block).toBeVisible();
  return block;
}

test("a team member suggests a requirement, Management approves it, and the Intel cell answers it for the team", async ({
  browser,
}) => {
  const asked = `Did the actor reach the print server? (${test.info().project.name})`;
  const lee = await as(browser, "lee");
  const team = await teamOf(lee.request);

  // Lee suggests it on the plan
  let block = await openPlan(lee.page, lee.watcher, team.id);
  await block.getByRole("button", { name: "Suggest a requirement" }).click();
  const suggest = lee.page.getByRole("dialog", { name: "Suggest a requirement" });
  await suggest.getByRole("textbox", { name: "What needs to be known" }).fill(asked);
  await suggest.getByRole("textbox", { name: "Why it matters" }).fill("Whether to rebuild it.");
  await clickForToast(
    suggest.getByRole("button", { name: "Send for approval" }),
    lee.page,
    "Requirement sent for approval",
  );
  await expect(block.getByRole("list", { name: "Suggested requirements" }).getByText(asked)).toBeVisible();

  // Mara approves it on Management's Requirements page
  const mara = await as(browser, "mara");
  await mara.page.goto("/management/requirements");
  await settle(mara.page, mara.watcher);
  const waiting = mara.page.getByRole("region", { name: /^Waiting for approval/ });
  const row = waiting.getByRole("listitem").filter({ hasText: asked });
  await clickForToast(
    row.getByRole("button", { name: "Approve" }),
    mara.page,
    "Requirement approved: it is on the list",
  );
  await expect(mara.page.locator(".req-list .req-text", { hasText: asked })).toBeVisible();

  // Ian answers it for Lee's team in the Intel console
  const ian = await as(browser, "ian");
  await ian.page.goto("/intel/requirements");
  await settle(ian.page, ian.watcher);
  const listed = ian.page.getByRole("listitem").filter({ has: ian.page.getByText(asked, { exact: true }) });
  await listed.getByRole("button", { name: "Answer", exact: true }).click();
  const answer = ian.page.getByRole("dialog", { name: "Answer the requirement" });
  await answer.getByRole("combobox", { name: "For" }).selectOption({ label: team.name });
  await answer
    .getByRole("textbox", { name: "Answer" })
    .fill("No: the print server's logs show no sign-in from WKS-FIN-07.");
  await answer.getByRole("tab", { name: "High confidence" }).click();
  await clickForToast(answer.getByRole("button", { name: "Save the answer" }), ian.page, "Answer saved");

  // Lee reads the team's answer on the plan
  block = await openPlan(lee.page, lee.watcher, team.id);
  const line = block.getByRole("list", { name: "Requirements" }).getByRole("listitem").filter({ hasText: asked });
  await expect(line.getByText(`Answered for ${team.name} · High confidence`)).toBeVisible();
  await line.getByRole("button").click();
  const details = lee.page.getByRole("dialog", { name: /^Requirement \d+$/ });
  await expect(details.getByText("No: the print server's logs show no sign-in from WKS-FIN-07.")).toBeVisible();
  await expect(details.getByText("Whether to rebuild it.")).toBeVisible();
  await expect(details.getByText("Not answered yet.")).toBeVisible(); // the incident's answer

  for (const who of [lee, mara, ian]) who.watcher.expectNone();
});

test("the Requirements page, with suggestions waiting, holds at every width", async ({ page, context, watcher }) => {
  await signIn(context, "mara");
  await page.goto("/management/requirements");
  await settle(page, watcher);
  await expect(page.getByRole("region", { name: /^Waiting for approval/ })).toBeVisible();

  const found = await atEveryWidth(page, () => layoutProblems(page));

  expect(found).toEqual([]);
  watcher.expectNone();
});

test("the plan's requirement dialogs pass axe in both themes", async ({
  page,
  context,
  watcher,
  browserName,
}, info) => {
  await signIn(context, "lee");
  const block = await openPlan(page, watcher, (await teamOf(context.request)).id);
  const known = loadKnown();
  const where = { user: "lee", browser: browserName };
  const found = [];

  found.push(...(await scanThemes(page, where, known)));
  await block.getByRole("list", { name: "Requirements" }).getByRole("button").nth(1).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");
  await block.getByRole("list", { name: "Suggested requirements" }).getByRole("button").first().click();
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");
  await block.getByRole("button", { name: "Suggest a requirement" }).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");

  save(info, "plan-requirements", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  watcher.expectNone();
});
