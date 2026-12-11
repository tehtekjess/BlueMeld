// What the specs about a plan's links to investigations share (plan-links.spec.ts, plan-links-layout.spec.ts): boards
// made and linked through the API, the questions a team's plan holds for them, the dialogs that link, and the one
// organization-wide setting these journeys change, taken by one test at a time. The callbacks passed to page.evaluate
// run in the browser, so they need the DOM types.
/// <reference lib="dom" />
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect, settle, slowdown, test, Watcher } from "./fixtures";
import { layoutProblems } from "./widths";
import {
  addHypothesis,
  addQuestion,
  closeOpened,
  list,
  onScreen,
  type Person,
  type RunTeam,
  question as questionRow,
} from "./plan-kit";

// ---- boards and links, through the API ----

/** What the plan's list says of a board that works a question, or serves none. */
export interface Linked {
  id: string;
  number: number;
  title: string;
  status: "draft" | "open" | "closed";
  ttp_reports?: number;
}

interface Opened {
  investigation: { id: string; number: number };
}

/** A board of the team's, opened as `who`; its id. */
export async function newBoard(who: Person, team: RunTeam, title: string): Promise<string> {
  return (await newBoardNumbered(who, team, title)).id;
}

/** The same, with the number the team gave it. */
export async function newBoardNumbered(
  who: Person,
  team: RunTeam,
  title: string,
): Promise<{ id: string; number: number }> {
  return (await who.send<Opened>("POST", `/workspaces/${team.id}/investigations`, { title })).investigation;
}

/** Link a question to boards, as `who`. */
export async function linkBoards(who: Person, team: RunTeam, question: string, add: readonly string[]): Promise<void> {
  await who.send("PUT", `/workspaces/${team.id}/plan/questions/${question}/investigations`, { add, remove: [] });
}

/** Link a board to questions and unlink it from others, as `who`. */
export async function linkQuestions(
  who: Person,
  board: string,
  add: readonly string[],
  remove: readonly string[] = [],
): Promise<void> {
  await who.send("PUT", `/investigations/${board}/plan`, { add, remove });
}

interface PlanList {
  questions: { id: string; text: string; status: string; investigations: Linked[] }[];
  unlinked: Linked[];
}

/** The plan as the server lists it for `who`. */
export async function planOf(who: Person, team: RunTeam): Promise<PlanList> {
  const r = await who.page.request.get(`/v1/workspaces/${team.id}/plan/list`);
  expect(r.ok(), await r.text()).toBeTruthy();
  return (await r.json()) as PlanList;
}

/** The boards that work a question, by id, in the order the list gives them. */
export async function workedIn(who: Person, team: RunTeam, question: string): Promise<string[]> {
  const found = (await planOf(who, team)).questions.find((q) => q.id === question);
  return (found?.investigations ?? []).map((inv) => inv.id);
}

/** The questions a board serves, by id, as the board reads them. */
export async function servedBy(who: Person, board: string): Promise<string[]> {
  const r = await who.page.request.get(`/v1/investigations/${board}/plan`);
  expect(r.ok(), await r.text()).toBeTruthy();
  return ((await r.json()) as { questions: { id: string }[] }).questions.map((q) => q.id);
}

/** What a question says, for the i-th of a team's: unique to the team, so a row is found by it. */
export function words(i: number | string, team: RunTeam): string {
  return `Question ${i}: which hosts were reached (${team.name})?`;
}

/** A plan with one hypothesis and `count` questions under it, at every priority; their ids, in the order made. */
export async function questionsUnder(
  mara: Person,
  team: RunTeam,
  count: number,
): Promise<{ hypothesis: string; ids: string[] }> {
  const hypothesis = await addHypothesis(mara, team, {
    tactic: "collection",
    text: `The actor staged finance documents on FS-01 (${team.name})`,
  });
  const ids: string[] = [];
  for (let i = 1; i <= count; i++)
    ids.push(
      await addQuestion(mara, team, {
        text: words(i, team),
        hypothesis_id: hypothesis,
        level: (["high", "medium", "low"] as const)[i % 3]!,
      }),
    );
  return { hypothesis, ids };
}

// ---- an executor ----

/** The contexts this kit opened, closed with the others after each test: an open page holds a live-update stream. */
const mine: BrowserContext[] = [];

/** Close what the test opened; call it from the spec's `afterEach`. */
export async function closeAll(): Promise<void> {
  await closeOpened();
  await Promise.all(mine.splice(0).map((c) => c.close()));
}

/** Someone with no role, only the `gold` executor group, in a browser of their own. `admin` adds them. */
export async function executor(browser: Browser, admin: Person): Promise<Pick<Person, "page" | "watcher">> {
  const stamp = `${Date.now()}-${test.info().project.name}-${test.info().workerIndex}`;
  const email = `xena-${stamp}@demo.test`.toLowerCase();
  const password = `plan-pass-${stamp}`;
  await admin.send("POST", "/admin/users", {
    display_name: "Xena Ortiz",
    email,
    password,
    roles: [],
    executor_groups: ["gold"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  mine.push(context);
  const r = await context.request.post("/v1/auth/login", { data: { email, password } });
  expect(r.ok(), await r.text()).toBeTruthy();
  const page = await context.newPage();
  return { page, watcher: new Watcher(page) };
}

// ---- where things are ----

export const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
export const INTEL = (team: RunTeam): string => `/intel/plan/${team.id}`;
export const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;
export const TEAM_BOARD = (team: RunTeam, board: string): string => `/app/w/${team.id}/i/${board}`;
export const INTEL_BOARD = (board: string): string => `/intel/b/${board}`;

/** Open a board's page, as a team member or the Intel cell, and wait for its title. */
export async function openBoard(who: Pick<Person, "page" | "watcher">, path: string, title: string): Promise<void> {
  await who.page.goto(path);
  await settle(who.page, who.watcher);
  await expect(who.page.getByRole("heading", { name: title, exact: true }).first()).toBeVisible();
}

/** "#3 Beacon from WKS-OPS-11", as the plan names a board. */
export function named(inv: { number: number; title: string }): string {
  return `#${inv.number} ${inv.title}`;
}

/** The Summary tab of a board's side panel, chosen. */
export async function showSummary(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { name: "Summary", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** The Plan section of a board's Summary. */
export function planSection(page: Page): Locator {
  return page.locator("#board-plan");
}

// ---- what a question's row says of its boards ----

/** The row of a question on the plan, by its words. */
export function row(page: Page, text: string): Locator {
  return questionRow(page, text);
}

/** The boards a question's row names, the links in the line headed by the investigations' name. */
export function workedLine(page: Page, text: string): Locator {
  return row(page, text).getByRole("list", { name: "Investigations that work it" });
}

/** The section of the plan's page that lists the boards no question has. */
export function unlinkedList(page: Page): Locator {
  return page.getByRole("region", { name: "Investigations not linked to a question" });
}

// ---- the dialogs that link ----

/** The dialog that links boards to a question. */
export function boardsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Link investigations to this question" });
}

/** The dialog that links questions to a board. */
export function questionsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Link questions to this investigation" });
}

/** The dialog that closes a board. */
export function closeDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Close this board?" });
}

/** One item of a dialog's checklist, by its words. */
export function item(dialog: Locator, label: string | RegExp): Locator {
  return dialog.getByRole("checkbox", { name: label });
}

/** The box that filters a dialog's long list. */
export function finder(dialog: Locator): Locator {
  return dialog.getByRole("searchbox");
}

// ---- Management's view setting ----

type View = "reviewed" | "live";

/** The folder that is the lock: made by one test at a time, on this machine. */
const LOCK = path.join(os.tmpdir(), "bluemeld-e2e-management-view.lock");
/** A lock older than this was left by a test that was killed. */
const STALE_MS = 2 * 60_000;
const POLL_MS = 200;

/** Wait for the lock on the organization's view setting and take it. Engines run at once, and the setting is the
 * organization's: one test's "live" must not reach another's "reviewed". */
async function take(): Promise<void> {
  const until = Date.now() + 2 * STALE_MS * slowdown();
  for (;;) {
    try {
      fs.mkdirSync(LOCK);
      return;
    } catch {
      const age = Date.now() - (fs.statSync(LOCK, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > STALE_MS) fs.rmSync(LOCK, { recursive: true, force: true });
      if (Date.now() > until) throw new Error("the organization's view setting stayed locked by another test");
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  }
}

/** Run `body` holding the lock on the organization's Management view setting, with the setting as it was found put back
 * afterwards, whatever happens. `admin` is signed in as the admin. */
export async function withManagementView<T>(
  admin: Person,
  body: (set: (view: View) => Promise<void>) => Promise<T>,
): Promise<T> {
  await take();
  const before = (
    (await (await admin.page.request.get("/v1/admin/organization")).json()) as { settings: { management_view?: View } }
  ).settings.management_view;
  const set = (view: View): Promise<void> =>
    admin.send("PUT", "/admin/organization", { settings: { management_view: view } }).then(() => undefined);
  try {
    return await body(set);
  } finally {
    try {
      await set(before ?? "reviewed");
    } finally {
      fs.rmSync(LOCK, { recursive: true, force: true });
    }
  }
}

// ---- layout ----

/** A sentence at the limit's scale, and one unbroken string of 80 characters. */
export const LONG =
  "Which of the finance share's folders did the actor read before the archive was built, and did any of them hold card or payroll data that the regulator must be told about within the 72 hours?";
export const UNBROKEN = "a1b2c3d4".repeat(10);

/** Everything inside each element that `selector` matches stays inside its right edge, and nothing runs out of its own
 * box (a long word it doesn't wrap): the box clips what does, so only this shows a word cut off. */
export async function insideProblems(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const box of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const edge = box.getBoundingClientRect().right + 1;
      const found = Array.from(box.querySelectorAll<HTMLElement>("*")).filter((e) => {
        const r = e.getBoundingClientRect();
        // a field scrolls its own text, and WebKit counts that in the scrollWidth of everything around it: so for a field,
        // and what holds one, only its place and its width count
        const holdsField = !!e.querySelector("input, textarea, select") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName);
        const runsOut =
          !holdsField &&
          e.clientWidth > 0 &&
          e.scrollWidth > e.clientWidth + 1 &&
          getComputedStyle(e).overflowX === "visible";
        // a dialog scrolls sideways to a field that has the focus, so a field is judged by its width, not its place
        const tooWide = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && r.width > box.clientWidth;
        return r.width > 0 && (r.right > edge || runsOut || tooWide);
      });
      for (const e of found.slice(0, 3))
        out.push(`${e.tagName.toLowerCase()}.${e.className} is cut off by ${sel}'s edge`);
    }
    return out.slice(0, 5);
  }, selector);
}

/** The line under a board's header is one line: its icon, label, link and "and N more" side by side, inside the window. */
export async function lineProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const line = document.querySelector<HTMLElement>(".plan-board-line");
    if (!line) return ["the line about the plan is missing"];
    const out: string[] = [];
    const parts = Array.from(line.children).map((e) => e.getBoundingClientRect());
    const top = Math.min(...parts.map((r) => r.top));
    const SAME_ROW_PX = 4;
    if (parts.some((r) => r.top - top > SAME_ROW_PX)) out.push("the line about the plan is on more than one row");
    const link = line.querySelector("a")!;
    const lineHeight = parseFloat(getComputedStyle(link).lineHeight);
    const ONE_AND_A_HALF = 1.5;
    if (link.getBoundingClientRect().height > lineHeight * ONE_AND_A_HALF)
      out.push("the question's link wraps in the line");
    if (parts.some((r) => r.right > document.documentElement.clientWidth + 1))
      out.push("the line runs out of the window");
    return out;
  });
}

/** Each question a board serves in its Plan section: the words, the status and the Unlink button side by side, the
 * button's icon inside the section, the words with every letter in their box, and nothing around the section scrolling
 * sideways. (The line under the words is cut with an ellipsis on purpose, and the button's box hangs a few pixels past the
 * list so that its icon lines up with the words.) */
export async function servedProblems(page: Page): Promise<string[]> {
  const rows = await page.evaluate(() => {
    const out: string[] = [];
    const section = document.querySelector("#board-plan");
    if (!section) return ["the Plan section is missing"];
    const edge = section.getBoundingClientRect().right + 1;
    for (const li of Array.from(section.querySelectorAll<HTMLElement>(".plan-served-one"))) {
      const words = li.querySelector(".plan-served-words")!.getBoundingClientRect();
      const rest = Array.from(li.children)
        .filter((e) => !e.classList.contains("plan-served-words"))
        .map((e) => e.getBoundingClientRect());
      if (rest.some((r) => r.left < words.right - 1)) out.push("a question's status or button overlaps its words");
      const icon = li.querySelector("button svg")?.getBoundingClientRect();
      if (icon && icon.right > edge) out.push("a question's Unlink icon is outside its section");
      const link = li.querySelector<HTMLElement>(".plan-served-words a")!;
      if (link.scrollWidth > link.clientWidth + 1 || link.getBoundingClientRect().right > words.right + 1)
        out.push("a question's words run out of their box");
    }
    return out.slice(0, 5);
  });
  const around = await page.evaluate(() => {
    const out: string[] = [];
    for (let p = document.querySelector("#board-plan")?.parentElement; p; p = p.parentElement)
      if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1)
        out.push(`${p.tagName.toLowerCase()}.${p.className} around the Plan section scrolls sideways`);
    return out;
  });
  return [...rows, ...around];
}

/** A dialog at the width the page is now: nothing sideways, nothing cut off in it, and the dialog and its buttons in the
 * window, whatever its list holds. */
export async function dialogProblems(
  page: Page,
  dialog: Locator,
  confirm: string | RegExp = "Save",
): Promise<string[]> {
  return [
    ...(await layoutProblems(page)),
    ...(await insideProblems(page, ".modal")),
    ...(await onScreen(dialog, "the dialog")),
    ...(await onScreen(
      dialog
        .locator(".modal-foot")
        .getByRole("button", typeof confirm === "string" ? { name: confirm, exact: true } : { name: confirm }),
      String(confirm),
    )),
    ...(await onScreen(dialog.getByRole("button", { name: "Cancel" }), "Cancel")),
  ];
}

/** Boards made for a team, each linked to the questions `to` says: titles as long as `title` makes them. */
export async function manyBoards(
  who: Person,
  team: RunTeam,
  count: number,
  title: (i: number) => string,
): Promise<{ id: string; number: number; title: string; name: string }[]> {
  const made = [];
  for (let i = 1; i <= count; i++) {
    const t = title(i);
    const { id, number } = await newBoardNumbered(who, team, t);
    made.push({ id, number, title: t, name: named({ number, title: t }) });
  }
  return made;
}

/** Title i is now and then a long sentence, or an unbroken string; the team's name makes it its own. */
export function longTitle(i: number, team: RunTeam): string {
  if (i % 5 === 0) return `${LONG} (b${i}, ${team.name})`;
  if (i % 7 === 0) return `Beacon ${UNBROKEN} (b${i}, ${team.name})`;
  return `Beacon ${i} from WKS-OPS-${i} (${team.name})`;
}

export { list };
