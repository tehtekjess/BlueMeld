// A question's technical questions worked in investigations, and results that cite an investigation's cards (SPEC 2.21),
// beyond the whole loop in plan-loop.spec.ts: saying where a technical question is worked, by mouse and by keyboard,
// with the question that asks before cited cards go; citing cards; an investigation's Summary; what each reader sees;
// and two quick actions one after the other. The layout and accessibility are in plan-worked-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Browser, Locator, Page } from "@playwright/test";
import { test, expect, allow } from "./fixtures";
import {
  addQuestion,
  as,
  asMember,
  clickForToast,
  closeOpened,
  openAt,
  question,
  requirements,
  type Person,
  type RunTeam,
} from "./plan-kit";
import {
  boardsDialog,
  finder,
  item,
  linkBoards,
  MANAGEMENT,
  openBoard,
  planSection,
  showSummary,
  TEAM_BOARD,
  withManagementView,
} from "./plan-links-kit";
import { addRow, expectNoneBut, HUNTER_AT, INTEL_AT, MANAGEMENT_AT, openQuestionAt, record } from "./plan-tech-kit";
import {
  alsoAsk,
  answerRow,
  atBoard,
  boardFor,
  BOARD_PATH,
  cardItem,
  chooseWhere,
  chooseWhereByKeyboard,
  changeCited,
  citeButton,
  citeCards,
  citeDialog,
  citedLink,
  deleteCard,
  looseBoard,
  leavingDialog,
  placeItem,
  postCard,
  rowOf,
  saveCited,
  setUp,
  stepOf,
  whereButton,
  withQueries,
  worked,
  workedLink,
  workRowIn,
} from "./plan-worked-kit";

test.afterEach(closeOpened);

/** A toast that says `text` shows. */
async function toastSays(page: Page, text: string): Promise<void> {
  await expect(page.locator(".toasts .toast").filter({ hasText: text }).first()).toBeVisible();
}

/** The row's menu is opened, to see that `name` is pressed or not, and put away. */
async function pressed(page: Page, row: Locator, name: string | RegExp, on: boolean): Promise<void> {
  await whereButton(row).click();
  await expect(placeItem(page, name)).toHaveAttribute("aria-pressed", String(on));
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu")).toHaveCount(0);
}

/** Lena, the team's lead, with the question's page open. */
async function reading(browser: Browser, team: RunTeam, pq: string): Promise<Person> {
  const lena = await asMember(browser, team, "lena");
  await openQuestionAt(lena, HUNTER_AT(team, pq));
  return lena;
}

// ---- saying where a technical question is worked ----

test("a hunter says where a technical question is worked, changes it and takes it off: one whose results cite cards asks first, and a lead's page follows without a reload", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat } = await setUp(browser, "Where team");
  const a = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  const b = await boardFor(pat, team, asked.id, `Odd logon on FS-02 (${team.name})`);
  const text = `Were archives written to FS-02 at night (${team.name})?`;
  const row = await addRow(pat, team, asked.id, withQueries(text, ["file_create host:FS-02 ext:7z"]));
  const lena = await reading(browser, team, asked.id);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const readers = [
    { who: pat, there: rowOf(pat.page, text) },
    { who: lena, there: rowOf(lena.page, text) },
  ];
  const mine = readers[0]!.there;

  // nothing works it yet: the menu offers the question's investigations with "None" chosen, and the two ways to add one
  await expect(workedLink(mine)).toHaveCount(0);
  await expect(whereButton(mine)).toHaveText("Work it in an investigation");
  await pressed(pat.page, mine, atBoard(a), false);
  await pressed(pat.page, mine, atBoard(b), false);
  await pressed(pat.page, mine, "Worked in: None", true);
  await whereButton(mine).click();
  await expect(placeItem(pat.page, "Start an investigation")).toBeVisible();
  await expect(placeItem(pat.page, "Link an investigation")).toBeVisible();
  await pat.page.keyboard.press("Escape");

  // the first one chosen is said with a toast, and shows on both pages at once, as a link to its page
  await chooseWhere(pat.page, mine, atBoard(a));
  await toastSays(pat.page, `Worked in #${a.number}`);
  for (const { who, there } of readers) {
    await expect(workedLink(there)).toContainText(a.name);
    await expect(workedLink(there)).toHaveAttribute("href", BOARD_PATH.hunter(team, a.id));
    await expect(whereButton(there)).toHaveAccessibleName("Change the investigation");
    who.watcher.expectNone();
  }
  expect((await worked(pat, team, asked.id, row.id)).board).toBe(a.id);
  await pressed(pat.page, mine, atBoard(a), true);
  await pressed(pat.page, mine, "Worked in: None", false);

  // another one in its place, with nothing cited: nothing is asked
  await chooseWhere(pat.page, mine, atBoard(b));
  await toastSays(pat.page, `Worked in #${b.number}`);
  for (const { there } of readers) await expect(workedLink(there)).toContainText(b.name);
  await expect(workedLink(mine)).not.toContainText(a.name);
  expect((await worked(pat, team, asked.id, row.id)).board).toBe(b.id);
  await pressed(pat.page, mine, atBoard(b), true);
  await pressed(pat.page, mine, atBoard(a), false);

  // a result cites a card of it: both pages say so, and leaving it asks first; Cancel changes nothing
  const first = (await worked(pat, team, asked.id, row.id)).queries[0]!;
  await citeCards(pat, team, first.id, [await postCard(pat, b.id, `night.7z written by svc_backup (${team.name})`)]);
  for (const { there } of readers) await expect(citedLink(there, b)).toHaveText(`1 card on #${b.number}`);
  await chooseWhere(pat.page, mine, atBoard(a));
  const leaving = leavingDialog(pat.page, b);
  await expect(
    leaving.getByText(
      `Its results cite 1 card on #${b.number}. The cards stay there, and its results no longer cite them.`,
    ),
  ).toBeVisible();
  await expect(leaving.getByRole("button", { name: `Work it in #${a.number}` })).toBeVisible();
  await leaving.getByRole("button", { name: "Cancel" }).click();
  await expect(leaving).toHaveCount(0);
  await expect(workedLink(mine)).toContainText(b.name);
  await expect(citedLink(mine, b)).toBeVisible();
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards).toHaveLength(1);

  // and Work it in #A goes through: its cards are no longer cited, for the other page too
  await chooseWhere(pat.page, mine, atBoard(a));
  await leaving.getByRole("button", { name: `Work it in #${a.number}` }).click();
  await toastSays(pat.page, `Worked in #${a.number}`);
  for (const { there } of readers) {
    await expect(workedLink(there)).toContainText(a.name);
    await expect(citedLink(there)).toHaveCount(0);
    await expect(citeButton(there)).toHaveText("Cite cards");
  }
  const after = await worked(pat, team, asked.id, row.id);
  expect(after.board).toBe(a.id);
  expect(after.queries[0]!.cards).toEqual([]);

  // taking it out while it cites a card asks the same, with its own button; then nothing works it
  await citeCards(pat, team, first.id, [await postCard(pat, a.id, `Second archive, ${team.name}`)]);
  await expect(citedLink(mine, a)).toBeVisible();
  await chooseWhere(pat.page, mine, "Worked in: None");
  await expect(leavingDialog(pat.page, a).getByRole("button", { name: "Take it out" })).toBeVisible();
  await leavingDialog(pat.page, a).getByRole("button", { name: "Take it out" }).click();
  await toastSays(pat.page, "Worked in none now");
  for (const { who, there } of readers) {
    await expect(workedLink(there)).toHaveCount(0);
    await expect(citedLink(there)).toHaveCount(0);
    await expect(citeButton(there)).toHaveCount(0);
    await expect(whereButton(there)).toHaveText("Work it in an investigation");
    who.watcher.expectNone();
  }
  expect(await worked(pat, team, asked.id, row.id)).toMatchObject({ board: null });
});

test("the menu that says where a technical question is worked is used by keyboard alone, the focus coming back to its button, and a result that cites cards asks before they go", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat } = await setUp(browser, "Where keys team");
  const a = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  const b = await boardFor(pat, team, asked.id, `Odd logon on FS-02 (${team.name})`);
  const text = `Were archives written to FS-02 at night (${team.name})?`;
  const row = await addRow(pat, team, asked.id, withQueries(text, ["file_create host:FS-02 ext:7z"]));
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const mine = rowOf(pat.page, text);
  const page = pat.page;

  // Escape puts the menu away, and the button has the focus
  const opener = whereButton(mine);
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(placeItem(page, atBoard(a))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu")).toHaveCount(0);
  await expect(opener).toBeFocused();

  // choose one: Enter, Tab to it, Enter; the toast says it, and the button, now named for changing it, has the focus
  await chooseWhereByKeyboard(page, mine, atBoard(a));
  await toastSays(page, `Worked in #${a.number}`);
  await expect(workedLink(mine)).toContainText(a.name);
  await expect(whereButton(mine)).toBeFocused();
  await expect(whereButton(mine)).toHaveAccessibleName("Change the investigation");
  expect((await worked(pat, team, asked.id, row.id)).board).toBe(a.id);

  // with a card cited, the question that asks is answered by keyboard too, and the focus is back on the button
  const first = (await worked(pat, team, asked.id, row.id)).queries[0]!;
  await citeCards(pat, team, first.id, [await postCard(pat, a.id, `night.7z written by svc_backup (${team.name})`)]);
  await expect(citedLink(mine, a)).toBeVisible();
  await chooseWhereByKeyboard(page, mine, atBoard(b));
  const leaving = leavingDialog(page, a);
  await expect(leaving).toBeVisible();
  const work = leaving.getByRole("button", { name: `Work it in #${b.number}` });
  await work.focus();
  await page.keyboard.press("Enter");
  await expect(leaving).toHaveCount(0);
  await toastSays(page, `Worked in #${b.number}`);
  await expect(workedLink(mine)).toContainText(b.name);
  await expect(citedLink(mine)).toHaveCount(0);
  await expect(whereButton(mine)).toBeFocused();
  expect((await worked(pat, team, asked.id, row.id)).board).toBe(b.id);

  // and Escape puts that question away without a change
  await citeCards(pat, team, first.id, [await postCard(pat, b.id, `Second archive, ${team.name}`)]);
  await expect(citedLink(mine, b)).toBeVisible();
  await chooseWhereByKeyboard(page, mine, "Worked in: None");
  await expect(leavingDialog(page, b)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leavingDialog(page, b)).toHaveCount(0);
  await expect(whereButton(mine)).toBeFocused();
  await expect(workedLink(mine)).toContainText(b.name);
  expect((await worked(pat, team, asked.id, row.id)).board).toBe(b.id);
  pat.watcher.expectNone();
});

test("Link an investigation in that menu links one more to the question, and what it says is true: leaving one out frees the technical questions it worked, and so does Unlink in its Summary", async ({
  browser,
}) => {
  allow(360_000);
  const { team, asked, pat } = await setUp(browser, "Where link team");
  const a = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  const b = await boardFor(pat, team, asked.id, `Odd logon on FS-02 (${team.name})`);
  const c = await boardFor(pat, team, asked.id, `Archive on FS-03 (${team.name})`);
  await pat.send("PUT", `/workspaces/${team.id}/plan/questions/${asked.id}/investigations`, {
    add: [],
    remove: [c.id],
  });
  const [one, two] = [`One (${team.name})`, `Two (${team.name})`];
  const rowOne = await addRow(pat, team, asked.id, withQueries(one, ["file_create host:FS-02"]));
  const rowTwo = await addRow(pat, team, asked.id, withQueries(two, ["logon host:FS-02"]));
  await workRowIn(pat, team, rowOne.id, a.id);
  await workRowIn(pat, team, rowTwo.id, a.id);
  const queryOne = (await worked(pat, team, asked.id, rowOne.id)).queries[0]!;
  await citeCards(pat, team, queryOne.id, [await postCard(pat, a.id, `night.7z, ${team.name}`)]);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const [first, second] = [rowOf(page, one), rowOf(page, two)];
  await expect(workedLink(first)).toContainText(a.name);

  // the menu's "Link an investigation" opens the question's dialog: the third board is ticked and saved, and joins the menu
  await whereButton(second).click();
  await expect(placeItem(page, atBoard(c))).toHaveCount(0);
  await placeItem(page, "Link an investigation").click();
  const dialog = boardsDialog(page);
  await expect(item(dialog, a.name)).toBeChecked();
  await expect(item(dialog, c.name)).not.toBeChecked();
  await item(dialog, c.name).check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await toastSays(page, "Links saved");
  await expect(dialog).toHaveCount(0);
  await expect(workedLink(second)).toContainText(a.name); // linking another changes nothing it works
  await pressed(page, second, atBoard(c), false);

  // leaving the first board out says what it does, and does it: both technical questions are free, their cards uncited
  await whereButton(second).click();
  await placeItem(page, "Link an investigation").click();
  await item(dialog, a.name).uncheck();
  await expect(
    dialog.getByText(
      "An investigation that is unlinked no longer works the question's technical questions, and their results no longer cite its cards.",
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await toastSays(page, "Links saved");
  for (const there of [first, second]) {
    await expect(workedLink(there)).toHaveCount(0);
    await expect(citedLink(there)).toHaveCount(0);
    await expect(whereButton(there)).toHaveText("Work it in an investigation");
  }
  for (const id of [rowOne.id, rowTwo.id]) expect((await worked(pat, team, asked.id, id)).board).toBeNull();
  expect((await worked(pat, team, asked.id, rowOne.id)).queries[0]!.cards).toEqual([]);

  // the other side: the second board works the first row; its Summary asks before it unlinks the question, and says why
  await workRowIn(pat, team, rowOne.id, b.id);
  await citeCards(pat, team, queryOne.id, [await postCard(pat, b.id, `Beacon on WKS-OPS-11, ${team.name}`)]);
  await openBoard(pat, TEAM_BOARD(team, b.id), b.title);
  await pat.page.getByRole("tab", { name: "Summary", exact: true }).click();
  const section = planSection(page);
  await expect(section.getByRole("link", { name: one })).toBeVisible();
  await section.getByRole("button", { name: "Unlink the question" }).click();
  const unlink = page.getByRole("dialog", { name: "Unlink the question?" });
  await expect(
    unlink.getByText(
      "This investigation works 1 technical question under it. Unlinked, it no longer does, and their results no longer cite its cards.",
    ),
  ).toBeVisible();
  await unlink.getByRole("button", { name: "Cancel" }).click();
  expect((await worked(pat, team, asked.id, rowOne.id)).board).toBe(b.id);
  await section.getByRole("button", { name: "Unlink the question" }).click();
  await unlink.getByRole("button", { name: "Unlink", exact: true }).click();
  await toastSays(page, "Question unlinked");
  await expect(section.getByRole("link", { name: asked.words })).toHaveCount(0);
  expect(await worked(pat, team, asked.id, rowOne.id)).toMatchObject({ board: null });
  expect((await worked(pat, team, asked.id, rowOne.id)).queries[0]!.cards).toEqual([]);
  pat.watcher.expectNone();
});

// ---- citing cards ----

/** Words for the cards of a board, each its own, in the order they are posted. */
const WORDS = [
  "night.7z written to FS-02",
  "svc_backup signed in at 02:14",
  "POST to 198.51.100.77 from FS-02",
  "7z.exe started by svc_backup",
  "Scheduled task Updater created",
  "rar.exe seen on FS-03",
  "Outbound 443 to a new host",
  "Archive of 1.2 GB left FS-02",
  "Login failure on FS-04",
  "Share Finance$ read at night",
  "DNS lookup for files.example",
  "Registry Run key added",
];

/** Post the cards one after another: the checklist lists them newest first. */
async function postWords(who: Person, board: string, words: readonly string[] = WORDS): Promise<string[]> {
  const ids: string[] = [];
  for (const w of words) ids.push(await postCard(who, board, w));
  return ids;
}

/** A team, a board that works a technical question with two queries, and cards on the board. */
async function citing(browser: Browser, label: string) {
  const made = await setUp(browser, label);
  const board = await boardFor(made.pat, made.team, made.asked.id, `Beacon from WKS-OPS-11 (${made.team.name})`);
  const ids = await postWords(made.pat, board.id);
  const text = `Were archives written to FS-02 at night (${made.team.name})?`;
  const queries = ["file_create host:FS-02 ext:7z", "proxy dest:198.51.100.77 method:POST"];
  const row = await addRow(made.pat, made.team, made.asked.id, withQueries(text, queries));
  await workRowIn(made.pat, made.team, row.id, board.id);
  const stored = await worked(made.pat, made.team, made.asked.id, row.id);
  return { ...made, board, ids, text, queries, row, steps: stored.queries.map((q) => q.id) };
}

test("a result cites cards from a checklist of the board's cards: found by a word, ticked and unticked, and saving sends only what changed", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, board, ids, text, queries, row, steps } = await citing(browser, "Cite team");
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const [first, second] = [stepOf(rowOf(page, text), queries[0]!), stepOf(rowOf(page, text), queries[1]!)];
  await expect(first.getByRole("button", { name: "Cite cards" })).toBeVisible();
  await expect(second.getByRole("button", { name: "Cite cards" })).toBeVisible();

  // the dialog names the query and the cards' investigation; nothing is ticked, so nothing can be saved
  await citeButton(first).click();
  const dialog = citeDialog(page);
  await expect(dialog.getByText(queries[0]!)).toBeVisible();
  await expect(dialog.getByRole("group", { name: `The cards on #${board.number} that show its result` })).toBeVisible();
  await expect(dialog.getByText("None chosen")).toBeVisible();
  await expect(saveCited(dialog)).toBeDisabled();
  // newest first, and the coach's and system's lines are not offered
  await expect(dialog.getByRole("checkbox")).toHaveCount(WORDS.length);
  await expect(dialog.getByRole("checkbox").first()).toHaveAccessibleName(new RegExp(`^${WORDS.at(-1)!}`));
  await expect(dialog.getByRole("checkbox").last()).toHaveAccessibleName(new RegExp(`^${WORDS[0]!}`));

  // a long list has a filter: a word finds one card, which is ticked, and the filter is put away
  const find = finder(dialog);
  await find.fill("svc_backup");
  await expect(dialog.getByText(`2 of ${WORDS.length} shown`)).toBeVisible();
  await cardItem(dialog, WORDS[1]!).check();
  await cardItem(dialog, WORDS[3]!).check();
  await find.fill("");
  await cardItem(dialog, WORDS[9]!).check();
  await expect(dialog.getByText(`3 of ${WORDS.length} chosen`)).toBeVisible();

  // a tick taken back is no change; with one taken back, two go
  await cardItem(dialog, WORDS[9]!).uncheck();
  await expect(dialog.getByText(`2 of ${WORDS.length} chosen`)).toBeVisible();
  const sent = page.waitForRequest((r) => r.method() === "PUT" && r.url().endsWith(`/steps/${steps[0]}/cards`));
  await clickForToast(saveCited(dialog), page, "Cited cards saved");
  expect((await sent).postDataJSON()).toEqual({ add: [ids[1], ids[3]], remove: [] });
  await expect(dialog).toHaveCount(0);

  // the result says how many, and names them in its tooltip
  await expect(citedLink(first, board)).toHaveText(`2 cards on #${board.number}`);
  await expect(citedLink(first, board)).toHaveAttribute("title", /svc_backup signed in at 02:14/);
  await expect(citedLink(first, board)).toHaveAttribute("title", /7z\.exe started by svc_backup/);
  await expect(citedLink(second)).toHaveCount(0);
  await expect(second.getByRole("button", { name: "Cite cards" })).toBeVisible();
  const stored = (await worked(pat, team, asked.id, row.id)).queries.map((q) => q.cards.sort());
  expect(stored).toEqual([[ids[1]!, ids[3]!].sort(), []]);

  // opened from the keyboard, the dialog has them ticked and first; one goes, another is ticked, and only those two are sent
  const change = first.getByRole("button", { name: "Change the cited cards" });
  await change.scrollIntoViewIfNeeded();
  await change.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("group", { name: "Chosen" }).getByRole("checkbox")).toHaveCount(2);
  await expect(cardItem(dialog, WORDS[1]!)).toBeChecked();
  await expect(cardItem(dialog, WORDS[3]!)).toBeChecked();
  await expect(saveCited(dialog)).toBeDisabled();
  await cardItem(dialog, WORDS[1]!).uncheck();
  await cardItem(dialog, WORDS[5]!).check();
  const again = page.waitForRequest((r) => r.method() === "PUT" && r.url().endsWith(`/steps/${steps[0]}/cards`));
  await clickForToast(saveCited(dialog), page, "Cited cards saved");
  expect((await again).postDataJSON()).toEqual({ add: [ids[5]], remove: [ids[1]] });
  await expect(change).toBeFocused();
  await expect(citedLink(first, board)).toHaveAttribute("title", /rar\.exe seen on FS-03/);
  await expect(citedLink(first, board)).toHaveAttribute("title", /7z\.exe started by svc_backup/);
  await expect(citedLink(first, board)).not.toHaveAttribute("title", /svc_backup signed in at 02:14/);
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards.sort()).toEqual([ids[3]!, ids[5]!].sort());

  // the link leads to the investigation's page
  await citedLink(first, board).click();
  await expect(page).toHaveURL(new RegExp(`${BOARD_PATH.hunter(team, board.id)}$`));
  await expect(page.getByRole("heading", { name: board.title, exact: true }).first()).toBeVisible();
  pat.watcher.expectNone();
});

test("a cited card that is deleted on the board leaves the result without a reload, and a card deleted while the dialog is open leaves what was ticked ticked", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, board, ids, text, queries, row, steps } = await citing(browser, "Deleted team");
  const lena = await asMember(browser, team, "lena");
  await citeCards(pat, team, steps[0]!, [ids[0]!, ids[1]!]);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const [first, second] = [stepOf(rowOf(page, text), queries[0]!), stepOf(rowOf(page, text), queries[1]!)];
  await expect(citedLink(first, board)).toHaveText(`2 cards on #${board.number}`);
  await expect(citedLink(first, board)).toHaveAttribute("title", new RegExp(WORDS[0]!));

  // a lead deletes one of the two: it is no longer cited, nor named, on a page nobody reloaded
  await deleteCard(lena, ids[0]!);
  await expect(citedLink(first, board)).toHaveText(`1 card on #${board.number}`);
  await expect(citedLink(first, board)).not.toHaveAttribute("title", new RegExp(WORDS[0]!));
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards).toEqual([ids[1]]);

  // with the dialog open on the other query and a card ticked, the last card cited on the first query is deleted: the page
  // behind the dialog follows, and what was ticked stays and is saved
  await citeButton(second).click();
  const dialog = citeDialog(page);
  await expect(dialog.getByRole("checkbox")).toHaveCount(WORDS.length - 1);
  await cardItem(dialog, WORDS[6]!).check();
  await deleteCard(lena, ids[1]!);
  await expect(citedLink(first)).toHaveCount(0);
  await expect(first.getByRole("button", { name: "Cite cards" })).toBeVisible();
  await expect(cardItem(dialog, WORDS[6]!)).toBeChecked();
  await expect(dialog.getByText(/^1 of \d+ chosen$/)).toBeVisible();
  await clickForToast(saveCited(dialog), page, "Cited cards saved");
  expect((await worked(pat, team, asked.id, row.id)).queries.map((q) => q.cards)).toEqual([[], [ids[6]]]);
  await expect(citedLink(second, board)).toHaveText(`1 card on #${board.number}`);
  for (const who of [pat, lena]) who.watcher.expectNone();
});

test("two people citing cards on one result at once keep both: through the dialogs one after the other, and through the API in the same moment", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, board, ids, text, queries, row, steps } = await citing(browser, "Together cite team");
  const lena = await asMember(browser, team, "lena");
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  await openQuestionAt(lena, HUNTER_AT(team, asked.id));
  const [mine, hers] = [rowOf(pat.page, text), rowOf(lena.page, text)];

  // both have the dialog open on the first query; Pat ticks one and saves, Lena ticks another meanwhile
  await citeButton(stepOf(mine, queries[0]!)).click();
  await citeButton(stepOf(hers, queries[0]!)).click();
  const [patsDialog, lenasDialog] = [citeDialog(pat.page), citeDialog(lena.page)];
  await cardItem(patsDialog, WORDS[2]!).check();
  await cardItem(lenasDialog, WORDS[4]!).check();
  await clickForToast(saveCited(patsDialog), pat.page, "Cited cards saved");
  // what Pat cited shows in Lena's list, ticked, beside what she ticked
  await expect(cardItem(lenasDialog, WORDS[2]!)).toBeChecked();
  await expect(cardItem(lenasDialog, WORDS[4]!)).toBeChecked();
  await expect(citedLink(stepOf(hers, queries[0]!), board)).toHaveText(`1 card on #${board.number}`);
  await clickForToast(saveCited(lenasDialog), lena.page, "Cited cards saved");
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards.sort()).toEqual([ids[2]!, ids[4]!].sort());
  for (const there of [mine, hers])
    await expect(citedLink(stepOf(there, queries[0]!), board)).toHaveText(`2 cards on #${board.number}`);

  // in the same moment, from the API: Pat adds one and takes another away while Lena adds two; every change is kept
  await Promise.all([
    changeCited(pat, team, steps[0]!, { add: [ids[8]!], remove: [ids[2]!] }),
    citeCards(lena, team, steps[0]!, [ids[9]!, ids[10]!]),
  ]);
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards.sort()).toEqual(
    [ids[4]!, ids[8]!, ids[9]!, ids[10]!].sort(),
  );
  for (const there of [mine, hers])
    await expect(citedLink(stepOf(there, queries[0]!), board)).toHaveText(`4 cards on #${board.number}`);
  for (const who of [pat, lena]) who.watcher.expectNone();
});

test("a technical question moved to another investigation while its cards are being chosen can't cite them: the dialog says so and keeps what was ticked, and a save that arrives late is refused with its reason", async ({
  browser,
}) => {
  allow(360_000);
  const { team, asked, pat, board, ids, text, queries, row, steps } = await citing(browser, "Moved team");
  const other = await boardFor(pat, team, asked.id, `Odd logon on FS-02 (${team.name})`);
  const lena = await asMember(browser, team, "lena");
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const mine = rowOf(page, text);

  // the dialog is open, a card ticked; Lena works the question in the other board: Save is off and the tick is still there
  await citeButton(stepOf(mine, queries[0]!)).click();
  const dialog = citeDialog(page);
  await cardItem(dialog, WORDS[2]!).check();
  await workRowIn(lena, team, row.id, other.id);
  await expect(
    dialog
      .getByRole("status")
      .filter({ hasText: `Somebody took this out of #${board.number} meanwhile, so it can't cite its cards now.` }),
  ).toBeVisible();
  await expect(saveCited(dialog)).toBeDisabled();
  await expect(cardItem(dialog, WORDS[2]!)).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(workedLink(mine)).toContainText(other.name);
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards).toEqual([]);

  // the dialog is open on the other board and Save is chosen, but the request is held back until Lena moves it again
  const cardOnOther = await postCard(pat, other.id, `Odd logon seen at 03:02, ${team.name}`);
  await citeButton(stepOf(mine, queries[0]!)).click();
  await cardItem(dialog, "Odd logon seen at 03:02").check();
  let reached!: () => void;
  let release!: () => void;
  const held = new Promise<void>((r) => (reached = r));
  const go = new Promise<void>((r) => (release = r));
  await page.route(new RegExp(`/steps/${steps[0]}/cards$`), async (route) => {
    reached();
    await go;
    await route.continue();
  });
  await saveCited(dialog).click();
  await held;
  await workRowIn(lena, team, row.id, board.id);
  release();
  // refused, with the server's reason, and what was ticked is kept in the dialog that stays
  await toastSays(page, "The card was not found");
  await expect(dialog).toBeVisible();
  await expect(cardItem(dialog, "Odd logon seen at 03:02")).toBeChecked();
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards).toEqual([]);
  expect(ids).toHaveLength(WORDS.length);
  expect(cardOnOther).toBeTruthy();
  expectNoneBut(pat, /POST|PUT .*\/steps\/.*\/cards -> 404/);
  lena.watcher.expectNone();
});

// ---- an investigation's Summary ----

test("an investigation's Summary lists the technical questions it works under each question and where each stands, follows a result and an answer, and each link opens the row marked Linked here with the cursor on it", async ({
  browser,
}) => {
  allow(360_000);
  const { team, mara, asked, pat } = await setUp(browser, "Summary worked team");
  const lowQuestion = `Which hosts did the actor reach after FS-02 (${team.name})?`;
  const low = await alsoAsk(mara, team, asked, { text: lowQuestion, level: "low" });
  const a = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  const other = await boardFor(pat, team, asked.id, `Odd logon on FS-02 (${team.name})`);
  await linkBoards(pat, team, low, [a.id]);
  const words = (n: number): string => `Technical question ${n} (${team.name})`;
  const rows = [];
  for (let n = 1; n <= 5; n++)
    rows.push(await addRow(pat, team, n < 5 ? asked.id : low, withQueries(words(n), [`query ${n}`], "todo")));
  await workRowIn(pat, team, rows[0]!.id, a.id);
  await workRowIn(pat, team, rows[1]!.id, a.id);
  await workRowIn(pat, team, rows[2]!.id, other.id); // another investigation works it
  // the fourth is worked by none; the fifth is under the second question
  await workRowIn(pat, team, rows[4]!.id, a.id);
  await openBoard(pat, TEAM_BOARD(team, a.id), a.title);
  await showSummary(pat.page);
  const section = planSection(pat.page);
  const page = pat.page;

  // each question has its own list, in the order the questions are worked: the first question's two, then the other's one
  const lists = section.getByRole("list", { name: /^Technical questions? worked here:$/ });
  await expect(lists).toHaveCount(2);
  const [first, second] = [lists.nth(0), lists.nth(1)];
  await expect(first.getByRole("listitem")).toHaveCount(2);
  await expect(first.getByRole("link", { name: words(1) })).toBeVisible();
  await expect(first.getByRole("link", { name: words(2) })).toBeVisible();
  await expect(first.getByRole("link", { name: words(3) })).toHaveCount(0);
  await expect(first.getByRole("link", { name: words(4) })).toHaveCount(0);
  await expect(second.getByRole("link", { name: words(5) })).toBeVisible();
  await expect(section.getByText("Technical questions worked here:")).toHaveCount(1);
  await expect(section.getByText("Technical question worked here:")).toHaveCount(1);
  const stands = (list: Locator, n: number): Locator => list.getByRole("listitem").filter({ hasText: words(n) });
  for (const [list, n] of [
    [first, 1],
    [first, 2],
    [second, 5],
  ] as const)
    await expect(stands(list, n)).toContainText("Open");

  // a result recorded on the plan, and one answered, show without a reload
  const one = (await worked(pat, team, asked.id, rows[0]!.id)).queries[0]!;
  const two = (await worked(pat, team, asked.id, rows[1]!.id)).queries[0]!;
  await record(pat, team, one.id, { outcome: "running" });
  await expect(stands(first, 1)).toContainText("In progress");
  await record(pat, team, two.id, { outcome: "cant", note: "No EDR on FS-02" });
  await expect(stands(first, 2)).toContainText("Blocked");
  await record(pat, team, one.id, { outcome: "found", note: "night.7z" });
  await answerRow(pat, team, rows[0]!.id, "Yes, one archive a night.");
  await expect(stands(first, 1)).toContainText("Answered");
  await answerRow(pat, team, rows[4]!.id, "No other hosts.");
  await expect(stands(second, 5)).toContainText("Answered");
  await expect(stands(first, 2)).toContainText("Blocked");

  // taken off the board, it leaves the list, and the other question's list goes with its last
  await workRowIn(pat, team, rows[4]!.id, null);
  await expect(section.getByRole("link", { name: words(5) })).toHaveCount(0);
  await expect(lists).toHaveCount(1);
  await workRowIn(pat, team, rows[4]!.id, a.id);
  await expect(lists).toHaveCount(2);

  // the link opens the question's investigation plan at that row, marked, with the cursor on its words
  await first.getByRole("link", { name: words(2) }).click();
  await expect(page).toHaveURL(new RegExp(`${HUNTER_AT(team, asked.id)}#${rows[1]!.id}$`));
  const there = rowOf(page, words(2));
  await expect(there.getByText("Linked here")).toBeVisible();
  await expect(there.locator(".plan-tech-text")).toBeFocused();
  await expect(page.getByText("Linked here")).toHaveCount(1);
  await expect(there.getByText("Blocked", { exact: true })).toBeVisible();
  await expect(workedLink(there)).toContainText(a.name);

  // and from the other question's: its own page, its own row
  await page.goBack();
  await expect(lists).toHaveCount(2);
  await second.getByRole("link", { name: words(5) }).click();
  await expect(page).toHaveURL(new RegExp(`${HUNTER_AT(team, low)}#${rows[4]!.id}$`));
  await expect(rowOf(page, words(5)).getByText("Linked here")).toBeVisible();
  await expect(rowOf(page, words(5)).locator(".plan-tech-text")).toBeFocused();
  await expect(page.getByRole("heading", { level: 1, name: lowQuestion })).toBeVisible();
  pat.watcher.expectNone();
});

// ---- what each reader sees ----

test("Management sees no investigation, no worked-in link, no cited cards and no count of them while it may not open the board, but reads In progress for a question whose queries are started; with the live view all of it, and nothing it can change", async ({
  browser,
}) => {
  allow(360_000);
  const { team, mara, asked, pat } = await setUp(browser, "Management worked team");
  const admin = await as(browser, "admin");
  const [req] = await requirements(mara, team);
  const underRequirement = `Which hosts did the actor reach after FS-02 (${team.name})?`;
  const second = await addQuestion(mara, team, { text: underRequirement, requirement_id: req!.id, level: "medium" });
  const a = await boardFor(pat, team, asked.id, `Beacon from WKS-OPS-11 (${team.name})`);
  await linkBoards(pat, team, second, [a.id]);
  const text = `Were archives written to FS-02 at night (${team.name})?`;
  const row = await addRow(pat, team, asked.id, withQueries(text, ["file_create host:FS-02 ext:7z"], "running"));
  await workRowIn(pat, team, row.id, a.id);
  const card = await postCard(pat, a.id, `night.7z written by svc_backup (${team.name})`);
  await citeCards(pat, team, (await worked(pat, team, asked.id, row.id)).queries[0]!.id, [card]);
  const requirementLine = mara.page
    .getByRole("list", { name: "Requirements" })
    .getByRole("button", { name: /^Requirement 1: / });

  await withManagementView(admin, async (view) => {
    // reviewed: no board has a report it relies on, so none is named, counted or opened; the started query still shows
    await view("reviewed");
    await openAt(mara, MANAGEMENT(team));
    await expect(question(mara.page, asked.words).getByText("In progress", { exact: true })).toBeVisible();
    await expect(requirementLine).toContainText("1 question still open");
    await expect(requirementLine).not.toContainText("investigation");
    await expect(requirementLine).not.toContainText("TTP report");
    await expect(mara.page.getByText(a.title)).toHaveCount(0);
    await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
    const panel = mara.page.getByRole("region", { name: "Investigations" });
    await expect(panel).toContainText("None to show. A question can be answered without an investigation.");
    await expect(panel.locator(".badge")).toHaveCount(0);
    await expect(panel.getByRole("button")).toHaveCount(0);
    const there = rowOf(mara.page, text);
    await expect(there.getByText("In progress", { exact: true })).toBeVisible();
    await expect(there.getByRole("link")).toHaveCount(0);
    await expect(there.getByRole("button")).toHaveCount(0);
    await expect(mara.page.getByText(`#${a.number}`)).toHaveCount(0);
    for (const url of [`/plan/questions/${asked.id}/rows`, "/plan/list"]) {
      const body = JSON.stringify(await (await mara.page.request.get(`/v1/workspaces/${team.id}${url}`)).json());
      for (const hidden of [a.id, a.title, card, "night.7z written"])
        expect(body, `${url} names ${hidden}`).not.toContain(hidden);
    }

    // live: the board may be opened, so it is named, counted and linked; it is read, and nothing offers to change it
    await view("live");
    await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
    const live = mara.page.getByRole("region", { name: "Investigations" });
    await expect(live.getByRole("link", { name: a.name })).toBeVisible();
    await expect(live.locator(".badge")).toHaveText("1");
    await expect(live.getByRole("button")).toHaveCount(0);
    const read = rowOf(mara.page, text);
    await expect(workedLink(read)).toHaveAttribute("href", BOARD_PATH.management(team, a.id));
    await expect(citedLink(read, a)).toHaveText(`1 card on #${a.number}`);
    await expect(read.getByRole("button")).toHaveCount(0);
    await openAt(mara, MANAGEMENT(team));
    await expect(requirementLine).toContainText("1 question still open · 1 investigation");
    await expect(question(mara.page, asked.words).getByText("In progress", { exact: true })).toBeVisible();
    await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
    await citedLink(rowOf(mara.page, text), a).click();
    await expect(mara.page).toHaveURL(new RegExp(`${BOARD_PATH.management(team, a.id)}$`));
    await expect(mara.page.getByRole("heading", { name: a.title, exact: true }).first()).toBeVisible();
  });
  for (const who of [mara, pat, admin]) who.watcher.expectNone();
});

test("the Intel cell works a technical question's investigation and cited cards from its own console, and the board's Summary there leads back to the row", async ({
  browser,
}) => {
  allow(360_000);
  const { team, asked, pat } = await setUp(browser, "Intel worked team");
  const a = await looseBoard(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  const b = await looseBoard(pat, team, `Odd logon on FS-02 (${team.name})`);
  const text = `Were archives written to FS-02 at night (${team.name})?`;
  const row = await addRow(pat, team, asked.id, withQueries(text, ["file_create host:FS-02 ext:7z"]));
  const card = await postCard(pat, a.id, `night.7z written by svc_backup (${team.name})`);
  const ian = await as(browser, "ian");
  await openQuestionAt(ian, INTEL_AT(team, asked.id));
  const page = ian.page;
  const mine = rowOf(page, text);

  // the panel lets it link, but not start; the row's menu says the same
  const panel = page.getByRole("region", { name: "Investigations" });
  await expect(panel.getByRole("button", { name: "Link an investigation" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Start an investigation" })).toHaveCount(0);
  await whereButton(mine).click();
  await expect(placeItem(page, "Link an investigation")).toBeVisible();
  await expect(placeItem(page, "Start an investigation")).toHaveCount(0);
  await placeItem(page, "Link an investigation").click();
  const dialog = boardsDialog(page);
  await item(dialog, a.name).check();
  await item(dialog, b.name).check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await toastSays(page, "Links saved");

  // says where it is worked, and cites a card
  await chooseWhere(page, mine, atBoard(a));
  await toastSays(page, `Worked in #${a.number}`);
  await expect(workedLink(mine)).toHaveAttribute("href", BOARD_PATH.intel(team, a.id));
  await citeButton(stepOf(mine, "file_create")).click();
  await cardItem(citeDialog(page), "night.7z written").check();
  await clickForToast(saveCited(citeDialog(page)), page, "Cited cards saved");
  await expect(citedLink(mine, a)).toHaveAttribute("href", BOARD_PATH.intel(team, a.id));
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards).toEqual([card]);

  // moving it asks first, as for the team; then it is taken out
  await chooseWhere(page, mine, atBoard(b));
  await leavingDialog(page, a)
    .getByRole("button", { name: `Work it in #${b.number}` })
    .click();
  await toastSays(page, `Worked in #${b.number}`);
  expect((await worked(pat, team, asked.id, row.id)).queries[0]!.cards).toEqual([]);

  // the board's page in its console: the Summary lists the row, and the link opens it on the plan, marked
  await workedLink(mine).click();
  await expect(page).toHaveURL(new RegExp(`${BOARD_PATH.intel(team, b.id)}$`));
  await expect(page.getByText(`#${b.number} ${b.title}`).first()).toBeVisible();
  await showSummary(page);
  await planSection(page)
    .getByRole("list", { name: "Technical question worked here:" })
    .getByRole("link", { name: text })
    .click();
  await expect(page).toHaveURL(new RegExp(`${INTEL_AT(team, asked.id)}#${row.id}$`));
  await expect(rowOf(page, text).getByText("Linked here")).toBeVisible();
  await expect(rowOf(page, text).locator(".plan-tech-text")).toBeFocused();
  for (const who of [ian, pat]) who.watcher.expectNone();
});
