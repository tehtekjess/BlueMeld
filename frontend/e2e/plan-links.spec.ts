// The links between a team's questions and its investigations (SPEC 2.21): a hunter starts one from a question and the
// board and the plan name each other, live for the Intel cell; boards linked from the plan's list, a question's menu and
// a board's Summary, two people changing one question's links at once keeping both; closing a board asks which questions
// it served and merging moves its links; what Management sees under its view setting; the roles that see none of it; and
// the link dialogs by keyboard. The layout and accessibility are in plan-links-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Locator, Page } from "@playwright/test";
import { test, expect, allow, settle } from "./fixtures";
import {
  as,
  asMember,
  clickForToast,
  menuItem,
  newTeam,
  openAt,
  openMenu,
  pickFromMenu,
  type Person,
  type RunTeam,
} from "./plan-kit";
import {
  HUNTER,
  INTEL,
  MANAGEMENT,
  TEAM_BOARD,
  boardsDialog,
  closeAll,
  closeDialog,
  item,
  executor,
  linkBoards,
  linkQuestions,
  named,
  newBoardNumbered,
  openBoard,
  planOf,
  planSection,
  questionsDialog,
  questionsUnder,
  row,
  servedBy,
  showSummary,
  unlinkedList,
  withManagementView,
  workedIn,
  workedLine,
  words,
} from "./plan-links-kit";

test.afterEach(closeAll);

/** A board of the team's as `who` opens it, with the number the plan names it by. */
async function board(who: Person, team: RunTeam, title: string) {
  const made = await newBoardNumbered(who, team, title);
  return { ...made, title, name: named({ number: made.number, title }) };
}

/** Choose Save in a link dialog, and wait for its toast. */
async function save(page: Page, dialog = page.getByRole("dialog")): Promise<void> {
  await clickForToast(dialog.getByRole("button", { name: "Save", exact: true }), page, "Links saved");
  await expect(dialog).toBeHidden();
}

// ---- from a question to an investigation ----

test("a hunter starts an investigation from a question: the dialog is filled in, the board names the question, and the plan and the Intel cell say it is in progress", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Start team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 2);
  const text = words(1, team);
  const other = words(2, team);
  const under = `The actor staged finance documents on FS-01 (${team.name})`;

  // Ian, of the Intel cell, has the plan open: he may link boards to the question, and starts none
  const ian = await as(browser, "ian");
  await openAt(ian, INTEL(team));
  const iansRow = row(ian.page, text);
  await expect(iansRow.getByText("Open", { exact: true })).toBeVisible();
  await openMenu(iansRow);
  await expect(menuItem(ian.page, "Link an investigation")).toBeVisible();
  await expect(menuItem(ian.page, "Start an investigation")).toHaveCount(0);
  await ian.page.keyboard.press("Escape");

  // Pat starts one from the question's menu
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const patsRow = row(pat.page, text);
  await pickFromMenu(patsRow, "Start an investigation");
  const create = pat.page.getByRole("dialog", { name: "New investigation" });
  await expect(create.getByRole("textbox", { name: "Title" })).toHaveValue(text);
  await expect(create.getByRole("tab", { name: "From a hypothesis" })).toHaveAttribute("aria-selected", "true");
  await expect(create.getByRole("textbox", { name: "Hypothesis" })).toHaveValue(under);
  const serves = create.getByRole("combobox", { name: "The question on the plan it serves (optional)" });
  await expect(serves).toHaveValue(ids[0]!);
  await expect(serves.locator("option:checked")).toHaveText(text);
  await create.getByRole("button", { name: /^Create( anyway)?$/ }).click();
  await pat.page.waitForURL(/\/app\/w\/[^/]+\/i\/inv_/);
  await expect(pat.page.getByRole("heading", { name: text, exact: true }).first()).toBeVisible();

  // the board's line names the question, and leads to its page
  const line = pat.page.locator(".plan-board-line");
  await expect(line.getByText("Plan question:")).toBeVisible();
  await line.getByRole("link", { name: text }).click();
  await pat.page.waitForURL(new RegExp(`/app/w/${team.id}/plan/${ids[0]}$`));
  await expect(pat.page.getByRole("heading", { level: 1, name: text })).toBeVisible();

  // the plan says what works it, and the other question is left alone
  await openAt(pat, HUNTER(team));
  const [made] = (await planOf(pat, team)).questions.find((q) => q.id === ids[0])!.investigations;
  const name = named(made!);
  await expect(patsRow.getByText("In progress", { exact: true })).toBeVisible();
  await expect(workedLine(pat.page, text).getByRole("link", { name })).toBeVisible();
  await expect(row(pat.page, other).getByText("Open", { exact: true })).toBeVisible();
  await expect(row(pat.page, other).getByText("In progress")).toHaveCount(0);

  // Ian's plan changed without a reload: the same status, the board by name, and Link, not Start
  await expect(iansRow.getByText("In progress", { exact: true })).toBeVisible();
  await expect(workedLine(ian.page, text).getByRole("link", { name })).toBeVisible();
  await expect(row(ian.page, other).getByText("Open", { exact: true })).toBeVisible();
  await openMenu(iansRow);
  await expect(menuItem(ian.page, "Link an investigation")).toBeVisible();
  await expect(menuItem(ian.page, "Start an investigation")).toHaveCount(0);
  await ian.page.keyboard.press("Escape");

  // he reads the board from there: its line names the question, and its Summary's Plan section lists it
  await workedLine(ian.page, text).getByRole("link", { name }).click();
  await ian.page.waitForURL(new RegExp(`/intel/b/${made!.id}$`));
  await expect(ian.page.locator(".plan-board-line").getByRole("link", { name: text })).toBeVisible();
  await showSummary(ian.page);
  await expect(planSection(ian.page).getByRole("link", { name: text })).toBeVisible();
  await expect(planSection(ian.page).getByRole("button", { name: "Link a question" })).toBeVisible();

  expect(await servedBy(pat, made!.id)).toEqual([ids[0]]);
  for (const who of [pat, ian, mara]) who.watcher.expectNone();
});

// ---- linking the ones that exist ----

test("a board that serves no question is linked to one from the plan's list, which then leaves it", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "List team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 3);
  const pat = await asMember(browser, team, "pat");
  const first = await board(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  const second = await board(pat, team, `Odd logon on FS-02 (${team.name})`);
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const unlinked = unlinkedList(page);

  await expect(unlinked.getByRole("heading", { name: "Investigations not linked to a question" })).toBeVisible();
  await expect(unlinked.locator(".badge")).toHaveText("2");
  await expect(unlinked.getByRole("link", { name: first.name })).toBeVisible();
  await expect(unlinked.getByRole("link", { name: second.name })).toBeVisible();

  // the first one is linked to two questions; nothing is sent until something is ticked
  await unlinked
    .getByRole("listitem")
    .filter({ hasText: first.name })
    .getByRole("button", { name: "Link to a question" })
    .click();
  const dialog = questionsDialog(page);
  await expect(dialog.getByText(first.name)).toBeVisible();
  await expect(dialog.getByText("None chosen")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await item(dialog, words(1, team)).check();
  await item(dialog, words(3, team)).check();
  await expect(dialog.getByText("2 of 3 chosen")).toBeVisible();
  await save(page, dialog);

  // it leaves the list, the other stays, and the questions name it
  await expect(unlinked.getByRole("link", { name: first.name })).toHaveCount(0);
  await expect(unlinked.getByRole("link", { name: second.name })).toBeVisible();
  await expect(unlinked.locator(".badge")).toHaveText("1");
  for (const n of [1, 3]) {
    await expect(workedLine(page, words(n, team)).getByRole("link", { name: first.name })).toBeVisible();
    await expect(row(page, words(n, team)).getByText("In progress", { exact: true })).toBeVisible();
  }
  await expect(row(page, words(2, team)).getByText("Open", { exact: true })).toBeVisible();
  expect((await servedBy(pat, first.id)).sort()).toEqual([ids[0]!, ids[2]!].sort());

  // linking the last one takes the list away
  await unlinked.getByRole("button", { name: "Link to a question" }).click();
  await item(dialog, words(2, team)).check();
  await save(page, dialog);
  await expect(unlinked).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Investigations not linked to a question" })).toHaveCount(0);
  expect(await workedIn(pat, team, ids[1]!)).toEqual([second.id]);
  pat.watcher.expectNone();
});

test("a question's menu links boards to it: ticks and unticks, and only what changed is sent", async ({ browser }) => {
  allow(240_000);
  const team = await newTeam(browser, "Menu team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 1);
  const text = words(1, team);
  const pat = await asMember(browser, team, "pat");
  const [a, b, c, d] = [
    await board(pat, team, `Alpha board (${team.name})`),
    await board(pat, team, `Bravo board (${team.name})`),
    await board(pat, team, `Charlie board (${team.name})`),
    await board(pat, team, `Delta board (${team.name})`),
  ] as const;
  await linkBoards(pat, team, ids[0]!, [a.id, b.id]);
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const patsRow = row(page, text);
  await expect(workedLine(page, text).getByRole("link")).toHaveCount(2);

  await pickFromMenu(patsRow, "Link an investigation");
  const dialog = boardsDialog(page);
  await expect(dialog.getByText(text)).toBeVisible();
  await expect(item(dialog, a.name)).toBeChecked();
  await expect(item(dialog, b.name)).toBeChecked();
  await expect(item(dialog, c.name)).not.toBeChecked();
  await expect(dialog.getByText("2 of 4 chosen")).toBeVisible();
  const saveButton = dialog.getByRole("button", { name: "Save", exact: true });
  await expect(saveButton).toBeDisabled();

  // a tick taken back is no change
  await item(dialog, c.name).check();
  await expect(saveButton).toBeEnabled();
  await item(dialog, c.name).uncheck();
  await expect(saveButton).toBeDisabled();

  // Charlie ticked, Alpha unticked; Bravo and Delta are left as they are
  await item(dialog, c.name).check();
  await item(dialog, a.name).uncheck();
  const sent = page.waitForRequest(
    (r) => r.method() === "PUT" && r.url().endsWith(`/plan/questions/${ids[0]}/investigations`),
  );
  await save(page, dialog);
  expect((await sent).postDataJSON()).toEqual({ add: [c.id], remove: [a.id] });
  await expect(patsRow.getByRole("button", { name: "More actions" })).toBeFocused();
  const line = workedLine(page, text);
  await expect(line.getByRole("link", { name: c.name })).toBeVisible();
  await expect(line.getByRole("link", { name: b.name })).toBeVisible();
  await expect(line.getByRole("link", { name: a.name })).toHaveCount(0);
  expect((await workedIn(pat, team, ids[0]!)).sort()).toEqual([b.id, c.id].sort());
  // Alpha serves nothing now, and is in the list of boards without a question; Delta was never linked
  await expect(unlinkedList(page).getByRole("link", { name: a.name })).toBeVisible();
  await expect(unlinkedList(page).getByRole("link", { name: d.name })).toBeVisible();
  pat.watcher.expectNone();
});

test("a board's Summary links the board to questions and unlinks it again", async ({ browser }) => {
  allow(240_000);
  const team = await newTeam(browser, "Summary team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 3);
  const pat = await asMember(browser, team, "pat");
  const mine = await board(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  await openBoard(pat, TEAM_BOARD(team, mine.id), mine.title);
  const page = pat.page;
  await showSummary(page);
  const section = planSection(page);

  await expect(
    section.getByText("This investigation serves no question on the plan yet. Link the ones it helps answer."),
  ).toBeVisible();
  await expect(page.locator(".plan-board-line")).toHaveCount(0);
  await section.getByRole("button", { name: "Link a question" }).click();
  const dialog = questionsDialog(page);
  await expect(dialog.getByText(mine.name)).toBeVisible();
  await item(dialog, words(1, team)).check();
  await item(dialog, words(2, team)).check();
  await save(page, dialog);

  // the section lists both with what each sits under, the line under the header names the first, and the count shows
  await expect(section.getByRole("listitem")).toHaveCount(2);
  await expect(section.getByRole("link", { name: words(1, team) })).toBeVisible();
  await expect(
    section.getByText(`Plan hypothesis: The actor staged finance documents on FS-01 (${team.name})`).first(),
  ).toBeVisible();
  await expect(section.locator(".badge").first()).toHaveText("2");
  const line = page.locator(".plan-board-line");
  await expect(line.getByText("Plan questions:")).toBeVisible();
  await expect(line.getByRole("button", { name: "and 1 more" })).toBeVisible();
  expect((await servedBy(pat, mine.id)).sort()).toEqual([ids[0]!, ids[1]!].sort());

  // Unlink takes one away at once, with a toast, and the line follows
  const gone = section.getByRole("listitem").filter({ hasText: words(1, team) });
  await clickForToast(gone.getByRole("button", { name: "Unlink the question" }), page, "Question unlinked");
  await expect(section.getByRole("listitem")).toHaveCount(1);
  await expect(section.getByRole("link", { name: words(1, team) })).toHaveCount(0);
  await expect(line.getByText("Plan question:")).toBeVisible();
  await expect(line.getByRole("link", { name: words(2, team) })).toBeVisible();
  expect(await servedBy(pat, mine.id)).toEqual([ids[1]]);

  // the plan, in Lena's browser, has both changes without a reload
  const lena = await asMember(browser, team, "lena");
  await openAt(lena, HUNTER(team));
  await expect(row(lena.page, words(2, team)).getByText("In progress", { exact: true })).toBeVisible();
  await expect(row(lena.page, words(1, team)).getByText("Open", { exact: true })).toBeVisible();
  pat.watcher.expectNone();
});

test("two people changing one question's links at once keep both changes", async ({ browser }) => {
  allow(240_000);
  const team = await newTeam(browser, "Together team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 1);
  const text = words(1, team);
  const pat = await asMember(browser, team, "pat");
  const lena = await asMember(browser, team, "lena");
  const [x, y, z] = [
    await board(pat, team, `Xray board (${team.name})`),
    await board(pat, team, `Yankee board (${team.name})`),
    await board(pat, team, `Zulu board (${team.name})`),
  ] as const;
  await linkBoards(pat, team, ids[0]!, [x.id]);
  for (const who of [pat, lena]) await openAt(who, HUNTER(team));

  // both have the dialog open, with Xray ticked
  const dialogs = [] as ReturnType<typeof boardsDialog>[];
  for (const who of [pat, lena]) {
    await pickFromMenu(row(who.page, text), "Link an investigation");
    const dialog = boardsDialog(who.page);
    await expect(item(dialog, x.name)).toBeChecked();
    dialogs.push(dialog);
  }
  const [patsDialog, lenasDialog] = dialogs as [(typeof dialogs)[0], (typeof dialogs)[0]];

  // Pat links Yankee; Lena takes Xray away and links Zulu, meanwhile
  await item(patsDialog, y.name).check();
  await item(lenasDialog, x.name).uncheck();
  await item(lenasDialog, z.name).check();
  await save(pat.page, patsDialog);
  // what Pat did shows in Lena's list while what she ticked stays
  await expect(item(lenasDialog, y.name)).toBeChecked();
  await expect(item(lenasDialog, x.name)).not.toBeChecked();
  await expect(item(lenasDialog, z.name)).toBeChecked();
  await save(lena.page, lenasDialog);

  expect((await workedIn(pat, team, ids[0]!)).sort()).toEqual([y.id, z.id].sort());
  expect(await servedBy(pat, x.id)).toEqual([]);
  for (const who of [pat, lena]) {
    const line = workedLine(who.page, text);
    await expect(line.getByRole("link", { name: y.name })).toBeVisible();
    await expect(line.getByRole("link", { name: z.name })).toBeVisible();
    await expect(line.getByRole("link", { name: x.name })).toHaveCount(0);
    who.watcher.expectNone();
  }
});

// ---- closing and merging ----

/** The board's "More" menu, and its item `name`. */
async function fromBoardMenu(page: Page, title: string, name: string): Promise<void> {
  const header = page.locator("header").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await header.getByRole("button", { name: "More", exact: true }).click();
  await page.locator(".menu").getByRole("button", { name }).click();
}

test("closing a board asks which questions it served: passed over its links stay, and one ticked and one unticked change", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Closing team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 3);
  const pat = await asMember(browser, team, "pat");
  const lena = await asMember(browser, team, "lena");
  const stays = await board(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  const moves = await board(pat, team, `Odd logon on FS-02 (${team.name})`);
  await linkQuestions(pat, stays.id, [ids[0]!]);
  await linkQuestions(pat, moves.id, [ids[0]!, ids[1]!]);
  await openAt(pat, HUNTER(team));
  await expect(row(pat.page, words(1, team)).getByText("In progress", { exact: true })).toBeVisible();
  await expect(row(pat.page, words(2, team)).getByText("In progress", { exact: true })).toBeVisible();

  // Lena closes the first and passes over the question: its links stay
  await openBoard(lena, TEAM_BOARD(team, stays.id), stays.title);
  await fromBoardMenu(lena.page, stays.title, "Close");
  const dialog = closeDialog(lena.page);
  await expect(
    dialog.getByRole("group", { name: "Which questions on the plan did it serve? (optional)" }),
  ).toBeVisible();
  await expect(item(dialog, words(1, team))).toBeChecked();
  await expect(item(dialog, words(2, team))).not.toBeChecked();
  await expect(item(dialog, words(3, team))).not.toBeChecked();
  await expect(dialog.getByText("This links it to them, and answers none of them.")).toBeVisible();
  await dialog.locator(".modal-foot").getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(lena.page.getByText("Closed").first()).toBeVisible();
  expect(await servedBy(lena, stays.id)).toEqual([ids[0]]);

  // the question shows the closed board; Question 1 is still worked by the second, so it still reads In progress
  await expect(workedLine(pat.page, words(1, team)).getByRole("link", { name: stays.name })).toBeVisible();
  await expect(row(pat.page, words(1, team)).getByText("Closed")).toBeVisible();
  await expect(row(pat.page, words(1, team)).getByText("In progress", { exact: true })).toBeVisible();

  // Lena closes the second with Question 1 unticked and Question 3 ticked
  await openBoard(lena, TEAM_BOARD(team, moves.id), moves.title);
  await fromBoardMenu(lena.page, moves.title, "Close");
  await expect(item(dialog, words(1, team))).toBeChecked();
  await expect(item(dialog, words(2, team))).toBeChecked();
  await item(dialog, words(1, team)).uncheck();
  await item(dialog, words(3, team)).check();
  await dialog.getByRole("textbox").fill("Nothing more to find.");
  await dialog.locator(".modal-foot").getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect((await servedBy(lena, moves.id)).sort()).toEqual([ids[1]!, ids[2]!].sort());
  expect(await servedBy(lena, stays.id)).toEqual([ids[0]]);

  // the plan: Question 1 names only the first board, closed, and is no longer in progress; the other two name the
  // second, closed, and are not in progress either
  const plan = pat.page;
  await expect(row(plan, words(1, team)).getByText("In progress")).toHaveCount(0);
  await expect(row(plan, words(1, team)).getByText("Open", { exact: true })).toBeVisible();
  await expect(workedLine(plan, words(1, team)).getByRole("link", { name: moves.name })).toHaveCount(0);
  await expect(workedLine(plan, words(1, team)).getByRole("link", { name: stays.name })).toBeVisible();
  for (const n of [2, 3]) {
    await expect(workedLine(plan, words(n, team)).getByRole("link", { name: moves.name })).toBeVisible();
    await expect(row(plan, words(n, team)).getByText("Closed")).toBeVisible();
    await expect(row(plan, words(n, team)).getByText("In progress")).toHaveCount(0);
  }
  for (const who of [pat, lena]) who.watcher.expectNone();
});

test("merging a board moves its links to the one that survives, without doubling one", async ({ browser }) => {
  allow(240_000);
  const team = await newTeam(browser, "Merging team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 3);
  const pat = await asMember(browser, team, "pat");
  const lena = await asMember(browser, team, "lena");
  const dup = await board(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  const kept = await board(pat, team, `Beacon seen on WKS-OPS-12 (${team.name})`);
  await linkQuestions(pat, dup.id, [ids[0]!, ids[1]!]);
  await linkQuestions(pat, kept.id, [ids[1]!, ids[2]!]);
  await openAt(pat, HUNTER(team));
  await expect(workedLine(pat.page, words(1, team)).getByRole("link", { name: dup.name })).toBeVisible();

  await lena.send("POST", `/investigations/${dup.id}/merge`, { into_id: kept.id });

  // without a reload: Question 1 names the survivor, Question 2 names it once, and nobody names the merged board
  for (const n of [1, 2, 3]) {
    const line = workedLine(pat.page, words(n, team));
    await expect(line.getByRole("link", { name: kept.name })).toHaveCount(1);
    await expect(line.getByRole("link", { name: dup.name })).toHaveCount(0);
    await expect(row(pat.page, words(n, team)).getByText("In progress", { exact: true })).toBeVisible();
  }
  expect((await servedBy(pat, kept.id)).sort()).toEqual([...ids].sort());
  expect(await servedBy(pat, dup.id)).toEqual([]);
  expect((await planOf(pat, team)).unlinked).toEqual([]);

  // the merged board is not offered to link again
  await pickFromMenu(row(pat.page, words(1, team)), "Link an investigation");
  const dialog = boardsDialog(pat.page);
  await expect(item(dialog, kept.name)).toBeChecked();
  await expect(item(dialog, dup.name)).toHaveCount(0);
  pat.watcher.expectNone();
});

// ---- what Management sees ----

test("Management sees only the boards its view setting lets it open, and is shown no sign of the others", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Management team");
  const mara = await as(browser, "mara");
  const admin = await as(browser, "admin");
  const { ids } = await questionsUnder(mara, team, 2);
  const pat = await asMember(browser, team, "pat");
  const working = await board(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  const loose = await board(pat, team, `Odd logon on FS-02 (${team.name})`);
  await linkBoards(pat, team, ids[0]!, [working.id]);
  const text = words(1, team);

  await withManagementView(admin, async (view) => {
    // reviewed: no board has a report it relies on, so there is nothing to name, count or say is in progress
    await view("reviewed");
    await openAt(mara, MANAGEMENT(team));
    const page = mara.page;
    await expect(row(page, text).getByText("Open", { exact: true })).toBeVisible();
    for (const name of [working.title, loose.title, working.name]) await expect(page.getByText(name)).toHaveCount(0);
    await expect(page.getByText("In progress")).toHaveCount(0);
    await expect(unlinkedList(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /not linked to a question/ })).toHaveCount(0);
    await expect(row(page, text).getByText(/Investigations?:/)).toHaveCount(0);
    const body = JSON.stringify(await (await page.request.get(`/v1/workspaces/${team.id}/plan/list`)).json());
    for (const hidden of [working.id, loose.id, working.title, loose.title]) expect(body).not.toContain(hidden);

    // live: all of it is shown, and nothing offers to change a link
    await view("live");
    await openAt(mara, MANAGEMENT(team));
    await expect(row(page, text).getByText("In progress", { exact: true })).toBeVisible();
    await expect(workedLine(page, text).getByRole("link", { name: working.name })).toBeVisible();
    const unlinked = unlinkedList(page);
    await expect(unlinked.getByRole("link", { name: loose.name })).toBeVisible();
    await expect(unlinked.getByRole("link", { name: working.name })).toHaveCount(0);
    await expect(unlinked.locator(".badge")).toHaveText("1");
    await expect(unlinked.getByRole("button", { name: "Link to a question" })).toHaveCount(0);
    await openMenu(row(page, text));
    await expect(menuItem(page, "Link an investigation")).toHaveCount(0);
    await expect(menuItem(page, "Start an investigation")).toHaveCount(0);
    await page.keyboard.press("Escape");
  });
  for (const who of [mara, pat, admin]) who.watcher.expectNone();
});

// ---- the roles that see none of it ----

test("Gold and an executor open a board linked to a question and see no line about the plan, no Plan section, and no failed request", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Roles team");
  const mara = await as(browser, "mara");
  const admin = await as(browser, "admin");
  const { ids } = await questionsUnder(mara, team, 1);
  const pat = await asMember(browser, team, "pat");
  const mine = await board(pat, team, `Beacon from WKS-OPS-11 (${team.name})`);
  await linkQuestions(pat, mine.id, [ids[0]!]);
  // Gold reads the board for a question put to it; an executor, for a task approved for its group
  await pat.send("POST", `/investigations/${mine.id}/assistance-requests`, {
    platform: "CrowdStrike",
    question: `How do I pull the process tree for WKS-OPS-11? (${team.name})`,
  });
  const ar = await pat.send<{ id: string }>("POST", `/investigations/${mine.id}/action-requests`, {
    action_key: "block_ip_firewall",
    target: "198.51.100.99",
    justification: `Contain the beacon (${team.name})`,
  });
  const ivy = await as(browser, "ivy");
  await ivy.send("POST", `/action-requests/${ar.id}/endorse`, {});
  await mara.send("POST", `/action-requests/${ar.id}/approve`, {});

  const xena = await executor(browser, admin);
  const gus = await as(browser, "gus");
  for (const [who, label] of [
    [gus, "Gold"],
    [xena, "an executor"],
  ] as const) {
    await who.page.goto(`/gold/b/${mine.id}`);
    await settle(who.page, who.watcher);
    await expect(who.page.getByRole("heading", { name: mine.title, exact: true }).first(), label).toBeVisible();
    await expect(who.page.locator(".plan-board-line"), label).toHaveCount(0);
    await expect(who.page.getByText("Plan question"), label).toHaveCount(0);
    await expect(who.page.getByText(words(1, team)), label).toHaveCount(0);
    await expect(who.page.locator("#board-plan"), label).toHaveCount(0);
    await expect(who.page.getByRole("heading", { name: "Plan", exact: true }), label).toHaveCount(0);
    who.watcher.expectNone();
  }
});

// ---- the keyboard ----

/** Tab until `target` has the focus, in at most a few presses: a dialog whose list loads after it opens keeps the focus
 * on its frame, and the first stops are its own buttons. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  const FEW = 4;
  for (let i = 0; i < FEW; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("the link dialogs open, filter, tick, save and close by keyboard, the focus going back where it was", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Keys team");
  const mara = await as(browser, "mara");
  const { ids } = await questionsUnder(mara, team, 2);
  const text = words(1, team);
  const pat = await asMember(browser, team, "pat");
  const boards = [];
  for (let i = 1; i <= 9; i++) boards.push(await board(pat, team, `Board ${i}: beacon from host ${i} (${team.name})`));
  await openAt(pat, HUNTER(team));
  const page = pat.page;

  // the question's menu, by keyboard: Enter opens it, Tab walks it, Enter picks
  const opener = row(page, text).getByRole("button", { name: "More actions" });
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  await page.keyboard.press("Enter");
  const start = menuItem(page, "Start an investigation");
  await expect(start).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(start).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menuItem(page, "Link an investigation")).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = boardsDialog(page);
  await expect(dialog).toBeVisible();

  // a long list has a filter, which has the focus; Escape empties it, and then closes the dialog
  const find = dialog.getByRole("searchbox", { name: "Find an investigation" });
  await expect(find).toBeVisible();
  await tabTo(page, find);
  await page.keyboard.type("Board 7");
  await expect(dialog.getByText("1 of 9 shown")).toBeVisible();
  await expect(item(dialog, /Board 7:/)).toBeVisible();
  await expect(item(dialog, /Board 2:/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(find).toHaveValue("");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  // again: filter, tick the one found with Space, save with Enter on its button
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await tabTo(page, find);
  await page.keyboard.type("Board 7");
  await page.keyboard.press("Tab");
  const found = item(dialog, /Board 7:/);
  await expect(found).toBeFocused();
  await page.keyboard.press("Space");
  await expect(found).toBeChecked();
  await expect(dialog.getByText("1 of 9 chosen")).toBeVisible();
  const saveButton = dialog.getByRole("button", { name: "Save", exact: true });
  await saveButton.focus();
  const toast = page.locator(".toasts .toast").filter({ hasText: "Links saved" }).first();
  await Promise.all([toast.waitFor(), page.keyboard.press("Enter")]);
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(await workedIn(pat, team, ids[0]!)).toEqual([boards[6]!.id]);

  // the other side: a board's Summary, its button and Escape
  await openBoard(pat, TEAM_BOARD(team, boards[0]!.id), boards[0]!.title);
  await showSummary(page);
  const link = planSection(page).getByRole("button", { name: "Link a question" });
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  await page.keyboard.press("Enter");
  const questions = questionsDialog(page);
  await expect(questions).toBeVisible();
  await tabTo(page, item(questions, text));
  await page.keyboard.press("Space");
  await expect(item(questions, text)).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(questions).toBeHidden();
  await expect(link).toBeFocused();
  expect(await servedBy(pat, boards[0]!.id)).toEqual([]); // closed without saving
  pat.watcher.expectNone();
});
