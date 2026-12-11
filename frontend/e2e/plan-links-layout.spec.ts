// A team's plan with its investigations, as only a browser with the real stylesheets shows it (SPEC 2.21), at the five
// widths the app supports: questions worked by one, three and ten boards, the list of boards that serve no question with
// twenty, a board that serves one question and one that serves six, and each dialog that links with a long list and long
// words; and those pages and dialogs under axe, in both themes. The journeys are in plan-links.spec.ts.
/// <reference lib="dom" />
import type { Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, allow } from "./fixtures";
import {
  addHypothesis,
  addMenu,
  addQuestion,
  arrange,
  as,
  asMember,
  newTeam,
  openAt,
  pickFromMenu,
  planProblems,
  type Person,
  type RunTeam,
} from "./plan-kit";
import {
  HUNTER,
  INTEL_BOARD,
  LONG,
  TEAM_BOARD,
  UNBROKEN,
  boardsDialog,
  closeAll,
  closeDialog,
  dialogProblems,
  insideProblems,
  item,
  linkBoards,
  linkQuestions,
  lineProblems,
  longTitle,
  manyBoards,
  openBoard,
  planSection,
  questionsDialog,
  row,
  servedProblems,
  showSummary,
  unlinkedList,
  workedLine,
  words,
} from "./plan-links-kit";
import { atEveryWidth, layoutProblems, withinWidth } from "./widths";

test.afterEach(closeAll);

const HYPOTHESES = 2;

/** A question's words: now and then a long sentence, or an unbroken string. */
function say(i: number, team: RunTeam): string {
  if (i % 4 === 0) return `${LONG} (q${i}, ${team.name})`;
  if (i % 6 === 0) return `Beacon ${UNBROKEN} (q${i}, ${team.name})`;
  return words(i, team);
}

/** A plan with `count` questions under two hypotheses, one of them with long words; their ids. */
async function questions(mara: Person, team: RunTeam, count: number): Promise<string[]> {
  const under = [] as string[];
  for (let h = 0; h < HYPOTHESES; h++)
    under.push(
      await addHypothesis(mara, team, {
        tactic: ["collection", "execution"][h]!,
        text: h === 0 ? `${LONG} (${team.name})` : `The actor ran a macro from Invoice_4471.docm (${team.name})`,
      }),
    );
  const ids = [] as string[];
  for (let i = 1; i <= count; i++)
    ids.push(
      await addQuestion(mara, team, {
        text: say(i, team),
        hypothesis_id: under[i % HYPOTHESES]!,
        level: (["high", "medium", "low"] as const)[i % 3]!,
      }),
    );
  return ids;
}

/** A board's "More" menu, and its item `name`. */
async function fromBoardMenu(page: Page, title: string, name: string): Promise<void> {
  const header = page.locator("header").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await header.getByRole("button", { name: "More", exact: true }).click();
  await page.locator(".menu").getByRole("button", { name }).click();
}

// ---- the plan, with its boards ----

test("the plan holds at every width with questions worked by one, three and ten boards, folded and unfolded, by tactic and by priority", async ({
  browser,
}) => {
  allow(420_000);
  const team = await newTeam(browser, "Worked team");
  const mara = await as(browser, "mara");
  const lena = await asMember(browser, team, "lena");
  const [one, three, ten] = (await questions(mara, team, 3)) as [string, string, string];
  const pat = await asMember(browser, team, "pat");
  const boards = await manyBoards(pat, team, 14, (i) => longTitle(i, team));
  await linkBoards(
    pat,
    team,
    one,
    boards.slice(0, 1).map((b) => b.id),
  );
  await linkBoards(
    pat,
    team,
    three,
    boards.slice(1, 4).map((b) => b.id),
  );
  await linkBoards(
    pat,
    team,
    ten,
    boards.slice(4).map((b) => b.id),
  );
  for (const b of [boards[2]!, boards[7]!]) await lena.send("POST", `/investigations/${b.id}/close`, { reason: "" });
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const action = addMenu(page, false);
  const problems = (): Promise<string[]> => planProblems(page, action, "Suggest for the plan");

  // the whole line of a long name is its tooltip
  const longest = boards[4]!; // the fifth board's title is a sentence
  await expect(workedLine(page, say(3, team)).getByRole("link", { name: longest.name })).toHaveAttribute(
    "title",
    longest.name,
  );

  const folded = await atEveryWidth(page, problems);
  await arrange(page, "By priority");
  const byPriority = await atEveryWidth(page, problems);
  await arrange(page, "By tactic");

  // unfolded: every board of the third question, and of the second
  for (const text of [say(2, team), say(3, team)]) {
    const more = row(page, text).getByRole("button", { name: /^and \d+ more$/ });
    if (await more.count()) await more.click();
  }
  await expect(workedLine(page, say(3, team)).getByRole("link")).toHaveCount(10);
  const unfolded = await atEveryWidth(page, problems);

  expect(folded).toEqual([]);
  expect(byPriority).toEqual([]);
  expect(unfolded).toEqual([]);
  pat.watcher.expectNone();
});

// ---- the boards no question has ----

/** The list of boards not linked to a question holds what is in it: nothing past its edge, each board's button beside its
 * name and inside the window. */
async function unlinkedProblems(page: Page): Promise<string[]> {
  const section = unlinkedList(page);
  const out = [...(await insideProblems(page, ".plan-unlinked")), ...(await layoutProblems(page))];
  for (const button of await section.getByRole("button", { name: "Link to a question" }).all())
    if (!(await withinWidth(button))) out.push("a button to link a board is outside the window");
  return out;
}

test("the list of boards that serve no question holds at every width with twenty, folded and unfolded, long names included", async ({
  browser,
}) => {
  allow(420_000);
  const team = await newTeam(browser, "Unlinked team");
  const mara = await as(browser, "mara");
  await questions(mara, team, 2);
  const pat = await asMember(browser, team, "pat");
  const boards = await manyBoards(pat, team, 20, (i) => longTitle(i, team));
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const section = unlinkedList(page);
  await expect(section.locator(".badge")).toHaveText("20");
  await expect(section.getByRole("listitem")).toHaveCount(5);

  const folded = await atEveryWidth(page, () => unlinkedProblems(page));
  await section.getByRole("button", { name: "Show all 20" }).click();
  await expect(section.getByRole("listitem")).toHaveCount(20);
  await expect(section.getByRole("link", { name: boards[19]!.name })).toBeVisible();
  const unfolded = await atEveryWidth(page, () => unlinkedProblems(page));

  expect(folded).toEqual([]);
  expect(unfolded).toEqual([]);
  pat.watcher.expectNone();
});

// ---- a board that serves questions ----

/** What a board with questions linked shows, at the width the page is now: the line under its header, and the Plan section. */
async function boardProblems(page: Page): Promise<string[]> {
  await page.evaluate(() => document.querySelectorAll("main, .ws-outlet").forEach((e) => (e.scrollTop = 0)));
  return [...(await layoutProblems(page)), ...(await lineProblems(page)), ...(await servedProblems(page))];
}

test("a board that serves one question and one that serves six hold at every width, long words included, in the team's page and the Intel cell's", async ({
  browser,
}) => {
  allow(420_000);
  const team = await newTeam(browser, "Serving team");
  const mara = await as(browser, "mara");
  const ids = await questions(mara, team, 6);
  const pat = await asMember(browser, team, "pat");
  const [small, big] = (await manyBoards(
    pat,
    team,
    2,
    (i) => `${i === 1 ? "Beacon from WKS-OPS-11" : LONG} (${team.name})`,
  )) as [{ id: string; title: string }, { id: string; title: string }];
  await linkQuestions(pat, small.id, [ids[0]!]);
  await linkQuestions(pat, big.id, ids);
  const found: string[] = [];

  await openBoard(pat, TEAM_BOARD(team, small.id), small.title);
  await expect(pat.page.locator(".plan-board-line").getByText("Plan question:")).toBeVisible();
  await showSummary(pat.page);
  await expect(planSection(pat.page).getByRole("listitem")).toHaveCount(1);
  found.push(...(await atEveryWidth(pat.page, () => boardProblems(pat.page))).map((p) => `one question: ${p}`));

  await openBoard(pat, TEAM_BOARD(team, big.id), big.title);
  await expect(pat.page.locator(".plan-board-line").getByText("Plan questions:")).toBeVisible();
  await showSummary(pat.page);
  const section = planSection(pat.page);
  await expect(section.getByRole("listitem")).toHaveCount(3);
  found.push(...(await atEveryWidth(pat.page, () => boardProblems(pat.page))).map((p) => `six, folded: ${p}`));
  await section.getByRole("button", { name: "Show all 6" }).click();
  await expect(section.getByRole("listitem")).toHaveCount(6);
  found.push(...(await atEveryWidth(pat.page, () => boardProblems(pat.page))).map((p) => `six: ${p}`));

  // the Intel cell reads it, with the same line and section
  const ian = await as(browser, "ian");
  await ian.page.goto(INTEL_BOARD(big.id));
  await expect(ian.page.locator(".plan-board-line").getByText("Plan questions:")).toBeVisible();
  await ian.page.getByRole("button", { name: "and 5 more" }).click();
  await expect(planSection(ian.page).getByRole("listitem")).toHaveCount(3);
  found.push(...(await atEveryWidth(ian.page, () => boardProblems(ian.page))).map((p) => `the Intel cell, six: ${p}`));

  expect(found).toEqual([]);
  for (const who of [pat, ian]) who.watcher.expectNone();
});

// ---- the dialogs ----

/** A plan with more than 40 questions opens folded, so one more is added after these. */
const MANY = 38;

test("each dialog that links holds at every width with many boards and many questions, long words included, its buttons in view", async ({
  browser,
}) => {
  allow(480_000);
  const team = await newTeam(browser, "Dialog team");
  const mara = await as(browser, "mara");
  const ids = await questions(mara, team, MANY);
  const pat = await asMember(browser, team, "pat");
  const lena = await asMember(browser, team, "lena");
  const boards = await manyBoards(pat, team, MANY, (i) => longTitle(i, team));
  await linkBoards(
    pat,
    team,
    ids[3]!,
    boards.slice(0, 6).map((b) => b.id),
  );
  await linkQuestions(pat, boards[0]!.id, ids.slice(0, 8));
  const found: string[] = [];

  // the question's dialog, with forty boards and six ticked
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  await pickFromMenu(row(page, say(4, team)), "Link an investigation");
  const boardsOf = boardsDialog(page);
  await expect(item(boardsOf, boards[0]!.name)).toBeChecked();
  found.push(
    ...(await atEveryWidth(page, () => dialogProblems(page, boardsOf))).map((p) => `boards of a question: ${p}`),
  );
  await page.keyboard.press("Escape");
  await expect(boardsOf).toBeHidden();

  // the board's dialog, from the list of boards without a question, with forty questions
  await openBoard(pat, TEAM_BOARD(team, boards[10]!.id), boards[10]!.title);
  await showSummary(page);
  await planSection(page).getByRole("button", { name: "Link a question" }).click();
  const questionsOf = questionsDialog(page);
  await expect(item(questionsOf, say(1, team))).not.toBeChecked();
  found.push(
    ...(await atEveryWidth(page, () => dialogProblems(page, questionsOf))).map((p) => `questions of a board: ${p}`),
  );
  await page.keyboard.press("Escape");

  // a board's close dialog, with its questions ticked at the top of forty
  await openBoard(lena, TEAM_BOARD(team, boards[0]!.id), boards[0]!.title);
  await fromBoardMenu(lena.page, boards[0]!.title, "Close");
  const closing = closeDialog(lena.page);
  await expect(item(closing, say(1, team))).toBeChecked();
  found.push(
    ...(await atEveryWidth(lena.page, () => dialogProblems(lena.page, closing, "Close"))).map((p) => `closing: ${p}`),
  );

  expect(found).toEqual([]);
  for (const who of [pat, lena]) who.watcher.expectNone();
});

test("the dialog that starts an investigation from a question holds at every width with the longest words a question has", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Starting team");
  const mara = await as(browser, "mara");
  const under = await addHypothesis(mara, team, {
    tactic: "discovery",
    text: `${LONG} ${UNBROKEN} (${team.name})`,
  });
  const mark = `(the longest, ${team.name})`;
  const long = `${UNBROKEN} ${LONG} ${LONG} ${LONG} ${LONG} ${LONG}`.slice(0, 1000 - mark.length - 1) + ` ${mark}`;
  await addQuestion(mara, team, { text: long, hypothesis_id: under, level: "high" });
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  await pickFromMenu(row(pat.page, mark), "Start an investigation");
  const create = pat.page.getByRole("dialog", { name: "New investigation" });
  await expect(create.getByRole("textbox", { name: "Title" })).not.toHaveValue("");
  await expect(create.getByRole("textbox", { name: "Hypothesis" })).toHaveValue(`${LONG} ${UNBROKEN} (${team.name})`);
  const found = await atEveryWidth(pat.page, () => dialogProblems(pat.page, create, /^Create( anyway)?$/));
  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

test("the dialog that starts an investigation holds at every width beside one it may repeat, whose title is one long word", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Repeating team");
  const mara = await as(browser, "mara");
  const under = await addHypothesis(mara, team, { tactic: "discovery", text: `Looking around (${team.name})` });
  const asked = `Beacon from WKS-OPS-11 to the finance share of ${team.name}`;
  await addQuestion(mara, team, { text: asked, hypothesis_id: under, level: "high" });
  const pat = await asMember(browser, team, "pat");
  await pat.send("POST", `/workspaces/${team.id}/investigations`, { title: `${asked} ${UNBROKEN}` });
  await openAt(pat, HUNTER(team));
  await pickFromMenu(row(pat.page, asked), "Start an investigation");
  const create = pat.page.getByRole("dialog", { name: "New investigation" });
  await expect(create.getByText("This looks like existing work")).toBeVisible();

  const found = await atEveryWidth(pat.page, async () => [
    ...(await dialogProblems(pat.page, create, /^Create( anyway)?$/)),
    ...(await insideProblems(pat.page, ".modal")),
  ]);

  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

// ---- accessibility ----

test("the plan with its boards, each dialog that links, and a board's Summary pass axe in both themes", async ({
  browser,
  browserName,
}, info) => {
  allow(480_000);
  const team = await newTeam(browser, "Axe team");
  const mara = await as(browser, "mara");
  const ids = await questions(mara, team, 12);
  const pat = await asMember(browser, team, "pat");
  const lena = await asMember(browser, team, "lena");
  const boards = await manyBoards(pat, team, 9, (i) => longTitle(i, team));
  await linkBoards(
    pat,
    team,
    ids[0]!,
    boards.slice(0, 4).map((b) => b.id),
  );
  await linkBoards(pat, team, ids[1]!, [boards[4]!.id]);
  await linkQuestions(pat, boards[0]!.id, ids.slice(0, 4));
  await lena.send("POST", `/investigations/${boards[4]!.id}/close`, { reason: "" });
  const known = loadKnown();
  const found: A11yViolation[] = [];
  const scan = async (who: Person, user: string): Promise<void> =>
    void found.push(...(await scanThemes(who.page, { user, browser: browserName }, known)));

  // the plan, with boards in progress, closed and not linked
  await openAt(pat, HUNTER(team));
  await expect(unlinkedList(pat.page)).toBeVisible();
  await expect(workedLine(pat.page, say(1, team)).getByRole("link")).toHaveCount(2);
  await scan(pat, "pat");
  await row(pat.page, say(1, team))
    .getByRole("button", { name: /^and \d+ more$/ })
    .click();
  await scan(pat, "pat"); // its boards unfolded

  // the dialog that starts one, filled in from a question
  await pickFromMenu(row(pat.page, say(2, team)), "Start an investigation");
  await expect(
    pat.page.getByRole("dialog", { name: "New investigation" }).getByRole("textbox", { name: "Title" }),
  ).toHaveValue(say(2, team));
  await scan(pat, "pat");
  await pat.page.keyboard.press("Escape");

  // the dialog that links boards to a question
  await pickFromMenu(row(pat.page, say(2, team)), "Link an investigation");
  await expect(boardsDialog(pat.page)).toBeVisible();
  await scan(pat, "pat");
  await item(boardsDialog(pat.page), boards[7]!.name).check();
  await scan(pat, "pat"); // one ticked, Save ready
  await pat.page.keyboard.press("Escape");

  // the dialog that links questions to a board, from the plan's list
  await unlinkedList(pat.page).getByRole("button", { name: "Link to a question" }).first().click();
  await expect(questionsDialog(pat.page)).toBeVisible();
  await scan(pat, "pat");
  await pat.page.keyboard.press("Escape");

  // a board's Summary, with its Plan section, and its dialogs
  await openBoard(pat, TEAM_BOARD(team, boards[0]!.id), boards[0]!.title);
  await showSummary(pat.page);
  await expect(planSection(pat.page).getByRole("listitem")).toHaveCount(4);
  await scan(pat, "pat");
  await planSection(pat.page).getByRole("button", { name: "Link a question" }).click();
  await expect(questionsDialog(pat.page)).toBeVisible();
  await scan(pat, "pat");
  await pat.page.keyboard.press("Escape");

  // closing it, with the questions it serves ticked
  await openBoard(lena, TEAM_BOARD(team, boards[1]!.id), boards[1]!.title);
  await fromBoardMenu(lena.page, boards[1]!.title, "Close");
  await expect(
    closeDialog(lena.page).getByRole("group", { name: "Which questions on the plan did it serve? (optional)" }),
  ).toBeVisible();
  await scan(lena, "lena");

  save(info, "plan-links-team", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  for (const who of [pat, lena]) who.watcher.expectNone();
});
