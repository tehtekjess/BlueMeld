// What the specs of a plan's technical questions worked in investigations share (plan-worked*.spec.ts, SPEC 2.21):
// boards, cards and results made through the API, and the page's parts by their names. The people and the teams are in
// plan-kit.ts, the investigation plan's own parts in plan-tech-kit.ts, the links to boards in plan-links-kit.ts, the
// checks of layout in plan-worked-layout-kit.ts.
import type { Browser, Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";
import { addQuestion, as, asMember, newTeam, type NewQuestion, type Person, type RunTeam } from "./plan-kit";
import { linkBoards, newBoardNumbered, named } from "./plan-links-kit";
import { aQuestion, techRow, type Asked, type RowIn } from "./plan-tech-kit";

// ---- people and a question to work on ----

/** A question worked on by a team made for the journey, with the people who read and change it. */
export interface Setup {
  team: RunTeam;
  mara: Person;
  asked: Asked;
  pat: Person;
}

/** A team, Management's question on its plan (Mara), and Pat, a hunter of the team. */
export async function setUp(browser: Browser, label: string, name?: string): Promise<Setup> {
  const team = await newTeam(browser, label);
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team, name);
  const pat = await asMember(browser, team, "pat");
  return { team, mara, asked, pat };
}

/** A board of the team, linked to the question: how the plan names it. */
export interface Board {
  id: string;
  number: number;
  title: string;
  name: string;
}

export async function boardFor(who: Person, team: RunTeam, pq: string, title: string): Promise<Board> {
  const made = await looseBoard(who, team, title);
  await linkBoards(who, team, pq, [made.id]);
  return made;
}

/** A board of the team that serves no question yet. */
export async function looseBoard(who: Person, team: RunTeam, title: string): Promise<Board> {
  const made = await newBoardNumbered(who, team, title);
  return { ...made, title, name: named({ number: made.number, title }) };
}

// ---- what is stored, through the API ----

const planOf = (team: RunTeam): string => `/workspaces/${team.id}/plan`;

/** A technical question with one source and the queries `what` says; each query's result is `outcome` ("found" by default,
 * so that a result can cite cards). */
export function withQueries(text: string, what: readonly string[], outcome = "found"): RowIn {
  return {
    text,
    sources: [
      {
        name: "EDR, file events",
        steps: what.map((w) => ({ what: w, looking_for: "Archives written at night", outcome })),
      },
    ],
  };
}

interface Stored {
  id: string;
  investigation: { id: string; number: number } | null;
  sources: { steps: { id: string; what: string; cards?: { id: string; label: string }[] }[] }[];
}

/** One technical question as the server has it now: the board that works it, and each query's id with the cards cited. */
export async function worked(
  who: Person,
  team: RunTeam,
  pq: string,
  row: string,
): Promise<{ board: string | null; queries: { id: string; what: string; cards: string[] }[] }> {
  const r = await who.page.request.get(`/v1${planOf(team)}/questions/${pq}/rows`);
  expect(r.ok(), await r.text()).toBeTruthy();
  const found = ((await r.json()) as { rows: Stored[] }).rows.find((x) => x.id === row);
  expect(found, `the technical question ${row} is stored`).toBeDefined();
  return {
    board: found!.investigation?.id ?? null,
    queries: found!.sources.flatMap((s) =>
      s.steps.map((k) => ({ id: k.id, what: k.what, cards: (k.cards ?? []).map((c) => c.id) })),
    ),
  };
}

/** Say which board works a technical question, as `who`. */
export async function workRowIn(who: Person, team: RunTeam, row: string, board: string | null): Promise<void> {
  await who.send("PUT", `${planOf(team)}/rows/${row}/investigation`, { investigation_id: board });
}

/** Cards cited in a query's result and cards left out of it, by id. */
export interface CitedChange {
  add: readonly string[];
  remove: readonly string[];
}

/** Change which cards a query's result cites, as `who`. */
export async function changeCited(who: Person, team: RunTeam, step: string, change: CitedChange): Promise<void> {
  await who.send("PUT", `${planOf(team)}/steps/${step}/cards`, change);
}

/** Cite cards in a query's result, as `who`. */
export async function citeCards(who: Person, team: RunTeam, step: string, add: readonly string[]): Promise<void> {
  await changeCited(who, team, step, { add, remove: [] });
}

/** Post a note on a board as `who`; its id. */
export async function postCard(who: Person, board: string, body: string): Promise<string> {
  return (await who.send<{ id: string }>("POST", `/investigations/${board}/cards`, { body, kind: "note" })).id;
}

/** `count` notes on a board, by `body(i)`; their ids in the order posted. Posted a few at a time: the order is not
 * the point, the number is. */
export async function postCards(
  who: Person,
  board: string,
  count: number,
  body: (i: number) => string,
): Promise<string[]> {
  const BATCH = 10;
  const ids: string[] = [];
  for (let from = 1; from <= count; from += BATCH) {
    const upto = Math.min(count, from + BATCH - 1);
    const batch = Array.from({ length: upto - from + 1 }, (_, k) => postCard(who, board, body(from + k)));
    ids.push(...(await Promise.all(batch)));
  }
  return ids;
}

/** Answer a technical question, as `who`. */
export async function answerRow(who: Person, team: RunTeam, row: string, text: string): Promise<void> {
  await who.send("PUT", `${planOf(team)}/rows/${row}/answer`, { text });
}

/** Another question under the hypothesis `asked` sits under, as the one who sets up the plan; its id. */
export async function alsoAsk(
  mara: Person,
  team: RunTeam,
  asked: Asked,
  q: Omit<NewQuestion, "hypothesis_id">,
): Promise<string> {
  const r = await mara.page.request.get(`/v1${planOf(team)}/list`);
  const found = ((await r.json()) as { hypotheses: { id: string; text: string }[] }).hypotheses.find(
    (h) => h.text === asked.under,
  );
  expect(found, "the hypothesis the question sits under").toBeDefined();
  return addQuestion(mara, team, { ...q, hypothesis_id: found!.id });
}

/** Delete a card from its board, as `who`. */
export async function deleteCard(who: Person, card: string): Promise<void> {
  await who.send("DELETE", `/cards/${card}`);
}

/** The Intel cell's, a team's and Management's page of a board, as they link to it. */
export const BOARD_PATH = {
  hunter: (team: RunTeam, id: string): string => `/app/w/${team.id}/i/${id}`,
  intel: (_team: RunTeam, id: string): string => `/intel/b/${id}`,
  management: (_team: RunTeam, id: string): string => `/management/i/${id}`,
};

// ---- the page's parts, by what a person calls them ----

/** A technical question's row, by its words. */
export function rowOf(page: Page, words: string): Locator {
  return techRow(page, words);
}

/** The part of a row that names the investigation that works it. */
export function workedPart(row: Locator): Locator {
  return row.locator(".plan-tech-worked");
}

/** The link "Worked in #N title". */
export function workedLink(row: Locator): Locator {
  return workedPart(row).getByRole("link", { name: /^Worked in #/ });
}

/** The button that opens the menu saying where it is worked: "Work it in an investigation" or "Change the investigation". */
export function whereButton(row: Locator): Locator {
  return workedPart(row).getByRole("button", { name: /^(Work it in an investigation|Change the investigation)$/ });
}

/** An item of that menu, whose name the group's heading starts: "Worked in: #1 Beacon". */
export function placeItem(page: Page, name: string | RegExp): Locator {
  return page.locator(".menu").getByRole("button", { name });
}

/** The name of a board's item in the menu's group "Worked in". */
export function atBoard(board: Pick<Board, "number">): RegExp {
  return new RegExp(`^Worked in: #${board.number} `);
}

/** Open the menu of a row and choose `name` in it, by the mouse. */
export async function chooseWhere(page: Page, row: Locator, name: string | RegExp): Promise<void> {
  await whereButton(row).click();
  await placeItem(page, name).click();
}

/** The question that asks before a technical question leaves the board its results cite cards on. */
export function leavingDialog(page: Page, board: Pick<Board, "number">): Locator {
  return page.getByRole("dialog", { name: `Take this technical question out of #${board.number}?` });
}

/** The dialog that chooses the cards a result cites. */
export function citeDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Cite cards" });
}

/** A card in the dialog's list, by what it says. */
export function cardItem(dialog: Locator, words: string | RegExp): Locator {
  return dialog.getByRole("checkbox", { name: words });
}

/** Its Save. */
export function saveCited(dialog: Locator): Locator {
  return dialog.getByRole("button", { name: "Save", exact: true });
}

/** The result's button that opens the dialog: "Cite cards" while it cites none, "Change the cited cards" after. */
export function citeButton(row: Locator): Locator {
  return row.getByRole("button", { name: /^(Cite cards|Change the cited cards)$/ });
}

/** The link "N cards on #N" that a result shows. */
export function citedLink(row: Locator, board?: Pick<Board, "number">): Locator {
  return row.getByRole("link", {
    name: board ? new RegExp(`^\\d+ cards? on #${board.number}$`) : /^\d+ cards? on #\d+$/,
  });
}

/** The line of one query in a row. */
export function stepOf(row: Locator, what: string): Locator {
  return row.locator("li.plan-tech-step").filter({ hasText: what });
}

/** Take the menu's item by keyboard: Enter on its button opens it, Tab walks it, Enter picks. The button is scrolled into
 * view first, as a key on a button off the screen scrolls the page. */
export async function chooseWhereByKeyboard(page: Page, row: Locator, name: string | RegExp): Promise<void> {
  const opener = whereButton(row);
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  await page.keyboard.press("Enter");
  const wanted = placeItem(page, name);
  await expect(wanted).toBeVisible();
  const FEW = 20;
  for (let i = 0; i < FEW; i++) {
    await page.keyboard.press("Tab");
    if (await wanted.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(wanted).toBeFocused();
  await page.keyboard.press("Enter");
}

// ---- a save held back ----

/** A request or a response that is being held back until `release()`: it has arrived when `arrived` is settled. */
export interface Held {
  arrived: Promise<void>;
  release: () => void;
}

/** Hold back the first `method` request to a URL that `url` matches, until released: with `answer` the server has handled
 * it and only its answer is held (the page is waiting for the save, which is done); without, the request itself is held, so
 * that somebody else can change what it is about first. The ones after it go through. */
export async function holdBack(
  page: Page,
  method: "PUT" | "PATCH" | "POST",
  url: RegExp,
  { answer }: { answer: boolean },
): Promise<Held> {
  let arrive!: () => void;
  let release!: () => void;
  const arrived = new Promise<void>((done) => (arrive = done));
  const freed = new Promise<void>((done) => (release = done));
  let first = true;
  await page.route(url, async (route) => {
    if (!first || route.request().method() !== method) return route.fallback();
    first = false;
    if (answer) {
      const response = await route.fetch();
      arrive();
      await freed;
      return route.fulfill({ response });
    }
    arrive();
    await freed;
    return route.continue();
  });
  return { arrived, release };
}

// ---- a board's Summary ----

/** The technical questions an investigation works under one question, in its Summary: the list "Technical question worked
 * here:" ("Technical questions worked here:" for several). */
export function workedHere(page: Page): Locator {
  return page.locator("#board-plan").getByRole("list", { name: /^Technical questions? worked here:$/ });
}
