// What the specs of a question's investigation plan share (plan-investigation*.spec.ts, SPEC 2.21): a question to work
// on, technical questions put there through the API, the page's parts by their names, and the checks that only a browser
// with the real stylesheets can make. The people, the teams and the plan's own rows are in plan-kit.ts.
// The callbacks passed to page.evaluate run in the browser, so they need the DOM types.
/// <reference lib="dom" />
import type { Locator, Page } from "@playwright/test";
import { expect, settle } from "./fixtures";
import { addHypothesis, addQuestion, onScreen, type Person, type RunTeam } from "./plan-kit";
import { layoutProblems } from "./widths";

// ---- where the page is ----

/** A question's investigation plan, as a hunter, the Intel cell and Management reach it. */
export const HUNTER_AT = (team: RunTeam, pq: string): string => `/app/w/${team.id}/plan/${pq}`;
export const INTEL_AT = (team: RunTeam, pq: string): string => `/intel/plan/${team.id}/${pq}`;
export const MANAGEMENT_AT = (team: RunTeam, pq: string): string => `/management/plan/${team.id}/${pq}`;
/** The team's plan, as a hunter reaches it. */
export const PLAN_AT = (team: RunTeam): string => `/app/w/${team.id}/plan`;

/** Open a question's page and wait for its grid. */
export async function openQuestionAt(who: Pick<Person, "page" | "watcher">, path: string): Promise<void> {
  await who.page.goto(path);
  await settle(who.page, who.watcher);
  await expect(who.page.getByRole("heading", { name: "Technical questions", level: 2 })).toBeVisible();
}

// ---- what the API holds ----

export interface StepIn {
  what: string;
  looking_for?: string;
  outcome?: string;
  note?: string;
  id?: string;
}

export interface SourceIn {
  name: string;
  gap?: string;
  steps: StepIn[];
  id?: string;
}

/** A technical question as it is sent. */
export interface RowIn {
  text: string;
  why?: string;
  ttps?: string[];
  sources?: SourceIn[];
}

export interface Step {
  id: string;
  what: string;
  looking_for: string;
  outcome: string;
  note: string;
}

export interface Source {
  id: string;
  name: string;
  gap: string;
  steps: Step[];
}

/** A technical question as the server stores it. */
export interface Row {
  id: string;
  text: string;
  why: string;
  ttps: { id: string; name: string | null }[];
  sources: Source[];
  answer: { text: string } | null;
  version: number;
}

const planOf = (team: RunTeam): string => `/workspaces/${team.id}/plan`;

/** Add a technical question to a question's plan, as someone who works on it. */
export async function addRow(who: Person, team: RunTeam, pq: string, row: RowIn): Promise<Row> {
  return who.send<Row>("POST", `${planOf(team)}/questions/${pq}/rows`, row);
}

/** The question's technical questions, in order, as the server has them now. */
export async function rowsOf(who: Person, team: RunTeam, pq: string): Promise<Row[]> {
  const r = await who.page.request.get(`/v1${planOf(team)}/questions/${pq}/rows`);
  expect(r.ok(), `GET rows: ${r.status()} ${await r.text()}`).toBeTruthy();
  return ((await r.json()) as { rows: Row[] }).rows;
}

/** One technical question, as the server has it now. */
export async function rowNow(who: Person, team: RunTeam, pq: string, id: string): Promise<Row> {
  const found = (await rowsOf(who, team, pq)).find((r) => r.id === id);
  expect(found, `the technical question ${id} is stored`).toBeDefined();
  return found!;
}

/** A technical question as it is sent back to be saved. */
export type RowSent = Required<RowIn> & { version: number };

/** A stored technical question as it is sent back to be saved: every id kept, so every result stays. */
export function sentBack(row: Row): RowSent {
  return {
    text: row.text,
    why: row.why,
    ttps: row.ttps.map((t) => t.id),
    version: row.version,
    sources: row.sources.map((s) => ({
      id: s.id,
      name: s.name,
      gap: s.gap,
      steps: s.steps.map((k) => ({ id: k.id, what: k.what, looking_for: k.looking_for })),
    })),
  };
}

/** Save a technical question whole, as somebody else would from their own page: `change` edits what was stored. */
export async function saveAs(who: Person, team: RunTeam, row: Row, change: (sent: RowSent) => void): Promise<Row> {
  const sent = sentBack(row);
  change(sent);
  return who.send<Row>("PUT", `${planOf(team)}/rows/${row.id}`, sent);
}

/** Record what came of a query, as somebody else would. */
export async function record(
  who: Person,
  team: RunTeam,
  step: string,
  result: { outcome?: string; note?: string },
): Promise<void> {
  await who.send("PATCH", `${planOf(team)}/steps/${step}`, result);
}

/** What an API call answers, for a call that is meant to be refused. */
export async function attempt(
  who: Person,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  data?: unknown,
): Promise<{ status: number; text: string }> {
  const context = who.page.context();
  const me = (await (await context.request.get("/v1/me")).json()) as { csrf_token: string };
  const r = await context.request.fetch(`/v1${url}`, { method, data, headers: { "X-CSRF-Token": me.csrf_token } });
  return { status: r.status(), text: await r.text() };
}

/** Fail with every problem the page met, but the refusals that a test brought about on purpose: the server's answers to
 * what the page sent, which the page is to take well. */
export function expectNoneBut(who: Person, refused: RegExp): void {
  who.watcher.problems = who.watcher.problems.filter((p) => !(p.kind === "client error" && refused.test(p.detail)));
  who.watcher.expectNone();
}

/** A question on a team's plan, under a hypothesis, for Management to set up. */
export interface Asked {
  id: string;
  words: string;
  under: string;
}

export async function aQuestion(mara: Person, team: RunTeam, name = "Which finance folders were read"): Promise<Asked> {
  const under = `The actor staged finance documents on FS-01 (${team.name})`;
  const hyp = await addHypothesis(mara, team, { tactic: "collection", text: under });
  const words = `${name} before the archive was built (${team.name})?`;
  const id = await addQuestion(mara, team, { text: words, hypothesis_id: hyp, level: "high" });
  return { id, words, under };
}

/** A technical question with one source and one query: enough to be seen on the grid. */
export function small(text: string, source = "Proxy logs", what = "index=proxy dest=files.example"): RowIn {
  return { text, sources: [{ name: source, steps: [{ what, looking_for: "More than 1 GB out" }] }] };
}

// ---- the page's parts, by what a person calls them ----

/** The technical question that has `words` in it, drawn for reading. */
export function techRow(page: Page, words: string): Locator {
  return page.locator("li.plan-tech-row").filter({ hasText: words });
}

/** One technical question, by its id, however it is drawn. */
export function techRowById(page: Page, id: string): Locator {
  return page.locator(`li.plan-tech-row[id="${id}"]`);
}

/** The technical question that is open for editing. */
export function editor(page: Page): Locator {
  return page.locator("li.plan-tech-row.editing");
}

/** The line at the grid's foot. */
export function entry(page: Page): Locator {
  return page.getByRole("group", { name: "Add a technical question" });
}

/** One box of the line at the grid's foot: "Technical question", "TTP", "Source", "Query or action", "Looking for". */
export function entryBox(page: Page, name: string): Locator {
  return entry(page).getByRole("textbox", { name, exact: true });
}

/** What the page asks before what was typed goes. */
export function discard(page: Page): Locator {
  return page.getByRole("dialog", { name: "Discard what you typed?" });
}

/** The grid's heading line: "2 technical questions · 1 answered · …". */
export function tally(page: Page): Locator {
  return page.locator(".plan-section-head > .plan-meta");
}

/** The primary button of the page: the one that is the thing to do next. */
export function primary(page: Page): Locator {
  return page.locator(".page .btn-primary").first();
}

/** The pencil of a technical question that shows for reading. */
export function pencil(row: Locator): Locator {
  return row.getByRole("button", { name: "Edit the technical question" });
}

/** Fill the line at the foot, a box at a time, by the keyboard alone: the cursor is in the first box when it starts. */
export async function typeInEntry(
  page: Page,
  line: { text: string; ttps?: string; source?: string; what?: string[]; lookingFor?: string },
): Promise<void> {
  await expect(entryBox(page, "Technical question")).toBeFocused();
  await page.keyboard.type(line.text);
  await page.keyboard.press("Tab");
  if (line.ttps) await page.keyboard.type(line.ttps);
  await page.keyboard.press("Tab");
  if (line.source) await page.keyboard.type(line.source);
  await page.keyboard.press("Tab");
  for (const [i, part] of (line.what ?? []).entries()) {
    if (i > 0) await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(part);
  }
  await page.keyboard.press("Tab");
  if (line.lookingFor) await page.keyboard.type(line.lookingFor);
}

/** Press a key and wait for the API's answer to the save it starts. */
export async function pressAndSave(page: Page, key: string, method: string, urlPart: string): Promise<void> {
  const saved = page.waitForResponse(
    (r) => r.request().method() === method && r.url().includes(urlPart) && r.status() < 400,
  );
  await page.keyboard.press(key);
  await saved;
}

// ---- layout ----

/** Below this width the grid is a card for each technical question (SPEC 2.21). */
const CARDS_BELOW = 1100;

/** A cell may start this far from the name of its column: the border that sets it off from the one before. */
const COLUMN_SLACK = 3;

/** What is wrong with how the grid is drawn at the width the page is now: the page scrolls sideways, something runs out
 * of its box, the columns don't line up under their names, or (as cards) the names of the columns are missing. */
export async function gridProblems(page: Page): Promise<string[]> {
  const found = [...(await layoutProblems(page))];
  found.push(
    ...(await page.evaluate(
      ({ cardsBelow, slack }) => {
        const out: string[] = [];
        const box = document.querySelector<HTMLElement>(".plan-tech");
        if (!box) return ["the grid is not drawn"];
        const edge = box.getBoundingClientRect().right + 1;
        const cut = Array.from(box.querySelectorAll<HTMLElement>("*")).filter((e) => {
          const r = e.getBoundingClientRect();
          const runsOut =
            e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible";
          return r.width > 0 && (r.right > edge || runsOut);
        });
        for (const e of cut.slice(0, 5))
          out.push(`${e.tagName.toLowerCase()}.${e.className} is cut off by the grid's edge`);

        const seen = (e: Element): boolean => e.getClientRects().length > 0;
        const head = document.querySelector(".plan-tech-cols");
        if (innerWidth > cardsBelow) {
          if (!head || !seen(head)) return [...out, "the names of the columns are missing"];
          const names = Array.from(head.children).map((c) => Math.round(c.getBoundingClientRect().left));
          const cells = [
            ".plan-tech-q",
            ".plan-tech-ttps",
            ".plan-tech-sname",
            ".plan-tech-what",
            ".plan-tech-look",
            ".plan-tech-result",
          ];
          cells.forEach((sel, i) => {
            const lefts = Array.from(box.querySelectorAll(`.plan-tech-row:not(.editing) ${sel}`))
              .filter(seen)
              .map((e) => Math.round(e.getBoundingClientRect().left));
            const wrong = lefts.filter((l) => Math.abs(l - names[i]!) > slack);
            if (wrong.length)
              out.push(`${wrong.length} cell(s) of "${head.children[i]!.textContent}" are not under its name`);
          });
        } else {
          if (head && seen(head)) out.push("the names of the columns show over cards");
          const labels = Array.from(box.querySelectorAll(".plan-tech-row:not(.editing) .plan-cell-label")).filter(
            (e) => !seen(e) || getComputedStyle(e).position === "absolute",
          );
          if (labels.length) out.push(`${labels.length} cell(s) of a card have no visible name`);
        }
        return out;
      },
      { cardsBelow: CARDS_BELOW, slack: COLUMN_SLACK },
    )),
  );
  return found;
}

/** The scrolling frame of `target`: the nearest ancestor that scrolls, else the page. */
export async function scrollTo(target: Locator, fraction: number): Promise<void> {
  await target.evaluate((el, f) => {
    const scrolls = (e: Element): boolean =>
      /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1;
    let frame: Element = document.scrollingElement ?? document.documentElement;
    for (let p = el.parentElement; p; p = p.parentElement)
      if (scrolls(p)) {
        frame = p;
        break;
      }
    const top = frame === document.scrollingElement ? 0 : frame.getBoundingClientRect().top;
    const at = el.getBoundingClientRect();
    const room = Math.max(0, at.height - (innerHeight - top));
    frame.scrollTop += at.top - top + f * room; // the row moves up by that part of what it has to go
  }, fraction);
}

/** A long technical question is scrolled from its top to its end, in steps: `target` is on screen at each, and the
 * names of the columns stay in view while rows pass under them. */
export async function onScreenWhileScrolling(row: Locator, target: Locator, name: string): Promise<string[]> {
  const found: string[] = [];
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    await scrollTo(row, fraction);
    found.push(...(await onScreen(target, name)).map((p) => `${p} at ${Math.round(fraction * 100)}% of the row`));
  }
  return found;
}

/** The names of the columns stay at the top of the frame while a row far down the grid is in view (wide screens only). */
export async function headStaysInView(page: Page, far: Locator): Promise<string[]> {
  if ((page.viewportSize()?.width ?? 0) <= CARDS_BELOW) return [];
  await scrollTo(far, 0);
  return onScreen(page.locator(".plan-tech-cols"), "the names of the columns");
}
