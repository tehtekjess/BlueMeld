// What the plan's question specs share (plan-questions.spec.ts, plan-questions-layout.spec.ts): people in browsers of
// their own, a team made for each journey, and the plan's rows by their words. The engines run at once and other specs
// count what Blue team 1 holds, so every journey works on a team it adds.
// The callbacks passed to page.evaluate run in the browser, so they need the DOM types.
/// <reference lib="dom" />
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { test, expect, signIn, settle, slowdown, teamCode, Watcher, type Who } from "./fixtures";
import { layoutProblems } from "./widths";

/** Each journey's contexts, closed after the test: an open page holds a live-update stream (see flows.spec.ts). */
const opened: BrowserContext[] = [];

/** Close what the test opened; call it from the spec's `afterEach`. */
export async function closeOpened(): Promise<void> {
  await Promise.all(opened.splice(0).map((c) => c.close()));
}

export type Send = <T = unknown>(
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  data?: unknown,
) => Promise<T>;

export interface Person {
  page: Page;
  watcher: Watcher;
  send: Send;
}

/** Calls the API as whoever `context` is signed in as; a refusal fails the test with its reason. */
export async function sendFrom(context: BrowserContext): Promise<Send> {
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

/** A demo user in a browser of their own. */
export async function as(browser: Browser, who: Who): Promise<Person> {
  const context = await open(browser);
  await signIn(context, who);
  return personOf(context);
}

/** A team made for one run, with a hunter (Pat) and a lead (Lena). */
export interface RunTeam {
  id: string;
  name: string;
  members: Record<"pat" | "lena", { email: string; password: string }>;
}

/** A team with a hunter, Pat, and its lead, Lena, new for this run. */
export async function newTeam(browser: Browser, label: string): Promise<RunTeam> {
  const admin = await as(browser, "admin");
  const stamp = `${Date.now()}-${test.info().project.name}-${test.info().workerIndex}`;
  const name = `${label} ${stamp}`;
  const { id } = await admin.send<{ id: string }>("POST", "/admin/workspaces", { name, code: teamCode() });
  const make = async (first: string, display: string, role: "investigator" | "lead") => {
    const email = `${first}-${stamp}@demo.test`.toLowerCase();
    const password = `plan-pass-${stamp}`;
    await admin.send("POST", "/admin/users", {
      display_name: display,
      email,
      password,
      roles: [{ role, workspace_id: id }],
    });
    return { email, password };
  };
  const pat = await make("pat", "Pat Planner", "investigator");
  const lena = await make("lena", "Lena Lead", "lead");
  return { id, name, members: { pat, lena } };
}

/** One of the team's own people, in a browser of their own. */
export async function asMember(browser: Browser, team: RunTeam, who: keyof RunTeam["members"]): Promise<Person> {
  const context = await open(browser);
  const r = await context.request.post("/v1/auth/login", { data: team.members[who] });
  expect(r.ok(), await r.text()).toBeTruthy();
  return personOf(context);
}

/** How long a toast may take to appear after its click (scaled for the engine). */
const TOAST_WAIT_MS = 15_000;

/** Click `button` and expect a toast saying `text`; the wait starts first, as a toast shows for 3 s. */
export async function clickForToast(button: Locator, page: Page, text: string): Promise<void> {
  const shown = page
    .locator(".toasts .toast")
    .filter({ hasText: text })
    .first()
    .waitFor({ timeout: TOAST_WAIT_MS * slowdown() });
  await Promise.all([shown, button.click()]);
}

/** Press `key` and expect a toast saying `text`. */
export async function pressForToast(page: Page, key: string, text: string): Promise<void> {
  const shown = page
    .locator(".toasts .toast")
    .filter({ hasText: text })
    .first()
    .waitFor({ timeout: TOAST_WAIT_MS * slowdown() });
  await Promise.all([shown, page.keyboard.press(key)]);
}

/** The plan's heading for the list of hypotheses and questions. */
export const LIST = "Hypotheses and questions";

/** Open a plan's page and wait for its list. */
export async function openAt(who: Pick<Person, "page" | "watcher">, path: string): Promise<void> {
  await who.page.goto(path);
  await settle(who.page, who.watcher);
  await expect(who.page.getByRole("heading", { level: 1 })).toContainText("Plan");
  await expect(who.page.getByRole("region", { name: LIST })).toBeVisible();
}

/** The list of hypotheses and questions. */
export function list(page: Page): Locator {
  return page.getByRole("region", { name: LIST });
}

/** The plan's page-head button, a menu: "Add to the plan", or "Suggest for the plan" for someone who doesn't decide. */
export function addMenu(page: Page, decides: boolean): Locator {
  return page
    .locator(".page-head")
    .getByRole("button", { name: decides ? "Add to the plan" : "Suggest for the plan", exact: true });
}

/** Open the page's menu and choose what it offers: "Add a question", "Suggest a hypothesis" and so on. */
export async function chooseFromAdd(page: Page, decides: boolean, item: string): Promise<void> {
  await addMenu(page, decides).click();
  await page.locator(".page-head .menu").getByRole("button", { name: item, exact: true }).click();
}

/** One hypothesis, by its words. */
export function hypothesis(page: Page, words: string): Locator {
  return page.getByRole("article", { name: words });
}

/** One question, by its words. */
export function question(page: Page, words: string): Locator {
  return list(page).getByRole("listitem").filter({ hasText: words });
}

/** Choose By tactic, or By priority. */
export async function arrange(page: Page, by: "By tactic" | "By priority"): Promise<void> {
  await page.getByRole("tab", { name: by }).click();
  await expect(page.getByRole("tab", { name: by })).toHaveAttribute("aria-selected", "true");
}

/** By priority, show the answered questions too, which are folded at the end of each priority; there have to be some. */
export async function showAnswered(page: Page): Promise<void> {
  const folded = list(page).getByRole("button", { name: /^\d+ answered questions?$/, expanded: false });
  await expect(folded.first()).toBeVisible();
  while ((await folded.count()) > 0) await folded.first().click();
}

/** A question's menu, opened: the button's menu, as one can look at it. */
export async function openMenu(row: Locator): Promise<Locator> {
  await row.getByRole("button", { name: "More actions" }).click();
  return row.page().locator(".menu");
}

/** What a question's menu offers, one of its items. */
export function menuItem(page: Page, name: string): Locator {
  return page.locator(".menu").getByRole("button", { name, exact: true });
}

/** Choose `name` in the row's menu. */
export async function pickFromMenu(row: Locator, name: string): Promise<void> {
  await openMenu(row);
  await menuItem(row.page(), name).click();
}

export interface PlanQuestionLite {
  id: string;
  text: string;
  level: "high" | "medium" | "low";
  state: string;
  status: string;
}

export interface Requirement {
  id: string;
  text: string;
}

/** The incident's requirements, in order. */
export async function requirements(who: Person, team: RunTeam): Promise<Requirement[]> {
  const r = await who.page.request.get(`/v1/workspaces/${team.id}/plan/requirements`);
  return ((await r.json()) as { requirements: Requirement[] }).requirements;
}

/** The plan's questions as the server lists them: on the plan in the order they are worked, then those suggested. */
export async function questionsOf(who: Person, team: RunTeam): Promise<PlanQuestionLite[]> {
  const r = await who.page.request.get(`/v1/workspaces/${team.id}/plan/list`);
  return ((await r.json()) as { questions: PlanQuestionLite[] }).questions;
}

interface Added {
  id: string;
}

export async function addHypothesis(
  who: Person,
  team: RunTeam,
  h: { tactic: string; text: string; why?: string; requirement_ids?: string[] },
): Promise<string> {
  return (await who.send<Added>("POST", `/workspaces/${team.id}/plan/hypotheses`, h)).id;
}

export interface NewQuestion {
  text: string;
  hypothesis_id?: string;
  requirement_id?: string;
  level?: "high" | "medium" | "low";
}

/** Add a question as `who`: on the plan for someone who decides, suggested for anyone else. */
export async function addQuestion(who: Person, team: RunTeam, q: NewQuestion): Promise<string> {
  return (await who.send<Added>("POST", `/workspaces/${team.id}/plan/questions`, q)).id;
}

/** `target` as a person sees it, in the window now: inside its width and its height. */
export async function onScreen(target: Locator, name: string): Promise<string[]> {
  const inside = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight;
  });
  return inside ? [] : [`${name} is not on screen`];
}

/** Which of `words` are in `region`'s rows, in the order the rows stand on the page. */
export async function orderIn(region: Locator, words: readonly string[]): Promise<string[]> {
  const rows = await region.getByRole("listitem").allInnerTexts();
  return words
    .map((w) => ({ w, at: rows.findIndex((row) => row.includes(w)) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.w);
}

// ---- what the filters and the tactic strip share ----

/** Tick a checkbox (or take the tick off) and wait for the page to show it: what it filters is drawn after the click. */
export async function tick(box: Locator, on = true): Promise<void> {
  await box.click();
  if (on) await expect(box).toBeChecked();
  else await expect(box).not.toBeChecked();
}

/** The group of the plan by priority that is named `level`. */
export function level(page: Page, name: "High" | "Medium" | "Low"): Locator {
  return list(page).getByRole("region", { name, exact: true });
}

/** The filters beside the view switch. */
export function filters(page: Page): Locator {
  return page.getByRole("group", { name: "Show only" });
}

/** One of the filters that is a button that stays pressed. */
export function toggle(page: Page, name: string): Locator {
  return filters(page).getByRole("button", { name, exact: true });
}

/** The requirement filter's button, whatever it says it has chosen. */
export function requirementButton(page: Page): Locator {
  return filters(page).getByRole("button", { name: /^Filter by requirement/ });
}

/** The cell of the tactic strip for a tactic. */
export function cell(page: Page, tactic: string): Locator {
  return page.getByRole("region", { name: "Tactics" }).getByRole("button", { name: new RegExp(`^${tactic}:`) });
}

/** What the address of the page holds. */
export function address(page: Page): URLSearchParams {
  return new URL(page.url()).searchParams;
}

/** The line beside the list's heading that counts what shows. */
export function counts(page: Page): Locator {
  return page.locator(".plan-list-head > .plan-meta");
}

/** People of the team by name, to give questions an owner. */
export async function peopleOf(who: Person, team: RunTeam): Promise<Record<string, string>> {
  const r = await who.page.request.get(`/v1/workspaces/${team.id}/plan/people`);
  return Object.fromEntries(((await r.json()) as { id: string; name: string }[]).map((p) => [p.name, p.id]));
}

/** Give a question an owner, as someone who orders. */
export async function own(who: Person, team: RunTeam, id: string, owner: string): Promise<void> {
  await who.send("PUT", `/workspaces/${team.id}/plan/questions/${id}/owner`, {
    user_id: (await peopleOf(who, team))[owner],
  });
}

export async function answer(who: Person, team: RunTeam, id: string): Promise<void> {
  await who.send("POST", `/workspaces/${team.id}/plan/questions/${id}/answer`, { text: "Only j.moreno, at 14:03." });
}

/** A team whose plan holds five questions under two hypotheses: Pat owns Alpha and Bravo, which are open, and Charlie,
 * which is answered; Lena owns Delta; Echo has no owner. */
export async function fiveQuestions(mara: Person, team: RunTeam): Promise<Record<string, string>> {
  const collecting = await addHypothesis(mara, team, {
    tactic: "collection",
    text: `The actor staged finance documents on FS-01 (${team.name})`,
  });
  const running = await addHypothesis(mara, team, {
    tactic: "execution",
    text: `The actor ran a macro from Invoice_4471.docm (${team.name})`,
  });
  const ask = async (
    name: string,
    under: string,
    at: "high" | "medium" | "low",
    by?: { owner?: string; done?: true },
  ) => {
    const text = `${name}: which hosts were reached (${team.name})?`;
    const id = await addQuestion(mara, team, { text, hypothesis_id: under, level: at });
    if (by?.owner) await own(mara, team, id, by.owner);
    if (by?.done) await answer(mara, team, id);
    return [name, text] as const;
  };
  return Object.fromEntries([
    await ask("Alpha", collecting, "high", { owner: "Pat Planner" }),
    await ask("Bravo", running, "medium", { owner: "Pat Planner" }),
    await ask("Charlie", collecting, "high", { owner: "Pat Planner", done: true }),
    await ask("Delta", running, "low", { owner: "Lena Lead" }),
    await ask("Echo", collecting, "high"),
  ]);
}

// ---- layout ----

/** Below this width a question's priority, status, owner and time are on a line under its words (SPEC 2.21). */
const STACKED_BELOW = 860;

/** Nothing in the list reaches past the list's own edge, or runs out of its own box (a long word the box doesn't wrap):
 * the list clips what does, so only this shows a word cut off. */
export async function cutOffProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const box = document.querySelector(".plan-list");
    if (!box) return [];
    const edge = box.getBoundingClientRect().right + 1;
    const found = Array.from(box.querySelectorAll<HTMLElement>("*")).filter((e) => {
      const r = e.getBoundingClientRect();
      const runsOut =
        e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible";
      return r.width > 0 && (r.right > edge || runsOut);
    });
    return found.slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${e.className} is cut off by the list's edge`);
  });
}

/** The columns line up down the whole list, under the names over them: each starts at one place for every row. Below 860
 * px the rows stack, and each one's priority, status, owner and time are then under its words, with no names over them. */
export async function columnProblems(page: Page): Promise<string[]> {
  return page.evaluate((stackedBelow) => {
    const out: string[] = [];
    const box = document.querySelector(".plan-list");
    if (!box) return out;
    const seen = (e: Element): boolean => e.getClientRects().length > 0;
    if (innerWidth <= stackedBelow) {
      if (Array.from(box.querySelectorAll(".plan-cols")).some(seen))
        out.push("the names of the columns show on a narrow row");
      const rows = Array.from(box.querySelectorAll<HTMLElement>(".plan-q")).filter(seen);
      const flat = rows.filter((r) => {
        const words = r.querySelector(".plan-q-main")!.getBoundingClientRect();
        return r.querySelector(".plan-q-pri")!.getBoundingClientRect().top < words.bottom - 1;
      });
      if (flat.length) out.push(`${flat.length} narrow row(s) keep their priority beside their words`);
      return out;
    }
    for (const name of ["pri", "status", "owner", "updated", "actions"]) {
      const lefts = Array.from(box.querySelectorAll(`.plan-q > .plan-q-${name}`))
        .filter(seen)
        .map((e) => Math.round(e.getBoundingClientRect().left));
      if (lefts.length && Math.max(...lefts) - Math.min(...lefts) > 1)
        out.push(`the ${name} column starts at ${[...new Set(lefts)].sort((a, b) => a - b).join(", ")}`);
    }
    return out;
  }, STACKED_BELOW);
}

/** Everything the plan's list must hold at the width the page is now: no sideways scroll, nothing past the edge or cut
 * off, the columns in line, and the main action in view. */
export async function planProblems(page: Page, action: Locator, name: string): Promise<string[]> {
  await page.evaluate(() => document.querySelectorAll(".ws-outlet, main").forEach((e) => (e.scrollTop = 0)));
  return [
    ...(await layoutProblems(page)),
    ...(await cutOffProblems(page)),
    ...(await columnProblems(page)),
    ...(await onScreen(action, name)),
  ];
}
