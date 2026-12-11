// The hypotheses on a team's plan (SPEC 2.21), by tactic: a hunter suggests one, Management approves it, the hunter
// suggests a change, the Intel cell approves that and Management marks it supported; one withdrawn by whoever suggested
// it; a requirement's supporting hypotheses chosen from its dialog. Also the keyboard, two people on one plan live, the
// layout at every width on a typical plan and on the heaviest the limits allow, and the dialogs under axe.
// Each journey works on a team made for it: the engines run at once, and other specs count what Blue team 1 holds.
// The callbacks passed to page.evaluate run in the browser, so they need the DOM types.
/// <reference lib="dom" />
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize } from "./a11y";
import { test, expect, signIn, settle, slowdown, allow, teamCode, Watcher, type Who } from "./fixtures";
import { atEveryWidth, layoutProblems, unevenRows } from "./widths";

/** Each journey's contexts, closed after the test: an open page holds a live-update stream (see flows.spec.ts). */
const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

interface Person {
  page: Page;
  watcher: Watcher;
  send: Send;
}

type Send = <T = unknown>(method: "POST" | "PATCH" | "PUT" | "DELETE", url: string, data?: unknown) => Promise<T>;

/** Calls the API as whoever `context` is signed in as; a refusal fails the test with its reason. */
async function sendFrom(context: BrowserContext): Promise<Send> {
  const me = (await (await context.request.get("/v1/me")).json()) as { csrf_token: string };
  const headers = { "X-CSRF-Token": me.csrf_token };
  return async <T>(method: "POST" | "PATCH" | "PUT" | "DELETE", url: string, data?: unknown): Promise<T> => {
    const r = await context.request.fetch(`/v1${url}`, { method, data, headers });
    expect(r.ok(), `${method} ${url}: ${r.status()} ${await r.text()}`).toBeTruthy();
    return (await r.json()) as T;
  };
}

async function open(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  opened.push(context);
  return context;
}

async function personOf(context: BrowserContext): Promise<Person> {
  const page = await context.newPage();
  return { page, watcher: new Watcher(page), send: await sendFrom(context) };
}

async function as(browser: Browser, who: Who): Promise<Person> {
  const context = await open(browser);
  await signIn(context, who);
  return personOf(context);
}

interface RunTeam {
  id: string;
  name: string;
  email: string;
  password: string;
}

/** A team with one hunter, Pat, new for this run. */
async function newTeam(browser: Browser): Promise<RunTeam> {
  const admin = await as(browser, "admin");
  const stamp = `${Date.now()}-${test.info().project.name}-${test.info().workerIndex}`;
  const name = `Hypothesis team ${stamp}`;
  const { id } = await admin.send<{ id: string }>("POST", "/admin/workspaces", { name, code: teamCode() });
  const email = `pat-${stamp}@demo.test`.toLowerCase();
  const password = `plan-pass-${stamp}`;
  await admin.send("POST", "/admin/users", {
    display_name: "Pat Planner",
    email,
    password,
    roles: [{ role: "investigator", workspace_id: id }],
  });
  return { id, name, email, password };
}

async function asPat(browser: Browser, team: RunTeam): Promise<Person> {
  const context = await open(browser);
  const r = await context.request.post("/v1/auth/login", { data: { email: team.email, password: team.password } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return personOf(context);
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

async function openAt(who: Person, path: string): Promise<void> {
  await who.page.goto(path);
  await settle(who.page, who.watcher);
  await expect(who.page.getByRole("heading", { level: 1 })).toContainText("Plan");
  await expect(who.page.getByRole("region", { name: "Hypotheses and questions" })).toBeVisible();
}

/** The plan's page-head button, a menu: "Add to the plan", or "Suggest for the plan" for someone who doesn't decide. */
function mainAction(page: Page, label: "Add to the plan" | "Suggest for the plan"): Locator {
  return page.locator(".page-head").getByRole("button", { name: label, exact: true });
}

/** Open the page's menu and choose its Add a hypothesis, or Suggest a hypothesis. */
async function startHypothesis(page: Page, label: "Add a hypothesis" | "Suggest a hypothesis"): Promise<void> {
  await mainAction(page, label === "Add a hypothesis" ? "Add to the plan" : "Suggest for the plan").click();
  await page.locator(".page-head .menu").getByRole("button", { name: label, exact: true }).click();
}

/** One hypothesis, by its words. */
function hypothesis(page: Page, words: string): Locator {
  return page.getByRole("article", { name: words });
}

/** The hypothesis dialog's words field. */
function wordsField(page: Page): Locator {
  return page.getByRole("textbox", { name: "What you think the actor did" });
}

interface Added {
  id: string;
}

/** The requirement ids on the incident's list, in order. */
async function requirementIds(who: Person, team: RunTeam): Promise<string[]> {
  const r = await who.page.request.get(`/v1/workspaces/${team.id}/plan/requirements`);
  const list = (await r.json()) as { requirements: { id: string }[] };
  return list.requirements.map((x) => x.id);
}

async function addHypothesis(
  who: Person,
  team: RunTeam,
  h: { tactic: string; text: string; why?: string; requirement_ids?: string[] },
): Promise<string> {
  const made = await who.send<Added>("POST", `/workspaces/${team.id}/plan/hypotheses`, h);
  return made.id;
}

/** `locator` as a person sees it, in the window now: inside its width and its height. */
async function onScreen(target: Locator, name: string): Promise<string[]> {
  const inside = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight;
  });
  return inside ? [] : [`${name} is not on screen`];
}

/** The strip's cells: none past its own edge or its cell's, and as many to a row as the width allows (7, or 2 below
 * 1100 px wide). */
async function stripProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const cells = Array.from(document.querySelectorAll<HTMLElement>(".plan-tactic"));
    const grid = document.querySelector(".plan-tactic-grid")!.getBoundingClientRect();
    for (const cell of cells) {
      const box = cell.getBoundingClientRect();
      const name = cell.querySelector(".plan-tactic-name")?.textContent ?? "a cell";
      const spill = Array.from(cell.querySelectorAll("span")).some(
        (s) => s.getBoundingClientRect().right > box.right + 1,
      );
      if (spill || cell.scrollWidth > cell.clientWidth + 1) out.push(`${name}'s words run past its cell`);
      if (box.right > grid.right + 1 || box.left < grid.left - 1) out.push(`${name}'s cell is past the strip's edge`);
    }
    const rows = new Set(cells.map((c) => Math.round(c.getBoundingClientRect().top))).size;
    const perRow = cells.length / rows;
    const wanted = innerWidth > 1100 ? 7 : 2;
    if (perRow !== wanted) out.push(`${perRow} cells to a row where ${wanted} are wanted`);
    return out;
  });
}

/** Nothing in the list of hypotheses reaches past the list's own edge, or runs out of its own box (a long word the box
 * doesn't wrap): the list clips what does, so only this shows a word cut off. */
async function cutOffProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const list = document.querySelector(".plan-list");
    if (!list) return [];
    const edge = list.getBoundingClientRect().right + 1;
    const found = Array.from(list.querySelectorAll<HTMLElement>("*")).filter((e) => {
      const r = e.getBoundingClientRect();
      const runsOut =
        e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible";
      return r.width > 0 && (r.right > edge || runsOut);
    });
    return found.slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${e.className} is cut off by the list's edge`);
  });
}

/** Everything the plan's page must hold at the width the page is now: no sideways scroll, nothing past the edge, the
 * strip's cells wrapping, its boxes side by side at one height, and the main action in view. */
async function planProblems(page: Page, action: Locator, name: string): Promise<string[]> {
  await page.evaluate(() => document.querySelectorAll(".ws-outlet, main").forEach((e) => (e.scrollTop = 0)));
  return [
    ...(await layoutProblems(page)),
    ...(await stripProblems(page)),
    ...(await cutOffProblems(page)),
    ...(await unevenRows(page.locator(".plan-tactic-grid > li"), "the tactics' cells")),
    ...(await unevenRows(page.locator(".plan-know > .plan-know-col"), "the facts and the assumptions")),
    ...(await onScreen(action, name)),
  ];
}

// ---- the task: suggest, approve, suggest a change, approve it, mark it supported ----

test("a hunter suggests a hypothesis and Management approves it; the hunter suggests a change, the Intel cell approves it, and Management marks it supported", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser);
  const words = `The actor got in through a phishing email to the finance team (${team.name}).`;
  const changed = `The actor got in through a phishing attachment sent to the finance team (${team.name}).`;
  const why = "WINWORD.EXE started PowerShell three minutes after the mail arrived.";

  // Pat suggests it, under Initial access
  const pat = await asPat(browser, team);
  await openAt(pat, `/app/w/${team.id}/plan`);
  await expect(pat.page.getByText("No hypotheses yet", { exact: true })).toBeVisible();
  await startHypothesis(pat.page, "Suggest a hypothesis");
  const suggest = pat.page.getByRole("dialog", { name: "Suggest a hypothesis" });
  await wordsField(pat.page).fill(words);
  await suggest
    .getByRole("combobox", { name: "Tactic" })
    .selectOption({ label: "Initial access: how the actor got in" });
  await suggest.getByRole("textbox", { name: "Why you think so (optional)" }).fill(why);
  await expect(suggest.getByText("approves it before it joins the plan")).toBeVisible();
  await clickForToast(
    suggest.getByRole("button", { name: "Send for approval" }),
    pat.page,
    "Hypothesis sent for approval",
  );
  const patsRow = hypothesis(pat.page, words);
  await expect(patsRow.getByText("Waiting for approval")).toBeVisible();
  await expect(patsRow.getByText(`Why: ${why}`)).toBeVisible();
  await expect(patsRow.getByRole("button", { name: "Withdraw" })).toBeVisible();
  await expect(patsRow.getByRole("button", { name: "Approve" })).toHaveCount(0); // a hunter doesn't decide

  // Mara sees it waiting, and the team marked in the picker, and approves it
  const mara = await as(browser, "mara");
  await openAt(mara, `/management/plan/${team.id}`);
  const picker = mara.page.getByRole("combobox", { name: "Blue team" });
  await expect(picker.getByRole("option", { name: `${team.name} · change waiting`, exact: true })).toHaveCount(1);
  const maras = hypothesis(mara.page, words);
  await expect(maras.getByText("Waiting for approval")).toBeVisible();
  await clickForToast(
    maras.getByRole("button", { name: "Approve" }),
    mara.page,
    "Hypothesis approved: it is on the plan",
  );
  await expect(maras.getByText("Waiting for approval")).toHaveCount(0);
  await expect(maras.getByText("Testing", { exact: true })).toBeVisible();
  await expect(
    mara.page.getByRole("region", { name: "Initial access" }).getByRole("article", { name: words }),
  ).toBeVisible();
  await expect(picker.getByRole("option", { name: team.name, exact: true })).toHaveCount(1); // no longer marked

  // Pat's plan shows it on the plan without a reload, and Pat suggests a change to it
  await expect(patsRow.getByText("Waiting for approval")).toHaveCount(0);
  await expect(patsRow.getByText("Testing", { exact: true })).toBeVisible();
  await patsRow.getByRole("button", { name: "Suggest a change to the hypothesis" }).click();
  const change = pat.page.getByRole("dialog", { name: "Suggest a change to the hypothesis" });
  await expect(wordsField(pat.page)).toHaveValue(words);
  await wordsField(pat.page).fill(changed);
  await clickForToast(change.getByRole("button", { name: "Send for approval" }), pat.page, "Change sent for approval");
  await expect(patsRow.getByText("Waiting for approval")).toBeVisible();
  await expect(patsRow.locator("ins")).toContainText("attachment");

  // Ian reads the change marked against the original, and approves it
  const ian = await as(browser, "ian");
  await openAt(ian, `/intel/plan/${team.id}`);
  const ians = hypothesis(ian.page, words);
  await expect(ians.getByText("Waiting for approval")).toBeVisible();
  await expect(ians.getByText("Suggested by Pat Planner")).toBeVisible();
  await expect(ians.locator("del")).toContainText("email");
  await expect(ians.locator("ins")).toContainText("attachment");
  await clickForToast(ians.getByRole("button", { name: "Approve" }), ian.page, "Change approved");
  await expect(hypothesis(ian.page, changed)).toBeVisible();
  await expect(
    ian.page.getByRole("region", { name: "Hypotheses and questions" }).getByText("Waiting for approval"),
  ).toHaveCount(0);

  // Mara sees the new words and marks it supported
  const supported = hypothesis(mara.page, changed);
  await expect(supported).toBeVisible();
  await supported.getByRole("button", { name: "Edit the hypothesis" }).click();
  const edit = mara.page.getByRole("dialog", { name: "Edit the hypothesis" });
  await edit.getByRole("tab", { name: "Supported" }).click();
  await clickForToast(edit.getByRole("button", { name: "Save" }), mara.page, "Hypothesis saved");
  await expect(supported.getByText("Supported", { exact: true })).toBeVisible();

  // and Pat's plan says so, still without a reload
  await expect(hypothesis(pat.page, changed).getByText("Supported", { exact: true })).toBeVisible();
  for (const who of [pat, mara, ian]) who.watcher.expectNone();
});

test("whoever suggested a hypothesis withdraws it, and so a change to one on the plan", async ({ browser }) => {
  allow(90_000);
  const team = await newTeam(browser);
  const mara = await as(browser, "mara");
  const onPlan = "The actor keeps a way back in through a run key";
  await addHypothesis(mara, team, { tactic: "persistence", text: onPlan });
  const suggested = "The actor used a stolen VPN account";

  const pat = await asPat(browser, team);
  await openAt(pat, `/app/w/${team.id}/plan`);
  await startHypothesis(pat.page, "Suggest a hypothesis");
  await wordsField(pat.page).fill(suggested);
  await pat.page
    .getByRole("combobox", { name: "Tactic" })
    .selectOption({ label: "Initial access: how the actor got in" });
  await clickForToast(
    pat.page.getByRole("button", { name: "Send for approval" }),
    pat.page,
    "Hypothesis sent for approval",
  );
  await openAt(mara, `/management/plan/${team.id}`);
  await expect(hypothesis(mara.page, suggested)).toBeVisible();

  // the hypothesis, withdrawn: gone for Pat, and gone from Mara's plan without a reload
  await clickForToast(
    hypothesis(pat.page, suggested).getByRole("button", { name: "Withdraw" }),
    pat.page,
    "Your hypothesis withdrawn",
  );
  await expect(hypothesis(pat.page, suggested)).toHaveCount(0);
  await expect(hypothesis(mara.page, suggested)).toHaveCount(0);
  await expect(
    pat.page.getByRole("region", { name: "Hypotheses and questions" }).getByText("1 hypothesis"),
  ).toBeVisible();

  // a change to the one on the plan, withdrawn: the hypothesis says what it said
  await hypothesis(pat.page, onPlan).getByRole("button", { name: "Suggest a change to the hypothesis" }).click();
  await wordsField(pat.page).fill(`${onPlan}, and a service`);
  await clickForToast(
    pat.page.getByRole("button", { name: "Send for approval" }),
    pat.page,
    "Change sent for approval",
  );
  await expect(hypothesis(mara.page, onPlan).getByText("Waiting for approval")).toBeVisible();
  await clickForToast(
    hypothesis(pat.page, onPlan).getByRole("button", { name: "Withdraw" }),
    pat.page,
    "Your change withdrawn",
  );
  await expect(hypothesis(pat.page, onPlan).getByText("Waiting for approval")).toHaveCount(0);
  await expect(hypothesis(mara.page, onPlan).getByText("Waiting for approval")).toHaveCount(0);
  await expect(
    hypothesis(pat.page, onPlan).getByRole("button", { name: "Suggest a change to the hypothesis" }),
  ).toBeEnabled();

  for (const who of [pat, mara]) who.watcher.expectNone();
});

test("Management chooses a requirement's supporting hypotheses from its dialog, and the hypothesis then shows the requirement", async ({
  browser,
}) => {
  allow(90_000);
  const team = await newTeam(browser);
  const mara = await as(browser, "mara");
  const [first, second] = ["The actor staged finance documents on FS-01", "The actor took the archive out over HTTPS"];
  await addHypothesis(mara, team, { tactic: "collection", text: first });
  await addHypothesis(mara, team, { tactic: "exfiltration", text: second });
  await openAt(mara, `/management/plan/${team.id}`);
  const line = mara.page.getByRole("list", { name: "Requirements" }).getByRole("listitem").first();
  await expect(
    hypothesis(mara.page, first).getByRole("list", { name: "Requirements it would help answer" }),
  ).toHaveCount(0);

  // the requirement's dialog: nothing supports it yet; choose the two
  await line.getByRole("button").click();
  const details = mara.page.getByRole("dialog", { name: "Requirement 1" });
  await expect(details.getByText("No hypothesis would help answer it yet.")).toBeVisible();
  await details.getByRole("button", { name: "Choose hypotheses" }).click();
  const choose = mara.page.getByRole("dialog", { name: "Hypotheses for requirement 1" });
  await expect(choose.getByRole("button", { name: "Save" })).toBeDisabled();
  await choose.getByRole("checkbox", { name: first }).check();
  await choose.getByRole("checkbox", { name: second }).check();
  await expect(choose.getByText("2 chosen")).toBeVisible();
  await clickForToast(choose.getByRole("button", { name: "Save" }), mara.page, "Hypotheses saved");

  // the requirement's dialog is back, listing them with their tactics
  const supporting = details.getByRole("list", { name: "Hypotheses that would help answer it" });
  await expect(supporting.getByRole("listitem")).toHaveCount(2);
  await expect(supporting.getByText(first)).toBeVisible();
  await expect(supporting.getByText("Exfiltration")).toBeVisible();
  await details.locator(".modal-foot").getByRole("button", { name: "Close" }).click();

  // and each hypothesis shows the requirement it supports
  for (const words of [first, second])
    await expect(
      hypothesis(mara.page, words).getByRole("list", { name: "Requirements it would help answer" }),
    ).toContainText("Requirement 1");

  // a hunter reads the same list, and cannot change it
  const pat = await asPat(browser, team);
  await openAt(pat, `/app/w/${team.id}/plan`);
  await pat.page.getByRole("list", { name: "Requirements" }).getByRole("listitem").first().getByRole("button").click();
  const read = pat.page.getByRole("dialog", { name: "Requirement 1" });
  await expect(
    read.getByRole("list", { name: "Hypotheses that would help answer it" }).getByRole("listitem"),
  ).toHaveCount(2);
  await expect(read.getByRole("button", { name: "Choose hypotheses" })).toHaveCount(0);

  for (const who of [mara, pat]) who.watcher.expectNone();
});

// ---- the keyboard ----

test("a hunter suggests a hypothesis and chooses its requirements by keyboard, the focus going back to the button", async ({
  browser,
}) => {
  allow(90_000);
  const team = await newTeam(browser);
  const mara = await as(browser, "mara");
  await addHypothesis(mara, team, { tactic: "persistence", text: "The actor keeps a way back in through a run key" });
  const pat = await asPat(browser, team);
  await openAt(pat, `/app/w/${team.id}/plan`);
  const words = `The actor reads the payroll share before building the archive (${team.name})`;
  const opener = pat.page.getByRole("button", { name: "Suggest a hypothesis under Persistence" });

  // Escape closes the dialog, and the focus is back on the button that opened it
  await opener.focus();
  await pat.page.keyboard.press("Enter");
  const dialog = pat.page.getByRole("dialog", { name: "Suggest a hypothesis" });
  await expect(wordsField(pat.page)).toBeFocused();
  await pat.page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  // open it again: write, tab to the why, tick two requirements with the space bar, send
  await pat.page.keyboard.press("Enter");
  await expect(wordsField(pat.page)).toBeFocused();
  await pat.page.keyboard.type(words);
  await expect(dialog.getByRole("combobox", { name: "Tactic" })).toHaveValue("persistence");
  await pat.page.keyboard.press("Tab"); // the tactic
  await pat.page.keyboard.press("Tab");
  const whyField = dialog.getByRole("textbox", { name: "Why you think so (optional)" });
  await expect(whyField).toBeFocused();
  await pat.page.keyboard.type("Share listing on FS-02.");
  const boxes = dialog.getByRole("checkbox");
  await boxes.first().focus(); // the list's own filter box, when it has one, comes before it
  await pat.page.keyboard.press("Space");
  await expect(boxes.first()).toBeChecked();
  await pat.page.keyboard.press("Tab");
  await expect(boxes.nth(1)).toBeFocused();
  await pat.page.keyboard.press("Space");
  await expect(dialog.getByText(/^2 of \d+ chosen$/)).toBeVisible();
  await dialog.getByRole("button", { name: "Send for approval" }).focus();
  const shown = pat.page.locator(".toasts .toast").filter({ hasText: "Hypothesis sent for approval" }).first();
  await Promise.all([shown.waitFor({ timeout: TOAST_WAIT_MS * slowdown() }), pat.page.keyboard.press("Enter")]);

  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  const row = hypothesis(pat.page, words);
  await expect(row.getByText("Waiting for approval")).toBeVisible();
  await expect(row.getByRole("list", { name: "Requirements it would help answer" })).toContainText("Requirement 1");
  await expect(row.getByRole("list", { name: "Requirements it would help answer" })).toContainText("Requirement 2");
  for (const who of [pat, mara]) who.watcher.expectNone();
});

test("a tactic is chosen and chosen again, and a tactic is folded, by keyboard", async ({ browser }) => {
  allow(90_000);
  const team = await newTeam(browser);
  const mara = await as(browser, "mara");
  const run = "The actor keeps a way back in through a run key";
  const archive = "The actor staged finance documents on FS-01";
  await addHypothesis(mara, team, { tactic: "persistence", text: run });
  await addHypothesis(mara, team, { tactic: "collection", text: archive });
  await openAt(mara, `/management/plan/${team.id}`);
  const page = mara.page;
  const cell = page.getByRole("region", { name: "Tactics" }).getByRole("button", { name: /^Persistence:/ });
  const only = page.getByRole("button", { name: "Only Persistence: show the whole plan" });

  // choose it: that tactic alone; choose it again: all of them
  await cell.focus();
  await page.keyboard.press("Enter");
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await expect(hypothesis(page, run)).toBeVisible();
  await expect(hypothesis(page, archive)).toHaveCount(0);
  await expect(only).toBeVisible();
  await expect(cell).toBeFocused();
  await page.keyboard.press("Space");
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await expect(hypothesis(page, archive)).toBeVisible();
  await expect(only).toHaveCount(0);

  // the Only button shows them all, and the focus goes to the list's heading
  await page.keyboard.press("Enter");
  await only.focus();
  await page.keyboard.press("Enter");
  await expect(hypothesis(page, archive)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Hypotheses and questions" })).toBeFocused();

  // fold one tactic, and open it again
  const fold = page
    .getByRole("region", { name: "Persistence" })
    .getByRole("button", { name: "Persistence", exact: true });
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(hypothesis(page, run)).toHaveCount(0);
  await expect(hypothesis(page, archive)).toBeVisible(); // the other tactic is as it was
  await page.keyboard.press("Enter");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(hypothesis(page, run)).toBeVisible();

  // fold them all, and open them all
  const all = page.getByRole("button", { name: "Fold every tactic" });
  await all.focus();
  await page.keyboard.press("Enter");
  await expect(hypothesis(page, archive)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open every tactic" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(hypothesis(page, archive)).toBeVisible();
  mara.watcher.expectNone();
});

// ---- live ----

test("a hypothesis one person adds shows for the others on the same plan without a reload", async ({ browser }) => {
  allow(120_000);
  const team = await newTeam(browser);
  const pat = await asPat(browser, team);
  const mara = await as(browser, "mara");
  const ian = await as(browser, "ian");
  await openAt(pat, `/app/w/${team.id}/plan`);
  await openAt(mara, `/management/plan/${team.id}`);
  await openAt(ian, `/intel/plan/${team.id}`);
  const still = [pat, mara, ian];
  for (const who of still) await who.page.evaluate(() => (document.body.dataset.kept = "yes")); // gone on a reload
  const words = `The actor reached the file servers over SMB (${team.name})`;

  // Pat suggests it: it waits on both of the others' plans, and the tactic's cell counts it
  await startHypothesis(pat.page, "Suggest a hypothesis");
  await wordsField(pat.page).fill(words);
  await pat.page
    .getByRole("combobox", { name: "Tactic" })
    .selectOption({ label: "Lateral movement: how the actor moves between machines" });
  await clickForToast(
    pat.page.getByRole("button", { name: "Send for approval" }),
    pat.page,
    "Hypothesis sent for approval",
  );
  for (const who of [mara, ian]) {
    await expect(hypothesis(who.page, words).getByText("Waiting for approval")).toBeVisible();
    await expect(who.page.getByRole("button", { name: /^Lateral movement: .*1 suggested/ })).toBeVisible();
  }

  // Ian approves it: it is on the plan for Mara and for Pat
  await clickForToast(
    hypothesis(ian.page, words).getByRole("button", { name: "Approve" }),
    ian.page,
    "Hypothesis approved: it is on the plan",
  );
  for (const who of [pat, mara]) {
    await expect(hypothesis(who.page, words).getByText("Testing", { exact: true })).toBeVisible();
    await expect(who.page.getByRole("button", { name: /^Lateral movement: 1 hypothesis$/ })).toBeVisible();
  }

  // Mara adds one of her own, and the others see it too
  const hers = `The actor moved on with a service account (${team.name})`;
  await startHypothesis(mara.page, "Add a hypothesis");
  await wordsField(mara.page).fill(hers);
  await mara.page
    .getByRole("combobox", { name: "Tactic" })
    .selectOption({ label: "Lateral movement: how the actor moves between machines" });
  await clickForToast(mara.page.getByRole("button", { name: "Add", exact: true }), mara.page, "Hypothesis added");
  for (const who of [pat, ian]) await expect(hypothesis(who.page, hers)).toBeVisible();
  for (const who of still) await expect(who.page.locator("body")).toHaveAttribute("data-kept", "yes");
  for (const who of still) who.watcher.expectNone();
});

// ---- layout ----

test("the plan with its hypotheses holds at every width, the strip's cells wrapping and the main action in view", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  await page.goto(`/app/w/${me.workspaces[0]!.id}/plan`);
  await settle(page, watcher);
  await expect(
    page.getByRole("region", { name: "Hypotheses and questions" }).getByRole("article").first(),
  ).toBeVisible();
  const action = mainAction(page, "Suggest for the plan");

  const found = await atEveryWidth(page, () => planProblems(page, action, "Suggest for the plan"));

  expect(found).toEqual([]);
  watcher.expectNone();
});

/** A sentence at the limit's scale, to put in a hypothesis and in a why. */
const LONG =
  "Which of the finance share's folders did the actor read before the archive was built, and did any of them hold card or payroll data that the regulator must be told about within the 72 hours?";
/** One unbroken string of 80 characters. */
const UNBROKEN = "a1b2c3d4".repeat(10);

/** What the i-th hypothesis on the heaviest plan says: now and then a long sentence, or an unbroken string. */
function wordsOf(i: number): string {
  if (i % 7 === 0) return `${LONG} (${i})`;
  if (i % 11 === 0) return `Beacon ${UNBROKEN} (${i})`;
  return `Hypothesis ${i}: host group ${i} was reached`;
}

/** Why the i-th one is thought so: nothing, a long sentence twice, or an unbroken string. */
function whyOf(i: number): string {
  if (i % 3 === 0) return `${LONG} ${LONG}`;
  return i % 5 === 0 ? UNBROKEN : "";
}

/** The heaviest plan the limits allow: 100 hypotheses on the plan over every tactic, some long, one with an unbroken
 * string, some refuted or supported, and 20 waiting. */
async function fillTeam(mara: Person, pat: Person, team: RunTeam): Promise<void> {
  const list = (await (await mara.page.request.get(`/v1/workspaces/${team.id}/plan/list`)).json()) as {
    tactics: { id: string }[];
  };
  const tactics = list.tactics.map((t) => t.id);
  const reqs = await requirementIds(mara, team);
  const made: string[] = [];
  for (let i = 0; i < 100; i++) {
    const tactic = tactics[i % tactics.length]!;
    made.push(
      await addHypothesis(mara, team, {
        tactic,
        text: wordsOf(i),
        why: whyOf(i),
        requirement_ids: reqs.slice(0, i % 4),
      }),
    );
  }
  for (const [n, id] of made.slice(0, 12).entries())
    await mara.send("PATCH", `/workspaces/${team.id}/plan/hypotheses/${id}`, {
      verdict: n % 2 ? "refuted" : "supported",
    });
  for (let i = 0; i < 20; i++) {
    const text = i % 4 === 0 ? `${LONG} (waiting ${i})` : `Waiting ${i}: ${UNBROKEN}`;
    await addHypothesis(pat, team, { tactic: tactics[i % tactics.length]!, text, why: i % 2 ? LONG : "" });
  }
}

test("the heaviest plan holds at every width: as it opens, every tactic unfolded, and only what waits", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser);
  const pat = await asPat(browser, team);
  const mara = await as(browser, "mara");
  await fillTeam(mara, pat, team);
  await openAt(mara, `/management/plan/${team.id}`);
  const page = mara.page;
  const regions = page.getByRole("region", { name: "Hypotheses and questions" });
  await expect(regions.getByText("20 waiting for approval")).toBeVisible();
  await expect(page.getByRole("region", { name: "Tactics" }).getByRole("button")).toHaveCount(14);
  const action = mainAction(page, "Add to the plan");

  // as it opens: more than 30, so every tactic is folded
  await expect(regions.getByRole("article")).toHaveCount(0);
  const folded = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));

  await page.getByRole("button", { name: "Open every tactic" }).click();
  await expect(regions.getByRole("article")).toHaveCount(120);
  const unfolded = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));

  // what waits alone, its buttons in view without unfolding anything
  await page.getByRole("button", { name: "Fold every tactic" }).click();
  await page.getByRole("button", { name: /^20 waiting for approval/ }).click();
  await expect(regions.getByRole("article")).toHaveCount(20);
  await expect(regions.getByRole("button", { name: "Approve" })).toHaveCount(20);
  const waiting = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));

  expect(folded).toEqual([]);
  expect(unfolded).toEqual([]);
  expect(waiting).toEqual([]);
  for (const who of [pat, mara]) who.watcher.expectNone();
});

// ---- accessibility ----

test("the hypotheses and their dialogs pass axe in both themes, for a hunter", async ({
  page,
  context,
  watcher,
  browserName,
}, info) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  await page.goto(`/app/w/${me.workspaces[0]!.id}/plan`);
  await settle(page, watcher);
  await expect(
    page.getByRole("region", { name: "Hypotheses and questions" }).getByRole("article").first(),
  ).toBeVisible();
  const known = loadKnown();
  const where = { user: "lee", browser: browserName };
  const found = [];

  found.push(...(await scanThemes(page, where, known))); // the page: the strip, folds, a suggestion and a change waiting
  await startHypothesis(page, "Suggest a hypothesis");
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");
  await hypothesis(page, "scheduled tasks").getByRole("button", { name: "Suggest a change to the hypothesis" }).click();
  found.push(...(await scanThemes(page, where, known)));
  await page.keyboard.press("Escape");
  await page.getByRole("list", { name: "Requirements" }).getByRole("listitem").nth(1).getByRole("button").click();
  await expect(page.getByRole("list", { name: "Hypotheses that would help answer it" })).toBeVisible();
  found.push(...(await scanThemes(page, where, known))); // a requirement with its hypotheses
  await page.keyboard.press("Escape");

  save(info, "plan-hypotheses-hunter", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  watcher.expectNone();
});

test("the hypothesis dialogs, the choice of supporting hypotheses and the remove confirmation pass axe in both themes, for Management", async ({
  page,
  context,
  watcher,
  browser,
  browserName,
}, info) => {
  allow(120_000);
  // a team made for it: the demo's hypotheses all have questions now, and one with a question can't be removed
  const team = await newTeam(browser);
  await signIn(context, "mara");
  const mara: Person = { page, watcher, send: await sendFrom(context) };
  await addHypothesis(mara, team, {
    tactic: "persistence",
    text: "The actor keeps a way back in through scheduled tasks",
  });
  await addHypothesis(mara, team, { tactic: "collection", text: "The actor staged finance documents on FS-01" });
  await page.goto(`/management/plan/${team.id}`);
  await settle(page, watcher);
  await expect(
    page.getByRole("region", { name: "Hypotheses and questions" }).getByRole("article").first(),
  ).toBeVisible();
  const known = loadKnown();
  const where = { user: "mara", browser: browserName };
  const found = [];

  await startHypothesis(page, "Add a hypothesis");
  found.push(...(await scanThemes(page, where, known))); // adding
  await page.keyboard.press("Escape");
  await hypothesis(page, "scheduled tasks").getByRole("button", { name: "Edit the hypothesis" }).click();
  found.push(...(await scanThemes(page, where, known))); // editing: what testing has shown
  await page.getByRole("button", { name: "Remove from the plan…" }).click();
  found.push(...(await scanThemes(page, where, known))); // the confirmation
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("list", { name: "Requirements" }).getByRole("listitem").nth(1).getByRole("button").click();
  await page.getByRole("button", { name: "Choose hypotheses" }).click();
  found.push(...(await scanThemes(page, where, known))); // the choice of hypotheses
  await page.keyboard.press("Escape");

  save(info, "plan-hypotheses-management", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  watcher.expectNone();
});
