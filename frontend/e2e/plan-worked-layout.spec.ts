// A question's technical questions worked in investigations, as only a browser with the real stylesheets shows them
// (SPEC 2.21), at the five widths the app supports: a question with one, four and ten investigations with long titles;
// rows worked in an investigation with a long title, and the menu that says which; a result that cites 50 cards; the
// dialog that chooses cards on a board with 300 of them, with long words; the Summary of an investigation that works 12
// technical questions; a requirement's line and dialog with investigations and TTP reports counted; and a board with
// 300 cards opened over again in the dark theme. And the investigation plan with all of it, its menu and dialogs, and
// the Summary, under axe in both themes. The journeys are in plan-worked.spec.ts.
// Each test works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue team 1
// holds.
/// <reference lib="dom" />
import type { Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, allow } from "./fixtures";
import {
  addHypothesis,
  addMenu,
  addQuestion,
  as,
  asMember,
  closeOpened,
  openAt,
  planProblems,
  requirements,
} from "./plan-kit";
import {
  dialogProblems,
  HUNTER,
  INTEL_BOARD,
  linkBoards,
  LONG,
  longTitle,
  manyBoards,
  openBoard,
  planSection,
  servedProblems,
  showSummary,
  TEAM_BOARD,
  UNBROKEN,
} from "./plan-links-kit";
import { addRow, gridProblems, HUNTER_AT, openQuestionAt } from "./plan-tech-kit";
import {
  alsoAsk,
  atBoard,
  boardFor,
  citeButton,
  citeCards,
  citeDialog,
  citedLink,
  leavingDialog,
  placeItem,
  postCard,
  postCards,
  rowOf,
  saveCited,
  setUp,
  stepOf,
  whereButton,
  withQueries,
  worked,
  workRowIn,
} from "./plan-worked-kit";
import {
  menuProblems,
  panelProblems,
  partsStayWhole,
  reportTtps,
  requirementDialogProblems,
  rowsHereProblems,
  wordy,
  workedProblems,
} from "./plan-worked-layout-kit";
import { atEveryWidth, layoutProblems, unevenRows } from "./widths";

test.afterEach(closeOpened);

/** What the i-th technical question of the Summary's test says: now and then a long sentence, or an unbroken string. */
function summaryWords(i: number): string {
  if (i % 3 === 0) return `${LONG} (t${i})`;
  return i % 4 === 0 ? `Beacon ${UNBROKEN} (t${i})` : `Were archives written to FS-0${i} (t${i})?`;
}

// ---- the question's investigations, beside its answer ----

test("the investigations of a question hold at every width with one, four and ten, long titles, TTP reports and closed ones among them, beside an answer of the same height", async ({
  browser,
}) => {
  allow(420_000);
  const { team, mara, asked, pat } = await setUp(browser, "Panel team");
  const four = await alsoAsk(mara, team, asked, { text: `${LONG} (four, ${team.name})`, level: "medium" });
  const ten = await alsoAsk(mara, team, asked, { text: `Beacon ${UNBROKEN} (ten, ${team.name})`, level: "low" });
  const lena = await asMember(browser, team, "lena");
  const boards = await manyBoards(pat, team, 15, (i) => longTitle(i, team));
  await linkBoards(pat, team, asked.id, [boards[0]!.id]);
  await linkBoards(
    pat,
    team,
    four,
    boards.slice(1, 5).map((b) => b.id),
  );
  await linkBoards(
    pat,
    team,
    ten,
    boards.slice(5).map((b) => b.id),
  );
  for (const b of [boards[2]!, boards[8]!]) await lena.send("POST", `/investigations/${b.id}/close`, { reason: "" });
  await reportTtps(pat, boards[1]!.id, await postCard(pat, boards[1]!.id, "Beacon seen"), 2);
  await reportTtps(pat, boards[5]!.id, await postCard(pat, boards[5]!.id, "Beacon seen"), 1);
  const found: string[] = [];
  const page = pat.page;
  const problems = async (): Promise<string[]> => [
    ...(await layoutProblems(page)),
    ...(await panelProblems(page)),
    ...(await unevenRows(page.locator(".plan-question-part"), "the answer and the investigations")),
  ];

  for (const [name, pq, shown] of [
    ["one", asked.id, 1],
    ["four", four, 4],
    ["ten", ten, 3],
  ] as const) {
    await openQuestionAt(pat, HUNTER_AT(team, pq));
    await expect(page.locator(".plan-question-links li")).toHaveCount(shown);
    found.push(...(await atEveryWidth(page, problems)).map((p) => `${name}: ${p}`));
  }
  await page.getByRole("button", { name: "Show all 10" }).click();
  await expect(page.locator(".plan-question-links li")).toHaveCount(10);
  found.push(...(await atEveryWidth(page, problems)).map((p) => `ten, unfolded: ${p}`));

  expect(found).toEqual([]);
  for (const who of [pat, lena]) who.watcher.expectNone();
});

// ---- rows worked in an investigation ----

test("rows worked in an investigation with a long title hold at every width, and so does the menu that says which, with ten investigations of long titles", async ({
  browser,
}) => {
  allow(420_000);
  const { team, asked, pat } = await setUp(browser, "Rows worked team");
  const boards = await manyBoards(pat, team, 10, (i) => longTitle(i, team));
  await linkBoards(
    pat,
    team,
    asked.id,
    boards.map((b) => b.id),
  );
  const sentence = boards[4]!; // the fifth's title is a sentence
  const unbroken = boards[6]!; // the seventh's has an unbroken string in it
  const marks = [1, 2, 3, 4].map((n) => `(row${n}, ${team.name})`);
  const stored = [];
  for (const [i, mark] of marks.entries())
    stored.push(
      await addRow(
        pat,
        team,
        asked.id,
        withQueries(`${LONG} ${mark}`, [`query ${i + 1}a`, `query ${i + 1}b ${UNBROKEN}`]),
      ),
    );
  await workRowIn(pat, team, stored[0]!.id, sentence.id);
  await workRowIn(pat, team, stored[1]!.id, unbroken.id);
  await workRowIn(pat, team, stored[2]!.id, boards[0]!.id);
  const cards = await postCards(pat, sentence.id, 3, (i) => `Archive ${i} on FS-02 ${UNBROKEN}`);
  await citeCards(pat, team, (await worked(pat, team, asked.id, stored[0]!.id)).queries[0]!.id, cards);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  await expect(rowOf(page, marks[0]!).getByRole("link", { name: /^Worked in #/ })).toHaveAttribute(
    "title",
    new RegExp(`#${sentence.number} `),
  );

  const rows = await atEveryWidth(page, async () => [...(await gridProblems(page)), ...(await workedProblems(page))]);
  expect(rows).toEqual([]);

  // the menu of a row worked in the long one, with ten investigations, at each width (it is opened again where a resize shut it)
  const opener = whereButton(rowOf(page, marks[0]!));
  const menu = await atEveryWidth(page, async () => {
    if ((await page.locator(".menu").count()) === 0) {
      await opener.scrollIntoViewIfNeeded();
      await opener.click();
    }
    await expect(placeItem(page, atBoard(sentence))).toBeVisible();
    return menuProblems(page);
  });
  await page.keyboard.press("Escape");

  expect(menu).toEqual([]);
  pat.watcher.expectNone();
});

test("a result that cites 50 cards holds at every width: its link says how many, and its tooltip names ten and counts the rest", async ({
  browser,
}) => {
  allow(420_000);
  const { team, asked, pat } = await setUp(browser, "Fifty cards team");
  const board = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  const ids = await postCards(pat, board.id, 50, (i) => wordy(i, LONG, UNBROKEN));
  const text = `Were archives written to FS-02 at night (${team.name})?`;
  const row = await addRow(
    pat,
    team,
    asked.id,
    withQueries(text, ["file_create host:FS-02 ext:7z", "proxy dest:198.51.100.77"]),
  );
  await workRowIn(pat, team, row.id, board.id);
  await citeCards(pat, team, (await worked(pat, team, asked.id, row.id)).queries[0]!.id, ids);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const cites = citedLink(stepOf(rowOf(page, text), "file_create"), board);
  await expect(cites).toHaveText(`50 cards on #${board.number}`);
  const lines = ((await cites.getAttribute("title")) ?? "").split("\n");
  expect(lines).toHaveLength(11);
  expect(lines.at(-1)).toBe("and 40 more");

  const found = await atEveryWidth(page, async () => [...(await gridProblems(page)), ...(await workedProblems(page))]);

  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

// ---- the dialog that chooses cards ----

/** How many cards the biggest board has. */
const MANY_CARDS = 300;

test("the dialog that chooses cards holds at every width on a board with 300 cards and long words, found by a word, with Save in view", async ({
  browser,
}) => {
  allow(480_000);
  const { team, asked, pat } = await setUp(browser, "Many cards team");
  const board = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  await postCards(pat, board.id, MANY_CARDS, (i) => wordy(i, LONG, UNBROKEN));
  const text = `Were archives written to FS-02 at night (${team.name})?`;
  const row = await addRow(pat, team, asked.id, withQueries(text, ["file_create host:FS-02 ext:7z"]));
  await workRowIn(pat, team, row.id, board.id);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  await citeButton(stepOf(rowOf(page, text), "file_create")).click();
  const dialog = citeDialog(page);
  await expect(dialog.getByRole("checkbox")).toHaveCount(MANY_CARDS);
  await expect(dialog.getByText("None chosen")).toBeVisible();
  await expect(dialog.getByText(/…$/).first()).toBeVisible(); // a long card is cut to its first words

  const found = (await atEveryWidth(page, () => dialogProblems(page, dialog))).map((p) => `all of them: ${p}`);
  // some ticked, and the list cut down to the cards that have the unbroken string
  await dialog.getByRole("checkbox").first().check();
  await dialog.getByRole("checkbox").nth(2).check();
  await dialog.getByRole("searchbox", { name: "Find a card" }).fill(UNBROKEN);
  await expect(dialog.getByText(/^\d+ of 300 shown$/)).toBeVisible();
  found.push(
    ...(await atEveryWidth(page, () => dialogProblems(page, dialog))).map((p) => `found by a word, two ticked: ${p}`),
  );
  await expect(saveCited(dialog)).toBeEnabled();

  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

// ---- an investigation's Summary ----

test("the Summary of an investigation that works 12 technical questions holds at every width, long words included, folded and unfolded, in the team's page and the Intel cell's", async ({
  browser,
}) => {
  allow(480_000);
  const { team, mara, asked, pat } = await setUp(browser, "Summary rows team");
  const second = await alsoAsk(mara, team, asked, { text: `${LONG} (second, ${team.name})`, level: "medium" });
  const board = await boardFor(pat, team, asked.id, `${LONG} (${team.name})`);
  await linkBoards(pat, team, second, [board.id]);
  const rows = [];
  for (let i = 1; i <= 12; i++) {
    const text = summaryWords(i);
    rows.push(
      await addRow(
        pat,
        team,
        i <= 9 ? asked.id : second,
        withQueries(text, [`query ${i}`], i % 2 ? "running" : "todo"),
      ),
    );
  }
  for (const r of rows) await workRowIn(pat, team, r.id, board.id);
  const [first] = rows;
  await pat.send("PUT", `/workspaces/${team.id}/plan/rows/${first!.id}/answer`, { text: "Yes, one archive a night." });
  const found: string[] = [];
  const problems = async (page: Page): Promise<string[]> => {
    await page.evaluate(() => document.querySelectorAll("main, .ws-outlet").forEach((e) => (e.scrollTop = 0)));
    return [...(await layoutProblems(page)), ...(await servedProblems(page)), ...(await rowsHereProblems(page))];
  };

  await openBoard(pat, TEAM_BOARD(team, board.id), board.title);
  await showSummary(pat.page);
  const section = planSection(pat.page);
  await expect(section.getByRole("list", { name: /^Technical questions? worked here:$/ })).toHaveCount(2);
  await expect(section.getByRole("button", { name: "and 6 more" })).toBeVisible(); // nine, three of them shown
  found.push(...(await atEveryWidth(pat.page, () => problems(pat.page))).map((p) => `folded: ${p}`));
  await section.getByRole("button", { name: "and 6 more" }).click();
  await expect(section.locator(".plan-served-rows li")).toHaveCount(12);
  found.push(...(await atEveryWidth(pat.page, () => problems(pat.page))).map((p) => `unfolded: ${p}`));

  const ian = await as(browser, "ian");
  await ian.page.goto(INTEL_BOARD(board.id));
  await showSummary(ian.page);
  await ian.page.getByRole("button", { name: "and 6 more" }).click();
  await expect(planSection(ian.page).locator(".plan-served-rows li")).toHaveCount(12);
  found.push(...(await atEveryWidth(ian.page, () => problems(ian.page))).map((p) => `the Intel cell: ${p}`));

  expect(found).toEqual([]);
  for (const who of [pat, ian]) who.watcher.expectNone();
});

// ---- a requirement's line and dialog ----

/** The widths tried for where its line breaks: from the narrowest the app supports to the widest tried, in steps. */
const NARROWEST = 720;
const WIDEST = 1440;
const BETWEEN = 20;
const HEIGHT = 800;

test("a requirement's line and its dialog hold at every width with investigations and TTP reports counted, and the parts of the line are never broken in the middle", async ({
  browser,
}) => {
  allow(420_000);
  const { team, mara, pat } = await setUp(browser, "Requirement worked team");
  const [req] = await requirements(mara, team);
  const hypothesis = await addHypothesis(mara, team, {
    tactic: "collection",
    text: `${LONG} (${team.name})`,
    requirement_ids: [req!.id],
  });
  const questions = [
    await addQuestion(mara, team, {
      text: `Were archives written to FS-02 (${team.name})?`,
      hypothesis_id: hypothesis,
      level: "high",
    }),
    await addQuestion(mara, team, { text: `${LONG} (b, ${team.name})`, hypothesis_id: hypothesis, level: "medium" }),
    await addQuestion(mara, team, {
      text: `Beacon ${UNBROKEN} (c, ${team.name})`,
      requirement_id: req!.id,
      level: "low",
    }),
  ];
  const boards = await manyBoards(pat, team, 5, (i) => longTitle(i, team));
  for (const [i, q] of questions.entries())
    await linkBoards(
      pat,
      team,
      q,
      boards.slice(i, i + 3).map((b) => b.id),
    );
  for (const [i, b] of boards.entries())
    await reportTtps(pat, b.id, await postCard(pat, b.id, `Beacon ${i}`), i === 4 ? 0 : 2);
  // answered for the team, so that its name, a long one, is in the line too
  await mara.send("POST", `/requirements/${req!.id}/answer`, {
    text: "Yes: one archive a night.",
    confidence: "medium",
    workspace_id: team.id,
  });
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const line = page.getByRole("list", { name: "Requirements" }).getByRole("button", { name: /^Requirement 1: / });
  await expect(line).toContainText("3 questions still open · 5 investigations · 8 TTP reports");

  // the spaces inside a part are not breaking ones, which `\s` matches too
  const wholeParts = [/\d+\s+investigations?/, /\d+\s+TTP\s+reports?/, /\d+\s+questions?\s+(still\s+open|answered)/];
  const found = (
    await atEveryWidth(page, async () => [
      ...(await planProblems(page, addMenu(page, false), "Suggest for the plan")),
      ...(await partsStayWhole(line, wholeParts)),
    ])
  ).map((p) => `the line: ${p}`);
  // and at every width between them, where a line breaks in a different place
  for (let width = NARROWEST; width <= WIDEST; width += BETWEEN) {
    await page.setViewportSize({ width, height: HEIGHT });
    for (const problem of await partsStayWhole(line, wholeParts)) found.push(`${width}px: the line: ${problem}`);
  }

  await line.click();
  const dialog = page.getByRole("dialog", { name: "Requirement 1" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/5 investigations/)).toBeVisible();
  found.push(
    ...(await atEveryWidth(page, () => requirementDialogProblems(page, dialog))).map((p) => `the dialog: ${p}`),
  );

  expect(found).toEqual([]);
  pat.watcher.expectNone();
});

// ---- a board with 300 cards, opened over again ----

/** How many times it is opened: a reviewer once saw its stream blank in one screenshot. */
const OPENINGS = 5;
const BOARD_WIDTH = 1280;
const BOARD_HEIGHT = 800;

test("a board with 300 cards shows its cards each of five times it is opened at 1280 px wide in the dark theme", async ({
  browser,
}, info) => {
  allow(480_000);
  const { team, asked, pat } = await setUp(browser, "Blank stream team");
  const board = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  await postCards(pat, board.id, MANY_CARDS, (i) => wordy(i, LONG, UNBROKEN));
  const page = pat.page;
  await page.setViewportSize({ width: BOARD_WIDTH, height: BOARD_HEIGHT });
  await page.emulateMedia({ colorScheme: "dark" });
  const cards = page.locator(".stream article.bcard");
  /** How many of the drawn cards are in the window now. */
  const onScreen = (): Promise<number> =>
    cards.evaluateAll(
      (els) =>
        els.filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
        }).length,
    );

  for (let n = 1; n <= OPENINGS; n++) {
    // not `openBoard`: its wait for every spinner to go is for other tests, and the side panel's "Loading…" sometimes takes
    // seconds on a busy machine; what is asked here is whether the stream shows its cards
    await page.goto(TEAM_BOARD(team, board.id));
    await expect(page.getByRole("heading", { name: board.title, exact: true }).first()).toBeVisible();
    // the stream draws only what is on screen: cards are in the window soon after it is drawn. A moment when some are
    // drawn and none is on screen is noted on the test, not failed: it is gone by the next frame
    let blank = "";
    await expect
      .poll(
        async () => {
          const [drawn, visible] = [await cards.count(), await onScreen()];
          if (drawn > 0 && visible === 0) blank = `${drawn} cards drawn and none on screen`;
          return visible;
        },
        { message: `opening ${n}: the stream never showed a card` },
      )
      .toBeGreaterThan(0);
    if (blank) info.annotations.push({ type: "transient blank", description: `opening ${n}: at one moment ${blank}` });
    // and it opens at the newest of them, with nothing saying that the board is empty
    await expect(page.locator(".stream-empty")).toHaveCount(0);
    await expect(cards.last(), `opening ${n}`).toBeInViewport();
    await expect(cards.last(), `opening ${n}`).toContainText(/\b(29[1-9]|300)\b/);
    await info.attach(`opening-${n}`, { body: await page.screenshot(), contentType: "image/png" });
  }
  pat.watcher.expectNone();
});

// ---- accessibility ----

test("the investigation plan with its investigations and cited cards, its menu, its dialogs and a board's Summary pass axe in both themes", async ({
  browser,
  browserName,
}, info) => {
  allow(480_000);
  const { team, asked, pat } = await setUp(browser, "Worked axe team");
  const lena = await asMember(browser, team, "lena");
  const a = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  const b = await boardFor(pat, team, asked.id, `${LONG} (${team.name})`);
  const ids = await postCards(pat, a.id, 12, (i) => wordy(i, LONG, UNBROKEN));
  await reportTtps(pat, a.id, ids[0]!, 2);
  const texts = [1, 2, 3].map((n) => `Technical question ${n} (${team.name})`);
  const rows = [];
  for (const t of texts)
    rows.push(
      await addRow(pat, team, asked.id, withQueries(t, [`file_create host:FS-02 ${t}`, "proxy dest:198.51.100.77"])),
    );
  await workRowIn(pat, team, rows[0]!.id, a.id);
  await workRowIn(pat, team, rows[1]!.id, a.id);
  await workRowIn(pat, team, rows[2]!.id, b.id);
  const queries = (await worked(pat, team, asked.id, rows[0]!.id)).queries;
  await citeCards(pat, team, queries[0]!.id, ids.slice(0, 3));
  const known = loadKnown();
  const found: A11yViolation[] = [];
  const scan = async (user: string): Promise<void> =>
    void found.push(...(await scanThemes(pat.page, { user, browser: browserName }, known)));

  // the page with all of it
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  await expect(citedLink(stepOf(rowOf(page, texts[0]!), "file_create"), a)).toHaveText(`3 cards on #${a.number}`);
  await scan("pat");

  // the menu that says where a technical question is worked
  await whereButton(rowOf(page, texts[0]!)).click();
  await expect(placeItem(page, atBoard(a))).toBeVisible();
  await scan("pat");
  await page.keyboard.press("Escape");

  // the question that asks before cited cards go
  await whereButton(rowOf(page, texts[0]!)).click();
  await placeItem(page, atBoard(b)).click();
  const leaving = leavingDialog(page, a);
  await expect(leaving).toBeVisible();
  await scan("pat");
  await leaving.getByRole("button", { name: "Cancel" }).click();

  // the dialog that chooses cards, with one ticked
  await citeButton(stepOf(rowOf(page, texts[1]!), "file_create")).click();
  await expect(citeDialog(page).getByRole("checkbox")).toHaveCount(12);
  await scan("pat");
  await citeDialog(page).getByRole("checkbox").nth(1).check();
  await scan("pat");
  await page.keyboard.press("Escape");

  // a board's Summary with the technical questions it works
  await openBoard(pat, TEAM_BOARD(team, a.id), a.title);
  await showSummary(page);
  await expect(planSection(page).getByRole("link", { name: texts[1]! })).toBeVisible();
  await scan("pat");

  // the lead's page, with the same row marked Linked here
  await lena.page.goto(`${HUNTER_AT(team, asked.id)}#${rows[0]!.id}`);
  await expect(rowOf(lena.page, texts[0]!).getByText("Linked here")).toBeVisible();
  found.push(...(await scanThemes(lena.page, { user: "lena", browser: browserName }, known)));

  save(info, "plan-worked-team", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  for (const who of [pat, lena]) who.watcher.expectNone();
});
