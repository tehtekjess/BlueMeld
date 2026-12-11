// A team's plan in Management and the Intel console (SPEC 2.21), on the demo. A member of a team made for this run lands
// on its plan and suggests a working theory; Management opens Plans, picks the team and approves it; the member sees it
// live. The Intel cell opens a team's plan from the picker. Also both areas' plan at every width.
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { test, expect, signIn, settle, slowdown, teamCode, Watcher, type Who } from "./fixtures";
import { atEveryWidth, layoutProblems, unevenRows } from "./widths";

/** Each journey's contexts, closed after the test: an open page holds a live-update stream (see flows.spec.ts). */
const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

interface Person {
  page: Page;
  watcher: Watcher;
}

async function open(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  opened.push(context);
  return context;
}

async function as(browser: Browser, who: Who): Promise<Person> {
  const context = await open(browser);
  await signIn(context, who);
  const page = await context.newPage();
  return { page, watcher: new Watcher(page) };
}

interface RunTeam {
  id: string;
  name: string;
  email: string;
  password: string;
}

/** A team with one member, new for this run: the engines run at once, and a team has one working theory. */
async function newTeam(browser: Browser): Promise<RunTeam> {
  const context = await open(browser);
  await signIn(context, "admin");
  const me = (await (await context.request.get("/v1/me")).json()) as { csrf_token: string };
  const headers = { "X-CSRF-Token": me.csrf_token };
  const stamp = `${Date.now()}-${test.info().project.name}`;
  const name = `Plan team ${stamp}`;
  const made = await context.request.post("/v1/admin/workspaces", { data: { name, code: teamCode() }, headers });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = (await made.json()) as { id: string };
  const email = `pat-${stamp}@demo.test`.toLowerCase();
  const password = `plan-pass-${stamp}`;
  const person = await context.request.post("/v1/admin/users", {
    data: { display_name: "Pat Planner", email, password, roles: [{ role: "investigator", workspace_id: id }] },
    headers,
  });
  expect(person.ok(), await person.text()).toBeTruthy();
  return { id, name, email, password };
}

async function asMember(browser: Browser, team: RunTeam): Promise<Person> {
  const context = await open(browser);
  const r = await context.request.post("/v1/auth/login", { data: { email: team.email, password: team.password } });
  expect(r.ok(), await r.text()).toBeTruthy();
  const page = await context.newPage();
  return { page, watcher: new Watcher(page) };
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

/** The working theory's block on the open plan. */
function theoryBlock(page: Page): Locator {
  return page.locator("section.plan-block").filter({ has: page.getByRole("button", { name: "Working theory" }) });
}

test("a member suggests the working theory on the team's plan, and Management approves it from Plans", async ({
  browser,
}) => {
  const team = await newTeam(browser);
  const theory = `The actor came in through the VPN appliance, then moved to the file servers (${team.name}).`;

  // the member lands on the team's plan, empty, and suggests a working theory
  const pat = await asMember(browser, team);
  await pat.page.goto("/app/");
  await pat.page.waitForURL(`**/app/w/${team.id}/plan`);
  await settle(pat.page, pat.watcher);
  await pat.page.getByRole("button", { name: "Suggest a working theory" }).click();
  await pat.page.getByRole("textbox", { name: "Working theory" }).fill(theory);
  await clickForToast(pat.page.getByRole("button", { name: "Send for approval" }), pat.page, "Sent for approval");

  // Mara opens Plans, picks the team, and approves it
  const mara = await as(browser, "mara");
  await mara.page.goto("/management/plan");
  await settle(mara.page, mara.watcher);
  // Plans counts the teams with a change waiting, and the picker marks this one
  await expect(
    mara.page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Plans \d+$/ }),
  ).toBeVisible();
  const picker = mara.page.getByRole("combobox", { name: "Blue team" });
  await picker.selectOption({ label: `${team.name} · change waiting` });
  await mara.page.waitForURL(`**/management/plan/${team.id}`);
  await settle(mara.page, mara.watcher);
  await expect(mara.page.getByRole("heading", { level: 1 })).toHaveText(`Plan · ${team.name}`);
  const block = theoryBlock(mara.page);
  await expect(block.getByText("Waiting for approval")).toBeVisible();
  await expect(block.getByText(theory)).toBeVisible();
  await clickForToast(block.getByRole("button", { name: "Approve" }), mara.page, "Change approved");
  await expect(block.getByText("Waiting for approval")).toHaveCount(0);
  await expect(picker.getByRole("option", { name: team.name, exact: true })).toHaveCount(1); // no longer marked

  // the member's plan shows it as the working theory, without a reload
  await expect(theoryBlock(pat.page).locator(".plan-theory-text", { hasText: theory })).toBeVisible();
  await expect(theoryBlock(pat.page).getByText("Waiting for approval")).toHaveCount(0);

  for (const who of [pat, mara]) who.watcher.expectNone();
});

test("the Intel cell opens a team's plan from Plans, and the picker keeps it on the next visit", async ({
  browser,
}) => {
  const ian = await as(browser, "ian");
  await ian.page.goto("/intel/plan");
  await settle(ian.page, ian.watcher);
  const picker = ian.page.getByRole("combobox", { name: "Blue team" });
  await picker.selectOption({ label: "Blue team 2" });
  await ian.page.waitForURL(/\/intel\/plan\/ws_[^/]+$/);
  await settle(ian.page, ian.watcher);
  await expect(ian.page.getByRole("heading", { level: 1 })).toHaveText("Plan · Blue team 2");
  // the Intel cell suggests requirements; Management adds them
  await expect(ian.page.getByRole("button", { name: "Suggest a requirement" })).toBeVisible();
  const teamPlan = ian.page.url();

  await ian.page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
  await settle(ian.page, ian.watcher);
  await ian.page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans" }).click();
  await ian.page.waitForURL(teamPlan);
  await expect(picker).toHaveValue(teamPlan.split("/").at(-1)!);

  ian.watcher.expectNone();
});

test("the plan in the Intel console and Management holds at every width, its two lists at one height", async ({
  page,
  context,
  watcher,
}) => {
  for (const [who, path] of [
    ["ian", "/intel/plan"],
    ["mara", "/management/plan"],
  ] as const) {
    await page.goto("about:blank"); // the page that is open would go on asking for what the next person isn't given
    await signIn(context, who);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    await settle(page, watcher);
    await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();

    const found = await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await unevenRows(page.locator(".plan-know > .plan-know-col"), "the facts and the assumptions")),
    ]);

    expect(found, who).toEqual([]);
  }
  watcher.expectNone();
});
