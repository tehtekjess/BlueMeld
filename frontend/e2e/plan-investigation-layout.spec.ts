// A question's investigation plan as only a browser with the real stylesheets shows it (SPEC 2.21): typical and with the
// most the server takes (50 technical questions; one with 20 sources of 20 queries; a query of 4,000 characters on many
// lines; one unbroken word of 80 characters in every field), reading and editing, at the five widths the app supports;
// Save in view however far a long technical question is scrolled; and those states under axe, in both themes. The
// journeys are in plan-investigation.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
/// <reference lib="dom" />
import type { Browser, Locator, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, allow } from "./fixtures";
import { as, asMember, closeOpened, newTeam, onScreen, type Person, type RunTeam } from "./plan-kit";
import {
  aQuestion,
  addRow,
  editor,
  entryBox,
  gridProblems,
  headStaysInView,
  HUNTER_AT,
  MANAGEMENT_AT,
  onScreenWhileScrolling,
  openQuestionAt,
  pencil,
  primary,
  techRowById,
  type Asked,
  type RowIn,
  type SourceIn,
  type StepIn,
} from "./plan-tech-kit";
import { atEveryWidth, layoutProblems, withinWidth } from "./widths";

test.afterEach(closeOpened);

/** One unbroken string of 80 characters, and a sentence of the scale of a real question. */
const UNBROKEN = "a1b2c3d4".repeat(10);
const LONG =
  "Which of the finance share's folders did the actor read before the archive was built, and did any of them hold card or payroll data that the regulator must be told about within the 72 hours?";
/** A query of nearly 4,000 characters on 50 lines. */
const BIG_QUERY = Array.from({ length: 50 }, (_, i) => `${String(i).padStart(2, "0")} ${"x".repeat(75)}`).join("\n");
const MOST_ROWS = 50;
const MOST_SOURCES = 20;
const MOST_STEPS = 20;
const TTPS = ["T1059", "T1059.001", "T1074", "T1074.002", "T1560", "T1560.001", "T1041", "T1567", "T1048", "T1021"];
const OUTCOMES = ["todo", "running", "done", "found", "nothing", "cant"] as const;

// ---- what to put on the page ----

/** A technical question of a day's work: two sources with two queries each, some of them run. */
function typical(n: number): RowIn {
  const step = (what: string, i: number): StepIn => ({
    what,
    looking_for: `What the ${what.split(" ")[0]} shows about host ${i}`,
    outcome: OUTCOMES[(n + i) % OUTCOMES.length]!,
    note: (n + i) % 3 === 0 ? "Nothing beyond the usual backup traffic." : "",
  });
  return {
    text: `Technical question ${n}: which hosts uploaded to an unknown address?`,
    why: n % 2 === 0 ? "The archive was built on FS-01 and has to have left some way." : "",
    ttps: n % 2 === 0 ? ["T1041", "T1567.002"] : [],
    sources: [
      {
        name: "Proxy logs",
        gap: n % 3 === 0 ? "Kept for 7 days only" : "",
        steps: [step("index=proxy bytes_out>1e9", 1), step("index=proxy dest_port=22", 2)],
      },
      { name: "EDR", steps: [step("FileCreate where name=*.7z", 3), step("NetConnect where pid=4", 4)] },
    ],
  };
}

/** The most one technical question takes of every field, with one unbroken word in each. */
function unbrokenEverywhere(): RowIn {
  const step = (i: number): StepIn => ({
    what: i === 0 ? BIG_QUERY : `${UNBROKEN} ${UNBROKEN}`,
    looking_for: `${LONG} ${UNBROKEN}`,
    outcome: OUTCOMES[i % OUTCOMES.length]!,
    note: `${UNBROKEN} ${LONG}`,
  });
  return {
    text: `${UNBROKEN} ${LONG} ${UNBROKEN}`.slice(0, 600),
    why: `${LONG} ${UNBROKEN} `.repeat(8).slice(0, 1500),
    ttps: TTPS,
    sources: Array.from({ length: 3 }, (_, s): SourceIn => ({
      name: `${UNBROKEN}-source-${s}`,
      gap: `${UNBROKEN} ${LONG}`,
      steps: Array.from({ length: 3 }, (_, i) => step(i)),
    })),
  };
}

/** The most the server takes of one: 20 sources of 20 queries. */
function widest(): RowIn {
  return {
    text: "Everything that the finance share held and who touched it",
    sources: Array.from({ length: MOST_SOURCES }, (_, s) => ({
      name: `Source ${s + 1}`,
      gap: s % 4 === 0 ? "No sensor on these hosts" : "",
      steps: Array.from({ length: MOST_STEPS }, (_, i) => ({
        what: `source${s + 1} query ${i + 1} | where host == "FS-01"`,
        looking_for: `what query ${i + 1} looks for`,
        outcome: OUTCOMES[(s + i) % OUTCOMES.length]!,
        note: i % 5 === 0 ? "Seen on two hosts" : "",
      })),
    })),
  };
}

interface Dressed {
  team: RunTeam;
  asked: Asked;
  mara: Person;
  pat: Person;
  rows: string[];
}

/** A team, its question and Pat. `heaviest`: the question with unbroken words, 50 technical questions, the widest and the
 * most unbroken among them, and answers on some. Otherwise four ordinary ones, one answered. */
async function dress(browser: Browser, heaviest: boolean): Promise<Dressed> {
  const team = await newTeam(browser, heaviest ? "Heaviest team" : "Typical team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team, heaviest ? `${LONG} ${UNBROKEN}` : "Which finance folders were read");
  const pat = await asMember(browser, team, "pat");
  const rows: string[] = [];
  const made = async (row: RowIn): Promise<string> => {
    const id = (await addRow(pat, team, asked.id, row)).id;
    rows.push(id);
    return id;
  };
  if (!heaviest) {
    for (let n = 1; n <= 4; n++) await made(typical(n));
    await pat.send("PUT", `/workspaces/${team.id}/plan/rows/${rows[1]}/answer`, {
      text: "Three hosts, all of them in the finance group.",
    });
    return { team, asked, mara, pat, rows };
  }
  await made(widest());
  await made(unbrokenEverywhere());
  for (let n = 3; n <= MOST_ROWS; n++) await made(typical(n));
  const answer = `${UNBROKEN} ${LONG} `.repeat(6).trim();
  await pat.send("PUT", `/workspaces/${team.id}/plan/rows/${rows[1]}/answer`, { text: answer });
  await pat.send("PUT", `/workspaces/${team.id}/plan/rows/${rows[2]}/answer`, { text: UNBROKEN });
  return { team, asked, mara, pat, rows };
}

/** The page's frames scrolled to their tops, for what is judged from the top. */
async function toTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const e of Array.from(document.querySelectorAll<HTMLElement>(".ws-outlet, main, body, html"))) e.scrollTop = 0;
  });
}

/** Reading: the grid holds, the main action is in view from the top, and the names of the columns stay at the top of
 * the window while a row far down passes under them. */
async function readingProblems(page: Page, action: Locator | null, name: string, far: Locator): Promise<string[]> {
  await toTop(page);
  const found = [...(await gridProblems(page)), ...(action ? await onScreen(action, name) : [])];
  found.push(...(await headStaysInView(page, far)));
  await toTop(page);
  return found;
}

// ---- reading ----

test("a question's investigation plan holds at every width as an ordinary day's work has it, for a hunter and for Management, reading and editing, with a result and an answer open", async ({
  browser,
}) => {
  allow(420_000);
  const { team, asked, mara, pat, rows } = await dress(browser, false);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const found: string[] = [];
  const add = (where: string, problems: string[]) => found.push(...problems.map((p) => `${where}: ${p}`));
  const last = techRowById(page, rows[3]!);

  add(
    "reading",
    await atEveryWidth(page, () => readingProblems(page, primary(page), "Add a technical question", last)),
  );

  // its editor: one open for editing, at each width, with its foot in view
  await pencil(techRowById(page, rows[0]!)).click();
  const open = editor(page);
  await expect(open).toBeVisible();
  add(
    "editing",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await onScreenWhileScrolling(open, open.getByRole("button", { name: "Save", exact: true }), "Save")),
      ...(await onScreenWhileScrolling(open, open.getByRole("button", { name: "Cancel" }), "Cancel")),
    ]),
  );
  await open.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toHaveCount(0);

  // a result and an answer written in their cells
  const cell = techRowById(page, rows[0]!).locator(".plan-tech-step").first();
  await cell.getByRole("button", { name: "Record the result" }).click();
  await expect(cell.getByRole("combobox", { name: "Result" })).toBeVisible();
  add(
    "a result",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await formProblems(cell.locator(".plan-tech-form"))),
    ]),
  );
  await cell.getByRole("button", { name: "Cancel" }).click();
  const second = techRowById(page, rows[2]!);
  await second.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(second.getByRole("textbox", { name: "Answer" })).toBeVisible();
  add(
    "an answer",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await formProblems(second.locator(".plan-tech-form"))),
    ]),
  );
  await second.getByRole("button", { name: "Cancel" }).click();

  // Management reads the same, with nothing to write with
  await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
  add(
    "Management",
    await atEveryWidth(mara.page, () =>
      readingProblems(
        mara.page,
        mara.page.getByRole("button", { name: "Write the answer" }),
        "Write the answer",
        techRowById(mara.page, rows[3]!),
      ),
    ),
  );
  expect(found).toEqual([]);
  for (const who of [pat, mara]) who.watcher.expectNone();
});

/** A form open in a cell: inside the window's width, with its two buttons inside it. */
async function formProblems(form: Locator): Promise<string[]> {
  const found: string[] = [];
  if (!(await withinWidth(form))) found.push("the form is wider than the window");
  for (const name of ["Save", "Cancel"]) {
    const button = form.getByRole("button", { name, exact: true });
    if (!(await withinWidth(button))) found.push(`${name} is outside the window's width`);
  }
  return found;
}

test("the most a question can hold holds at every width: 50 technical questions, one with 400 queries, a query of 4,000 characters, and unbroken words in every field", async ({
  browser,
}) => {
  allow(600_000);
  const { team, asked, mara, pat, rows } = await dress(browser, true);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const found: string[] = [];
  const add = (where: string, problems: string[]) => found.push(...problems.map((p) => `${where}: ${p}`));
  await expect(techRowById(page, rows[0]!).getByText("Show all 400 queries and actions")).toBeVisible();
  await expect(techRowById(page, rows[MOST_ROWS - 1]!)).toBeAttached();
  add(
    "the hunter",
    await atEveryWidth(page, () =>
      readingProblems(page, primary(page), "Add a technical question", techRowById(page, rows[MOST_ROWS - 1]!)),
    ),
  );

  // everything of the widest shown
  await techRowById(page, rows[0]!).getByRole("button", { name: "Show all 400 queries and actions" }).click();
  add("all shown", await atEveryWidth(page, () => gridProblems(page)));
  await techRowById(page, rows[0]!).getByRole("button", { name: "Show fewer" }).click();

  // Management reads the same
  await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
  add(
    "Management",
    await atEveryWidth(mara.page, () =>
      readingProblems(
        mara.page,
        mara.page.getByRole("button", { name: "Write the answer" }),
        "Write the answer",
        techRowById(mara.page, rows[MOST_ROWS - 1]!),
      ),
    ),
  );
  expect(found).toEqual([]);
  for (const who of [pat, mara]) who.watcher.expectNone();
});

// ---- editing the most ----

test("editing the most holds at every width, and Save stays in view however far the technical question is scrolled: the widest, and the one with a query of 4,000 characters and unbroken words", async ({
  browser,
}) => {
  allow(900_000);
  const { team, asked, pat, rows } = await dress(browser, true);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const found: string[] = [];
  const add = (where: string, problems: string[]) => found.push(...problems.map((p) => `${where}: ${p}`));
  const saveOf = (open: Locator) => open.getByRole("button", { name: "Save", exact: true });

  // the one with unbroken words in every field, and a query of 4,000 characters on 50 lines
  await pencil(techRowById(page, rows[1]!)).click();
  let open = editor(page);
  await expect(open).toBeVisible();
  await expect(open.getByRole("textbox", { name: /^Query or action 1 on / }).first()).toHaveValue(BIG_QUERY);
  add(
    "unbroken words",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await onScreenWhileScrolling(open, saveOf(open), "Save")),
      ...(await editorProblems(open)),
    ]),
  );
  await open.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toHaveCount(0);

  // the widest: all of its 20 sources open, 400 queries
  await pencil(techRowById(page, rows[0]!)).click();
  open = editor(page);
  await expect(open.getByRole("button", { name: "20 queries and actions" })).toHaveCount(MOST_SOURCES);
  add(
    "the widest, put away",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await onScreenWhileScrolling(open, saveOf(open), "Save")),
    ]),
  );
  for (let i = 0; i < MOST_SOURCES; i++)
    await open.getByRole("button", { name: "20 queries and actions" }).first().click();
  await expect(open.locator(".plan-ed-step")).toHaveCount(MOST_SOURCES * MOST_STEPS);
  add(
    "the widest, open",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await onScreenWhileScrolling(open, saveOf(open), "Save")),
      ...(await editorProblems(open)),
    ]),
  );

  // what Save does with so much in view: it is enabled once something differs, and the discard question holds
  const words = open.getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially("!");
  await expect(saveOf(open)).toBeEnabled();
  await open.getByRole("button", { name: "Cancel" }).click();
  const ask = page.getByRole("dialog", { name: "Discard what you typed?" });
  await expect(ask).toBeVisible();
  add(
    "the question",
    await atEveryWidth(page, async () => [
      ...(await layoutProblems(page)),
      ...(await onScreen(ask.getByRole("button", { name: "Discard" }), "Discard")),
      ...(await onScreen(ask.getByRole("button", { name: "Keep editing" }), "Keep editing")),
    ]),
  );
  await ask.getByRole("button", { name: "Discard" }).click();
  await expect(editor(page)).toHaveCount(0);

  // the line at the foot with the longest words in every box: Tab across is still a line of boxes inside the window
  await entryBox(page, "Technical question").fill(`${UNBROKEN} ${LONG}`);
  await entryBox(page, "Source").fill(UNBROKEN);
  await entryBox(page, "Query or action").fill(BIG_QUERY);
  await entryBox(page, "Looking for").fill(UNBROKEN);
  await entryBox(page, "TTP").fill(TTPS.join(", "));
  add(
    "the line at the foot",
    await atEveryWidth(page, async () => {
      const line = page.getByRole("group", { name: "Add a technical question" });
      await line.scrollIntoViewIfNeeded();
      return [
        ...(await layoutProblems(page)),
        ...(await onScreen(line.getByRole("textbox").first(), "the line at the foot")),
      ];
    }),
  );
  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

/** Nothing of an editor runs out of its own box: its fields, the buttons beside them and its foot. */
async function editorProblems(open: Locator): Promise<string[]> {
  return open.evaluate((box) => {
    const edge = box.getBoundingClientRect().right + 1;
    const out = Array.from(box.querySelectorAll<HTMLElement>("input, textarea, select, button")).filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.right > edge;
    });
    return out
      .slice(0, 5)
      .map((e) => `${e.tagName.toLowerCase()} ${e.getAttribute("aria-label") ?? e.className} runs out of the editor`);
  });
}

// ---- accessibility ----

/** Who looks at the page, and what to scan it as. */
async function scanner(
  browser: Browser,
  browserName: string,
  who: "pat" | "mara",
  { team, asked }: { team: RunTeam; asked: Asked },
) {
  const person = who === "pat" ? await asMember(browser, team, "pat") : await as(browser, "mara");
  await openQuestionAt(person, who === "pat" ? HUNTER_AT(team, asked.id) : MANAGEMENT_AT(team, asked.id));
  const known = loadKnown();
  const found: A11yViolation[] = [];
  const scan = async (): Promise<void> =>
    void found.push(...(await scanThemes(person.page, { user: who, browser: browserName }, known)));
  return { person, found, scan };
}

test("the investigation plan, its editor, a result being written and the discard question pass axe in both themes, for a hunter", async ({
  browser,
  browserName,
}, info) => {
  allow(420_000);
  const { team, asked, rows } = await dress(browser, false);
  const { person, found, scan } = await scanner(browser, browserName, "pat", { team, asked });
  const page = person.page;
  await scan(); // reading, with results, an answer and the line at the foot
  await pencil(techRowById(page, rows[0]!)).click();
  await expect(editor(page)).toBeVisible();
  await scan(); // a technical question open for editing
  const words = editor(page).getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially("!");
  await page.getByRole("link", { name: /^Plan · / }).click();
  const ask = page.getByRole("dialog", { name: "Discard what you typed?" });
  await expect(ask).toBeVisible();
  await scan(); // the discard question
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await editor(page).getByRole("button", { name: "Cancel" }).click();
  await ask.getByRole("button", { name: "Discard" }).click();
  const cell = techRowById(page, rows[0]!).locator(".plan-tech-step").first();
  await cell.getByRole("button", { name: "Record the result" }).click();
  await expect(cell.getByRole("combobox", { name: "Result" })).toBeVisible();
  await scan(); // a result being written
  await cell.getByRole("button", { name: "Cancel" }).click();
  const unanswered = techRowById(page, rows[0]!);
  await unanswered.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(unanswered.getByRole("textbox", { name: "Answer" })).toBeVisible();
  await scan(); // an answer being written
  save(info, "plan-investigation-hunter", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  person.watcher.expectNone();
});

test("the investigation plan passes axe in both themes with nothing in it and with the most in it, for a hunter and for Management", async ({
  browser,
  browserName,
}, info) => {
  allow(600_000);
  const empty = await newTeam(browser, "Empty team");
  const boss = await as(browser, "mara");
  const none = await aQuestion(boss, empty);
  const first = await scanner(browser, browserName, "mara", { team: empty, asked: none });
  await first.scan(); // Management, with nothing written
  const { team, asked } = await dress(browser, true);
  const heavy = await scanner(browser, browserName, "mara", { team, asked });
  await heavy.scan(); // Management's view of the most
  const hunter = await scanner(browser, browserName, "pat", { team, asked });
  await hunter.scan(); // and a hunter's
  save(info, "plan-investigation-management", [...first.found, ...heavy.found, ...hunter.found]);
  const all = [...first.found, ...heavy.found, ...hunter.found];
  expect(blocking(all), summarize(blocking(all))).toEqual([]);
  for (const who of [first.person, heavy.person, hunter.person]) who.watcher.expectNone();
});
