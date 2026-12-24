// The product's main journeys, driven through the UI as the people who do them. Each test also
// watches every page it uses for errors (see fixtures.ts).
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from "@playwright/test";
import { test, expect, allow, signIn, settle, slowdown, Watcher, type Who } from "./fixtures";

/** The part of GET /v1/me these journeys read. */
interface Me {
  workspaces: { id: string }[];
}

/**
 * The contexts a journey opened, closed after each test. Each open page holds a live-update stream, and
 * WebKit shares one connection pool (six per host) across contexts: left open, earlier journeys' streams
 * use it up and a later request waits forever.
 */
const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newContext(browser: Browser, options?: BrowserContextOptions): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  opened.push(context);
  return context;
}

async function as(browser: Browser, who: Who) {
  const context = await newContext(browser, { viewport: { width: 1440, height: 900 } });
  await signIn(context, who);
  const page = await context.newPage();
  return { context, page, watcher: new Watcher(page), api: context.request };
}

/** Open the team's investigations from the top navigation: a team lands on its plan (SPEC 2.21). */
async function openInvestigations(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Investigations", exact: true })
    .click();
  await page.waitForURL(/\/app\/w\/[^/?]+$/);
}

/** How long a toast may take to appear after its click (scaled for the engine). */
const TOAST_WAIT_MS = 15_000;

/**
 * Click `button` and expect a toast saying `text`. The wait starts before the click: a toast shows for
 * 3 s, and on a loaded machine the click can return after it has gone.
 */
async function clickForToast(button: Locator, page: Page, text: string | RegExp): Promise<void> {
  const shown = page
    .locator(".toasts .toast")
    .filter({ hasText: text })
    .first()
    .waitFor({ timeout: TOAST_WAIT_MS * slowdown() });
  await Promise.all([shown, button.click()]);
}
const dialog = (page: Page, title: string | RegExp) =>
  page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: title }) });

test("a finding goes from a team's board through the Intel cell to an accepted version", async ({ browser }) => {
  allow(240_000);
  const stamp = Date.now().toString(36);
  const host = "WKS-OPS-11";
  const ip = "198.51.100.77";
  const excerpt = [
    `2026-09-21T14:00:00Z proxy src=${host} dst=${ip} method=POST uri=/beacon/${stamp}`,
    `2026-09-21T14:01:00Z proxy src=${host} dst=${ip} method=POST uri=/beacon/${stamp}`,
  ].join("\n");

  // ---- the team: capture, structure, report, submit -----------------------------------------
  const lee = await as(browser, "lee");
  await lee.page.goto("/app/");
  await lee.page.waitForURL(/\/app\/w\/[^/?]+\/plan$/); // a team's plan is its first page
  await settle(lee.page, lee.watcher);
  await openInvestigations(lee.page);
  await settle(lee.page, lee.watcher);
  await lee.page.keyboard.press("n");
  const create = dialog(lee.page, /^New /);
  await create.locator("input.input").first().fill(`E2E beacon ${stamp}`);
  await create.locator("textarea").fill(excerpt);
  await create.getByRole("button", { name: /^Create( anyway)?$/ }).click();
  await lee.page.waitForURL(/\/i\/inv_/);
  await settle(lee.page, lee.watcher);
  await expect(lee.page.getByRole("heading", { name: `E2E beacon ${stamp}` })).toBeVisible();

  // Make events from the pasted excerpt (M on the selected card).
  const card = lee.page.locator("article.bcard", { hasText: `/beacon/${stamp}` }).first();
  // Select it by its author's name: a click on the card's centre can land on a highlighted value, which
  // opens the tagging menu instead (it does in WebKit, whose fonts lay the excerpt out differently).
  await card.getByText("Lee Park", { exact: true }).click();
  await lee.page.keyboard.press("m");
  const make = dialog(lee.page, "Make events from this card");
  await make.getByRole("button", { name: "Add event" }).first().click();
  await expect(make.getByText("added").first()).toBeVisible();
  await lee.page.keyboard.press("Escape");

  // Report the event as T1071.001 and submit it.
  await lee.page.keyboard.press("2");
  await lee.page.getByTitle("Select all for a TTP report").locator("input").check();
  await lee.page.keyboard.press("Shift+T");
  const report = dialog(lee.page, "Report as TTP");
  await report.getByPlaceholder(/Search technique ID or name/).fill("T1071.001");
  await report.locator(".tech-item", { hasText: "T1071.001" }).first().click();
  await clickForToast(report.getByRole("button", { name: "Create T1071.001" }), lee.page, /created/);
  // The two required items the selection can't fill: the behavior (the event only repeats its log) and the
  // team's confidence.
  await lee.page
    .getByRole("dialog", { name: /^TTP report / })
    .getByRole("textbox", { name: "Behavior", exact: true })
    .fill(`${host} posted to ${ip} once a minute.`);
  await lee.page.getByRole("tab", { name: "High", exact: true }).first().click();
  await clickForToast(
    lee.page.getByRole("button", { name: /^Submit to / }),
    lee.page,
    /^Submitted to the |Submitted to the /,
  );
  const ttpId = new URL(lee.page.url()).searchParams.get("ttp");
  expect(ttpId, "the TTP drawer is open on the new report").toBeTruthy();

  // ---- the Intel lead: claim, version check, forward ---------------------------------------
  const ian = await as(browser, "ian");
  await ian.page.goto(`/intel/t/${ttpId}`);
  await settle(ian.page, ian.watcher);
  await clickForToast(ian.page.getByRole("button", { name: "Claim" }).first(), ian.page, /Claimed/);
  await ian.page.goto(`/intel/t/${ttpId}/version`);
  await settle(ian.page, ian.watcher);
  await ian.page
    .locator("textarea")
    .first()
    .fill("A workstation kept contacting an outside server; it is being contained.");
  await ian.page.getByPlaceholder("What this version adds or corrects").fill("Initial report.");
  await ian.page.locator("select").first().selectOption({ label: "TLP:AMBER" });
  for (const b of await ian.page.getByRole("button", { name: "Start from analyst text" }).all()) await b.click();
  for (const t of await ian.page.getByPlaceholder("Plain language: what happened, where, and why it matters").all())
    if (!(await t.inputValue())) await t.fill("The workstation contacted an outside server.");
  await clickForToast(ian.page.getByRole("button", { name: "Save changes" }), ian.page, /Saved/);
  await clickForToast(ian.page.getByRole("button", { name: /^Forward as v1$/ }), ian.page, /as v1/);

  // ---- Management: accept --------------------------------------------------------------------
  const versions = (await (await ian.api.get(`/v1/ttp-reports/${ttpId}/versions`)).json()) as { id: string }[];
  const casey = await as(browser, "casey");
  await casey.page.goto(`/management/v/${versions[0]!.id}`);
  await settle(casey.page, casey.watcher);
  await casey.page.getByRole("button", { name: "Accept" }).click();
  await casey.page
    .getByRole("dialog")
    .getByRole("button", { name: /^Accept/ })
    .click();
  await expect(casey.page.getByText("Accepted").first()).toBeVisible();

  // The team sees it accepted.
  const t = (await (await lee.api.get(`/v1/ttp-reports/${ttpId}`)).json()) as { status: string };
  expect(t.status).toBe("accepted");
  for (const w of [lee.watcher, ian.watcher, casey.watcher]) w.expectNone();
});

test("an action request goes from the team through Intel and Management to Gold", async ({ browser }) => {
  allow(240_000);
  const stamp = Date.now().toString(36);
  const justification = `E2E: block the beacon ${stamp}`;

  // ---- the team raises it from an open board ------------------------------------------------
  const alice = await as(browser, "alice");
  const me = (await (await alice.api.get("/v1/me")).json()) as Me;
  const ws = me.workspaces[0]!.id;
  const boards = (await (await alice.api.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];
  const board = boards.find((b) => b.raw_status === "open")!;
  await alice.page.goto(`/app/w/${ws}/i/${board.id}`);
  await settle(alice.page, alice.watcher);
  await alice.page.keyboard.press("a");
  const form = dialog(alice.page, "Request action");
  await form.locator("select").first().selectOption({ index: 1 });
  await form.getByPlaceholder("System, hostname, or IP").fill("WKS-HR-02");
  await form.getByPlaceholder("System, hostname, or IP").press("Enter");
  await form.getByPlaceholder("What the evidence shows and what the action will stop").fill(justification);
  await clickForToast(form.getByRole("button", { name: /^Raise request$/ }), alice.page, "Action request raised");

  // ---- Intel endorses -----------------------------------------------------------------------
  const ian = await as(browser, "ian");
  await ian.page.goto("/intel/actions");
  await settle(ian.page, ian.watcher);
  const ivCard = ian.page.locator("article", { hasText: justification });
  await ivCard.getByRole("button", { name: "Endorse" }).click();
  await clickForToast(
    dialog(ian.page, "Endorse the request").getByRole("button", { name: "Endorse" }),
    ian.page,
    /^Endorsed|Endorsed;/,
  );

  // ---- Management approves ------------------------------------------------------------------
  const mara = await as(browser, "mara");
  await mara.page.goto("/management/actions");
  await settle(mara.page, mara.watcher);
  const mgCard = mara.page.locator("article", { hasText: justification });
  await mgCard.getByRole("button", { name: "Approve" }).click();
  await clickForToast(
    mara.page.getByRole("dialog").getByRole("button", { name: "Approve as requested" }),
    mara.page,
    /Approved/,
  );

  // ---- Gold executes ------------------------------------------------------------------------
  const gus = await as(browser, "gus");
  await gus.page.goto("/gold/tasks");
  await settle(gus.page, gus.watcher);
  const task = gus.page.locator("article", { hasText: justification });
  await task.getByRole("button", { name: "Mark executed" }).click();
  await clickForToast(
    gus.page.getByRole("dialog").getByRole("button", { name: "Record execution" }),
    gus.page,
    /Executed/,
  );

  const ars = (await (await alice.api.get(`/v1/investigations/${board.id}/action-requests`)).json()) as {
    justification: string;
    status: string;
  }[];
  expect(ars.find((a) => a.justification === justification)?.status).toBe("executed");
  for (const w of [alice.watcher, ian.watcher, mara.watcher, gus.watcher]) w.expectNone();
});

test("Escape closes only the topmost dialog, and the board keeps its keyboard after", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as Me;
  const ws = me.workspaces[0]!.id;
  const boards = (await (await context.request.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];
  await page.goto(`/app/w/${ws}/i/${boards.find((b) => b.raw_status === "open")!.id}`);
  await settle(page, watcher);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("h");
  await expect(dialog(page, "Change the hypothesis")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  watcher.expectNone();
});

test("an admin adds a team and a user, who can then sign in and work in that team", async ({ browser }) => {
  allow(120_000);
  const stamp = Date.now().toString(36).toUpperCase();
  const team = `Cyan ${stamp}`;
  const code = `C${stamp}`.replace(/[^A-Z0-9]/g, "").slice(0, 10);
  const email = `cyan-${stamp.toLowerCase()}@demo.test`;

  const admin = await as(browser, "admin");
  await admin.page.goto("/admin/workspaces");
  await settle(admin.page, admin.watcher);
  await admin.page.getByRole("button", { name: /^New / }).click();
  const ws = admin.page.getByRole("dialog");
  await ws.locator("input.input").first().fill(team);
  await ws.getByPlaceholder("e.g. BLUE1").fill(code);
  await ws.getByRole("button", { name: "Create" }).click();
  await expect(admin.page.getByText(team)).toBeVisible();

  await admin.page.goto("/admin/users");
  await settle(admin.page, admin.watcher);
  await admin.page.getByRole("button", { name: "New user" }).click();
  const user = admin.page.getByRole("dialog");
  await user.locator("input.input").first().fill(`Cyan Lead ${stamp}`);
  await user.locator("input[type=email]").fill(email);
  await user.locator("input[type=password]").fill("cyan-password-1");
  await user.locator(".ws-role", { hasText: team }).locator("select").selectOption("lead");
  await user.getByRole("button", { name: "Create user" }).click();
  await expect(admin.page.getByText(email)).toBeVisible();

  const context = await newContext(browser);
  const r = await context.request.post("/v1/auth/login", { data: { email, password: "cyan-password-1" } });
  expect(r.ok(), await r.text()).toBeTruthy();
  const page = await context.newPage();
  const watcher = new Watcher(page);
  await page.goto("/app/");
  await page.waitForURL(/\/app\/w\/[^/?]+\/plan$/);
  await settle(page, watcher);
  await expect(page.locator(".topbar")).toContainText(team);
  // a new team's plan is empty, and says who writes it
  await expect(page.getByRole("button", { name: "Suggest a working theory" })).toBeVisible();
  await openInvestigations(page);
  await settle(page, watcher);
  await page.keyboard.press("n");
  await dialog(page, /^New /).locator("input.input").first().fill("First board");
  await dialog(page, /^New /)
    .getByRole("button", { name: /^Create( anyway)?$/ })
    .click();
  await page.waitForURL(/\/i\/inv_/);
  await settle(page, watcher);
  await expect(page.getByRole("heading", { name: "First board" })).toBeVisible();
  admin.watcher.expectNone();
  watcher.expectNone();
});

test("a team asks the Gold team a question and the answer lands on its board", async ({ browser }) => {
  allow(120_000);
  const stamp = Date.now().toString(36);
  const question = `E2E: how do I pull the Falcon process tree for WKS-HR-02? ${stamp}`;
  const answer = `Open Investigate > Host search, then Process explorer. ${stamp}`;

  const alice = await as(browser, "alice");
  const me = (await (await alice.api.get("/v1/me")).json()) as Me;
  const wsId = me.workspaces[0]!.id;
  const boards = (await (await alice.api.get(`/v1/workspaces/${wsId}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];
  const board = boards.find((b) => b.raw_status === "open")!;
  await alice.page.goto(`/app/w/${wsId}/i/${board.id}`);
  await settle(alice.page, alice.watcher);
  await alice.page.keyboard.press("g");
  const ask = dialog(alice.page, /^Ask /);
  await ask.locator("textarea").fill(question);
  await clickForToast(ask.getByRole("button", { name: "Send" }), alice.page, /^Question sent to |Question sent to /);

  const gus = await as(browser, "gus");
  const threads = (await (await gus.api.get("/v1/gold/assistance")).json()) as { id: string; question: string }[];
  const thread = threads.find((t) => t.question === question);
  expect(thread, "the question reaches the Gold queue").toBeTruthy();
  await gus.page.goto(`/gold/assistance/${thread!.id}`);
  await settle(gus.page, gus.watcher);
  await gus.page.getByPlaceholder(/Steps, the console path/).fill(answer);
  await gus.page.getByRole("button", { name: /^Reply(?! and)/ }).click();

  await expect(alice.page.locator("article.bcard", { hasText: answer })).toBeVisible({ timeout: 30_000 * slowdown() });
  alice.watcher.expectNone();
  gus.watcher.expectNone();
});
