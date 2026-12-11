// Leaving a question's investigation plan with something typed (SPEC Part 7, "Leaving with something typed"): a link, the
// browser's Back and Forward (which a component test can't try: the history is the point), putting what is open away with
// Cancel and Escape, opening another part, and reloading or closing the tab, which has the browser ask. And that nothing
// asks when nothing is typed, or once it is saved. The journeys are in plan-investigation.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
/// <reference lib="dom" />
import type { Locator, Page } from "@playwright/test";
import { test, expect, allow } from "./fixtures";
import { as, asMember, closeOpened, list, newTeam, openAt, question, type Person, type RunTeam } from "./plan-kit";
import {
  aQuestion,
  addRow,
  discard,
  editor,
  entryBox,
  HUNTER_AT,
  openQuestionAt,
  PLAN_AT,
  pencil,
  pressAndSave,
  rowNow,
  small,
  techRowById,
  type Asked,
} from "./plan-tech-kit";

test.afterEach(closeOpened);

const HALF = "Half of a technical question";
const EDIT = " edited";

/** The back link to the plan, over the question. */
function toPlan(page: Page): Locator {
  return page.getByRole("link", { name: /^Plan · / });
}

/** Put the cursor in the line at the foot with a mouse click, and type there: a person typing, for the browser's sake. */
async function typeInLine(page: Page, words = HALF): Promise<void> {
  await entryBox(page, "Technical question").click();
  await page.keyboard.type(words);
  await expect(entryBox(page, "Technical question")).toHaveValue(words);
}

/** Whether the page would have the browser ask before it is left: it answers a `beforeunload` by preventing its default. */
async function wouldAsk(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
}

/** The path the page is at now. */
function pathNow(page: Page): string {
  return new URL(page.url()).pathname;
}

/** A team with a question and two technical questions on it, Pat at the plan's page. */
async function setUp(browser: Parameters<typeof newTeam>[0]): Promise<{
  team: RunTeam;
  asked: Asked;
  pat: Person;
  rows: [string, string];
}> {
  const team = await newTeam(browser, "Leaving team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const one = await addRow(pat, team, asked.id, small("First technical question"));
  const two = await addRow(pat, team, asked.id, small("Second technical question", "EDR", "FileCreate *.7z"));
  return { team, asked, pat, rows: [one.id, two.id] };
}

// ---- a link, Back and Forward ----

test("a link, Back and Forward ask before what is typed is lost: the page stays with its address and words, Keep editing and Escape stay, Discard goes, and the history goes on working", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat } = await setUp(browser);
  const page = pat.page;
  const here = HUNTER_AT(team, asked.id);

  // the plan, then the question's page: Pat types in the line at the foot
  await openAt(pat, PLAN_AT(team));
  await question(page, asked.words).getByRole("link", { name: asked.words }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await typeInLine(page);

  // a link asks, and the question has the words, Keep editing stays, Escape does too
  await toPlan(page).click();
  await expect(discard(page)).toBeVisible();
  await expect(discard(page).getByText("It isn't saved.")).toBeVisible();
  expect(pathNow(page)).toBe(here);
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(discard(page)).toHaveCount(0);
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);
  await toPlan(page).click();
  await expect(discard(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(discard(page)).toHaveCount(0);
  expect(pathNow(page)).toBe(here);
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);

  // Back asks without leaving the page: its address, its words and what was typed all stay
  await page.goBack();
  await expect(discard(page)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  expect(pathNow(page)).toBe(here);
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(discard(page)).toHaveCount(0);
  expect(pathNow(page)).toBe(here);
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);

  // Back again, and Discard: the page before is shown, and Forward comes back to the question, with nothing typed
  await page.goBack();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(list(page)).toBeVisible();
  expect(pathNow(page)).toBe(PLAN_AT(team));
  await expect(discard(page)).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  expect(pathNow(page)).toBe(here);
  await expect(entryBox(page, "Technical question")).toHaveValue("");
  await expect(discard(page)).toHaveCount(0);

  // Forward asks too: the link back to the plan adds a place after the question, Back returns, and Forward is a move away
  await toPlan(page).click();
  await expect(list(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await typeInLine(page);
  await page.goForward();
  await expect(discard(page)).toBeVisible();
  expect(pathNow(page)).toBe(here);
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await page.goForward();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(list(page)).toBeVisible();
  expect(pathNow(page)).toBe(PLAN_AT(team));

  // a link, once Discard is chosen, goes where it was going
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await typeInLine(page);
  await toPlan(page).click();
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(list(page)).toBeVisible();
  expect(pathNow(page)).toBe(PLAN_AT(team));
  pat.watcher.expectNone();
});

// ---- Cancel, Escape and opening another part ----

test("Cancel, Escape and opening another technical question, result or answer ask before what was changed is lost, and Discard puts it away", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, rows } = await setUp(browser);
  const page = pat.page;
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const [first, second] = [techRowById(page, rows[0]), techRowById(page, rows[1])];
  const words = editor(page).getByRole("textbox", { name: "Technical question 1" });

  // the editor: Cancel asks, Keep editing keeps it as it was typed, Escape asks, Discard puts it away
  await pencil(first).click();
  await words.press("End");
  await words.pressSequentially(" edited");
  await editor(page).getByRole("button", { name: "Cancel" }).click();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(discard(page)).toHaveCount(0);
  await expect(words).toHaveValue("First technical question edited");
  await words.focus();
  await page.keyboard.press("Escape");
  await expect(discard(page)).toBeVisible();
  await page.keyboard.press("Escape"); // in the question, Escape is Keep editing
  await expect(discard(page)).toHaveCount(0);
  await expect(words).toHaveValue("First technical question edited");
  await words.focus();
  await page.keyboard.press("Escape");
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(first.getByText("First technical question", { exact: true })).toBeVisible();
  expect((await rowNow(pat, team, asked.id, rows[0])).text).toBe("First technical question"); // nothing was saved

  // opening another technical question asks; Discard opens it, and the first is as it was stored
  await pencil(first).click();
  await words.press("End");
  await words.pressSequentially(" edited again");
  await pencil(second).click();
  await expect(discard(page)).toBeVisible();
  await expect(words).toHaveValue("First technical question edited again"); // still open until it is said
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(editor(page)).toHaveCount(1);
  await expect(editor(page).getByRole("textbox", { name: "Technical question 2" })).toHaveValue(
    "Second technical question",
  );
  await expect(first.getByText("First technical question", { exact: true })).toBeVisible();

  // nothing changed, nothing asked: another one opens at once, and Cancel puts one away; so does a change put back
  await pencil(first).click();
  await expect(editor(page).getByRole("textbox", { name: "Technical question 1" })).toHaveValue(
    "First technical question",
  );
  await words.press("End");
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace"); // typed and taken back: nothing differs
  await editor(page).getByRole("button", { name: "Cancel" }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(discard(page)).toHaveCount(0);

  // a result: Cancel and Escape ask once something differs; another cell asks too
  const cell = first.locator(".plan-tech-step").first();
  await cell.getByRole("button", { name: "Record the result" }).click();
  await cell.getByRole("button", { name: "Cancel" }).click();
  await expect(cell.getByRole("combobox", { name: "Result" })).toHaveCount(0); // nothing differed: no question
  await expect(discard(page)).toHaveCount(0);
  await cell.getByRole("button", { name: "Record the result" }).click();
  await cell.getByRole("combobox", { name: "Result" }).selectOption({ label: "Running" });
  await cell.getByRole("button", { name: "Cancel" }).click();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(cell.getByRole("combobox", { name: "Result" })).toHaveValue("running");
  await cell.getByRole("combobox", { name: "Result" }).focus();
  await page.keyboard.press("Escape");
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await second.locator(".plan-tech-step").first().getByRole("button", { name: "Record the result" }).click();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(cell.getByRole("combobox", { name: "Result" })).toHaveCount(0);
  await expect(second.getByRole("combobox", { name: "Result" })).toBeVisible();
  await page.keyboard.press("Escape"); // nothing differs in the second: it goes without asking
  await expect(second.getByRole("combobox", { name: "Result" })).toHaveCount(0);
  await expect(discard(page)).toHaveCount(0);

  // an answer, the same
  await first.getByRole("button", { name: "Answer", exact: true }).click();
  await first.getByRole("textbox", { name: "Answer" }).fill("Typed, not saved");
  await first.getByRole("button", { name: "Cancel" }).click();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(first.getByRole("textbox", { name: "Answer" })).toHaveCount(0);
  expect((await rowNow(pat, team, asked.id, rows[0])).answer).toBeNull();
  pat.watcher.expectNone();
});

// ---- nothing typed, and saved ----

test("nothing asks when nothing is typed, or once what was typed is saved", async ({ browser }) => {
  allow(240_000);
  const { team, asked, pat, rows } = await setUp(browser);
  const page = pat.page;

  // nothing typed: a link, Back and Forward leave at once
  await openAt(pat, PLAN_AT(team));
  await question(page, asked.words).getByRole("link", { name: asked.words }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await page.goBack();
  await expect(list(page)).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await expect(discard(page)).toHaveCount(0);
  await toPlan(page).click();
  await expect(list(page)).toBeVisible();
  await expect(discard(page)).toHaveCount(0);

  // an editor opened and left alone is nothing typed, as is a line with only spaces in it
  await page.goBack();
  await pencil(techRowById(page, rows[0])).click();
  await entryBox(page, "Technical question").click();
  await page.keyboard.type("   ");
  await toPlan(page).click();
  await expect(list(page)).toBeVisible();
  await expect(discard(page)).toHaveCount(0);

  // saved: the editor, a result and an answer, each with Ctrl+Enter, then the link goes at once
  await page.goBack();
  const first = techRowById(page, rows[0]);
  await pencil(first).click();
  const words = editor(page).getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially(" — saved");
  await pressAndSave(page, "Control+Enter", "PUT", `/plan/rows/${rows[0]}`);
  const cell = first.locator(".plan-tech-step").first();
  await cell.getByRole("button", { name: "Record the result" }).click();
  await cell.getByRole("combobox", { name: "Result" }).selectOption({ label: "Done" });
  await pressAndSave(page, "Control+Enter", "PATCH", "/plan/steps/");
  await first.getByRole("button", { name: "Answer", exact: true }).click();
  await first.getByRole("textbox", { name: "Answer" }).fill("Saved answer");
  await pressAndSave(page, "Control+Enter", "PUT", "/answer");
  await expect(first.getByText("Saved answer")).toBeVisible();
  // and a line whose technical question was added: emptied by the add, so nothing is left to lose
  await entryBox(page, "Technical question").click();
  await page.keyboard.type("Third technical question");
  await pressAndSave(page, "Enter", "POST", `/questions/${asked.id}/rows`);
  await expect(entryBox(page, "Technical question")).toHaveValue("");
  await toPlan(page).click();
  await expect(list(page)).toBeVisible();
  await expect(discard(page)).toHaveCount(0);
  pat.watcher.expectNone();
});

// ---- closing, reloading, and another area: the browser asks ----

test("reloading, closing the tab and going to another area have the browser ask when something is typed, and not when nothing is", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked: question_, pat, rows } = await setUp(browser);
  const page = pat.page;
  const seen: string[] = [];
  page.on("dialog", (d) => {
    seen.push(d.type());
    void d.dismiss(); // Stay
  });
  /** What the browser asked since the last call: the engines differ in how often, never in whether. */
  const asked = (): string[] => seen.splice(0);
  /** A move that the browser's question stops never finishes: start it, and look at what it asked. */
  const tryLeaving = async (leave: () => Promise<unknown>): Promise<void> => {
    void leave().catch(() => undefined);
    await expect.poll(() => seen.length).toBeGreaterThan(0);
  };

  // nothing typed: a reload goes through, and no dialog opens
  await openQuestionAt(pat, HUNTER_AT(team, question_.id));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Technical questions", level: 2 })).toBeVisible();
  expect(asked()).toEqual([]);

  // something typed in the line: a reload asks, and Stay keeps the page and what was typed
  await typeInLine(page);
  await tryLeaving(() => page.reload());
  expect(new Set(asked())).toEqual(new Set(["beforeunload"]));
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);

  // closing the tab asks too, and the tab stays while the dialog is dismissed
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  expect(new Set(asked())).toEqual(new Set(["beforeunload"]));
  expect(page.isClosed()).toBe(false);
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);

  // another area is another page: the browser asks, and the page stays
  await tryLeaving(() => page.goto("/management/"));
  expect(new Set(asked())).toEqual(new Set(["beforeunload"]));
  expect(pathNow(page)).toBe(HUNTER_AT(team, question_.id));
  await expect(entryBox(page, "Technical question")).toHaveValue(HALF);

  // an editor with a change in it asks as the line does; one with nothing changed doesn't
  await entryBox(page, "Technical question").fill("");
  const reading = techRowById(page, rows[0]);
  await pencil(reading).click();
  const open = editor(page).getByRole("textbox", { name: "Technical question 1" });
  await open.click();
  await page.keyboard.press("End");
  await page.keyboard.type(EDIT);
  await tryLeaving(() => page.reload());
  expect(new Set(asked())).toEqual(new Set(["beforeunload"]));
  await expect(open).toHaveValue("First technical question edited");
  for (let left = EDIT.length; left > 0; left--) await page.keyboard.press("Backspace");
  await expect(open).toHaveValue("First technical question");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Technical questions", level: 2 })).toBeVisible();
  expect(asked()).toEqual([]); // nothing differed: no question

  // the page asks for nothing when it is left alone, and for something when it is typed in (WebKit's page.close never
  // closes a page that is asked to run its handlers, so the handler itself is asked here)
  expect(await wouldAsk(page)).toBe(false);
  await entryBox(page, "Technical question").click();
  await page.keyboard.type("!");
  await expect.poll(() => wouldAsk(page)).toBe(true); // once the page has drawn what was typed
  pat.watcher.expectNone();
});
