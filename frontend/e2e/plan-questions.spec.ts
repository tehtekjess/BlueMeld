// The questions on a team's plan (SPEC 2.21): a hunter suggests one, Management approves it, the team's lead gives it an
// owner and a priority, the Intel cell answers it, the hunter says it is not actually answered, and it is answered
// again; a change that moves one under a requirement; one removed for good, and a hypothesis that can't be removed
// while questions sit under it. Also the order they are worked in (Move up and Move down), the keyboard, two people on
// one plan live, and what waits for approval. The layout and accessibility are in plan-questions-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import { test, expect, allow, slowdown } from "./fixtures";
import {
  addHypothesis,
  addMenu,
  addQuestion,
  arrange,
  as,
  asMember,
  chooseFromAdd,
  clickForToast,
  closeOpened,
  hypothesis,
  list,
  menuItem,
  newTeam,
  openAt,
  openMenu,
  orderIn,
  pickFromMenu,
  pressForToast,
  question,
  questionsOf,
  requirements,
  showAnswered,
  type Person,
  type RunTeam,
} from "./plan-kit";
import type { Page } from "@playwright/test";

test.afterEach(closeOpened);

/** How long a move is held back, where a test needs the next press to come before its answer. */
const MOVE_DELAY_MS = 600;

const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;
const INTEL = (team: RunTeam): string => `/intel/plan/${team.id}`;

/** The group of the plan by priority that is named `level`. */
function level(page: Page, name: "High" | "Medium" | "Low") {
  return list(page).getByRole("region", { name, exact: true });
}

// ---- the task ----

test("a hunter suggests a question, Management approves it, the lead gives it an owner and a priority, the Intel cell answers it, the hunter says it is not actually answered, and the Intel cell answers again", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Question team");
  const mara = await as(browser, "mara");
  const under = `The actor staged finance documents on FS-01 (${team.name})`;
  await addHypothesis(mara, team, { tactic: "collection", text: under });
  const words = `Which finance folders were read before the archive was built (${team.name})?`;

  // Pat suggests it, under the hypothesis, at a high priority
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  await chooseFromAdd(pat.page, false, "Suggest a question");
  const suggest = pat.page.getByRole("dialog", { name: "Suggest a question" });
  await suggest.getByRole("textbox", { name: "What the team needs to find out" }).fill(words);
  await suggest.getByRole("tab", { name: "High" }).click();
  await suggest.getByRole("radio", { name: under }).check();
  await expect(suggest.getByText("approves it before it joins the plan")).toBeVisible();
  await clickForToast(
    suggest.getByRole("button", { name: "Send for approval" }),
    pat.page,
    "Question sent for approval",
  );
  const patsRow = question(pat.page, words);
  await expect(hypothesis(pat.page, under).getByRole("listitem").filter({ hasText: words })).toBeVisible();
  await expect(patsRow.getByText("Waiting for approval")).toBeVisible();
  await expect(patsRow.getByText("High", { exact: true })).toBeVisible();
  await expect(patsRow.getByRole("button", { name: "Withdraw" })).toBeVisible();
  await expect(patsRow.getByRole("button", { name: "Approve" })).toHaveCount(0); // a hunter doesn't decide

  // Mara sees the team marked as waiting, and approves it
  await openAt(mara, MANAGEMENT(team));
  const picker = mara.page.getByRole("combobox", { name: "Blue team" });
  await expect(picker.getByRole("option", { name: `${team.name} · change waiting`, exact: true })).toHaveCount(1);
  const maras = question(mara.page, words);
  await expect(maras.getByText("Waiting for approval")).toBeVisible();
  await clickForToast(
    maras.getByRole("button", { name: "Approve" }),
    mara.page,
    "Question approved: it is on the plan",
  );
  await expect(maras.getByText("Waiting for approval")).toHaveCount(0);
  await expect(maras.getByText("Open", { exact: true })).toBeVisible();
  await expect(maras.getByText("Nobody")).toBeVisible();
  await expect(picker.getByRole("option", { name: team.name, exact: true })).toHaveCount(1); // no longer marked

  // Pat's plan shows it on the plan without a reload
  await expect(patsRow.getByText("Waiting for approval")).toHaveCount(0);
  await expect(patsRow.getByText("Open", { exact: true })).toBeVisible();

  // Lena, the team's lead, gives it an owner and a lower priority, and may not answer it or remove it
  const lena = await asMember(browser, team, "lena");
  await openAt(lena, HUNTER(team));
  const lenas = question(lena.page, words);
  await pickFromMenu(lenas, "Change the owner");
  const owner = lena.page.getByRole("dialog", { name: "Change the owner" });
  await expect(owner.getByRole("button", { name: "Save" })).toBeDisabled();
  await owner.getByRole("combobox", { name: "Owner" }).selectOption({ label: "Pat Planner" });
  await clickForToast(owner.getByRole("button", { name: "Save" }), lena.page, "Owner changed");
  await expect(lenas.getByText("Pat Planner")).toBeVisible();
  await expect(lenas.getByRole("button", { name: "More actions" })).toBeFocused();
  await openMenu(lenas);
  await expect(menuItem(lena.page, "Write the answer")).toHaveCount(0);
  await expect(menuItem(lena.page, "Remove…")).toHaveCount(0);
  await clickForToast(menuItem(lena.page, "Priority: Low"), lena.page, "Priority set to low");
  await expect(lenas.getByText("Low", { exact: true })).toBeVisible();
  await expect(patsRow.getByText("Low", { exact: true })).toBeVisible(); // and Pat's plan says so
  await expect(patsRow.getByText("You", { exact: true })).toBeVisible(); // Pat, who owns it now

  // Ian, of the Intel cell, answers it
  const ian = await as(browser, "ian");
  await openAt(ian, INTEL(team));
  const ians = question(ian.page, words);
  await pickFromMenu(ians, "Write the answer");
  const answer = ian.page.getByRole("dialog", { name: "Write the answer" });
  await expect(answer.getByRole("button", { name: "Save the answer" })).toBeDisabled();
  const first = "FS-01 and FS-02: the Finance, Payroll and Legal folders.";
  await answer.getByRole("textbox", { name: "Answer", exact: true }).fill(first);
  await clickForToast(answer.getByRole("button", { name: "Save the answer" }), ian.page, "Answer saved");
  await expect(ians.getByText("Answered", { exact: true })).toBeVisible();
  await expect(ians.getByText(first)).toBeVisible();
  await expect(patsRow.getByText("Answered", { exact: true })).toBeVisible();

  // Pat says it is not actually answered, and why
  await pickFromMenu(patsRow, "Not actually answered…");
  const reopen = pat.page.getByRole("dialog", { name: "Not actually answered" });
  await expect(reopen.getByText(first)).toBeVisible();
  await expect(reopen.getByRole("button", { name: "Reopen the question" })).toBeDisabled(); // the why is required
  const why = "Only FS-01 was searched, and FS-02 holds the payroll share.";
  await reopen.getByRole("textbox", { name: "Why it is not actually answered" }).fill(why);
  await clickForToast(reopen.getByRole("button", { name: "Reopen the question" }), pat.page, "Question reopened");
  await expect(patsRow.getByText("Reopened", { exact: true })).toBeVisible();
  await expect(patsRow.getByText(why)).toBeVisible();
  await expect(patsRow.getByText("Earlier answer:")).toBeVisible();
  await expect(ians.getByText("Reopened", { exact: true })).toBeVisible(); // and Ian's plan, without a reload

  // Ian answers again, starting from his first answer, and sees why it was reopened
  await pickFromMenu(ians, "Answer again");
  const again = ian.page.getByRole("dialog", { name: "Answer again" });
  await expect(again.getByText(why)).toBeVisible();
  await expect(again.getByRole("textbox", { name: "Answer", exact: true })).toHaveValue(first);
  await expect(again.getByRole("button", { name: "Save the answer" })).toBeEnabled(); // as it is reopened, it can stand
  const second = "All three shares, FS-01, FS-02 and FS-03: the Finance, Payroll and Legal folders.";
  await again.getByRole("textbox", { name: "Answer", exact: true }).fill(second);
  await clickForToast(again.getByRole("button", { name: "Save the answer" }), ian.page, "Answer saved");
  await expect(ians.getByText("Answered", { exact: true })).toBeVisible();
  await expect(ians.getByText(second)).toBeVisible();
  await expect(ians.getByText("Earlier answer:")).toHaveCount(0);
  await expect(patsRow.getByText(second)).toBeVisible();
  await expect(patsRow.getByText("Reopened", { exact: true })).toHaveCount(0);
  for (const who of [pat, mara, lena, ian]) who.watcher.expectNone();
});

test("a hunter suggests a change that moves a question under a requirement, the Intel cell reads it against the original and approves it", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Question team");
  const mara = await as(browser, "mara");
  const under = `The actor reaches the file servers over SMB (${team.name})`;
  const words = `Which hosts opened SMB sessions to FS-01 (${team.name})?`;
  await addQuestion(mara, team, {
    text: words,
    hypothesis_id: await addHypothesis(mara, team, { tactic: "lateral-movement", text: under }),
    level: "high",
  });
  const first = (await requirements(mara, team))[0]!;

  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const patsRow = question(pat.page, words);
  await pickFromMenu(patsRow, "Suggest a change");
  const dialog = pat.page.getByRole("dialog", { name: "Suggest a change to the question" });
  await expect(dialog.getByRole("button", { name: "Send for approval" })).toBeDisabled(); // nothing is changed yet
  await dialog.getByRole("radio", { name: first.text }).check();
  await expect(dialog.getByText("approves it before it changes the plan")).toBeVisible();
  await clickForToast(dialog.getByRole("button", { name: "Send for approval" }), pat.page, "Change sent for approval");
  await expect(patsRow.getByText("Waiting for approval")).toBeVisible();
  await expect(patsRow.getByRole("button", { name: "Withdraw" })).toBeVisible();

  // Ian reads what it would change against the original: where it sits now struck through, where it would go underlined
  const ian = await as(browser, "ian");
  await openAt(ian, INTEL(team));
  const ians = question(ian.page, words);
  await expect(ians.getByText("Waiting for approval")).toBeVisible();
  await expect(ians.getByText("Suggested by Pat Planner")).toBeVisible();
  await expect(ians.locator("del")).toContainText(under);
  await expect(ians.locator("ins")).toContainText("Requirement 1");
  await clickForToast(ians.getByRole("button", { name: "Approve" }), ian.page, "Change approved");

  // it sits straight under the requirement now, for Ian and for Pat, and its hypothesis has none
  for (const who of [ian, pat]) {
    const asked = list(who.page).getByRole("region", { name: "Asked under a requirement" });
    await expect(asked.getByRole("listitem").filter({ hasText: words })).toBeVisible();
    await expect(asked.getByText("Requirement 1 ›")).toBeVisible();
    await expect(hypothesis(who.page, under).getByText("No questions yet.")).toBeVisible();
  }
  await expect(patsRow.getByText("Waiting for approval")).toHaveCount(0);
  for (const who of [pat, mara, ian]) who.watcher.expectNone();
});

test("a question is removed after a confirmation that says it is for good, and a hypothesis with a question on it says it can't be removed until then", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Question team");
  const mara = await as(browser, "mara");
  const under = `The actor takes data out over HTTPS (${team.name})`;
  const words = `Did anything else leave for 198.51.100.23 (${team.name})?`;
  const hid = await addHypothesis(mara, team, { tactic: "exfiltration", text: under });
  const qid = await addQuestion(mara, team, { text: words, hypothesis_id: hid });
  await mara.send("POST", `/workspaces/${team.id}/plan/questions/${qid}/answer`, { text: "No other transfer." });
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;

  // before she tries: the hypothesis's dialog says why it can't be removed, and the button does nothing
  await hypothesis(page, under).getByRole("button", { name: "Edit the hypothesis" }).click();
  const edit = page.getByRole("dialog", { name: "Edit the hypothesis" });
  const remove = edit.getByRole("button", { name: "Remove from the plan…" });
  await expect(edit.getByText("To remove it, move or remove its 1 question first.")).toBeVisible();
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await remove.click({ force: true }); // it is only marked disabled, so a press reaches it
  await expect(page.getByRole("dialog", { name: "Remove this hypothesis?" })).toHaveCount(0);
  await expect(edit).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();

  // the question's confirmation says it is for good, and with its answer; Cancel leaves it
  const row = question(page, words);
  await pickFromMenu(row, "Remove…");
  const confirm = page.getByRole("dialog", { name: "Remove this question?" });
  await expect(confirm.getByText(words)).toBeVisible();
  await expect(
    confirm.getByText("It is removed from the plan for good, for the whole team, with its answer."),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: "More actions" })).toBeFocused();

  await pickFromMenu(row, "Remove…");
  await clickForToast(
    page.getByRole("dialog", { name: "Remove this question?" }).getByRole("button", { name: "Remove for good" }),
    page,
    "Question removed",
  );
  await expect(row).toHaveCount(0);
  await expect(hypothesis(page, under).getByText("No questions yet.")).toBeVisible();
  expect(await questionsOf(mara, team)).toEqual([]);

  // with no question left on it, the hypothesis can be removed
  await hypothesis(page, under).getByRole("button", { name: "Edit the hypothesis" }).click();
  await expect(edit.getByText(/To remove it, move or remove/)).toHaveCount(0);
  await expect(remove).not.toHaveAttribute("aria-disabled", "true");
  await remove.click();
  await clickForToast(
    page.getByRole("dialog", { name: "Remove this hypothesis?" }).getByRole("button", { name: "Remove" }),
    page,
    "Hypothesis removed",
  );
  await expect(hypothesis(page, under)).toHaveCount(0);
  mara.watcher.expectNone();
});

// ---- the order ----

/** A team whose plan holds six questions under one hypothesis: Alpha, Bravo and Charlie at a high priority, Delta and
 * Echo at a medium one, Foxtrot at a low one, in that order. */
async function sixQuestions(mara: Person, team: RunTeam): Promise<Record<string, string>> {
  const under = `The actor reaches the file servers over SMB (${team.name})`;
  const hid = await addHypothesis(mara, team, { tactic: "lateral-movement", text: under });
  const levels = {
    Alpha: "high",
    Bravo: "high",
    Charlie: "high",
    Delta: "medium",
    Echo: "medium",
    Foxtrot: "low",
  } as const;
  const words: Record<string, string> = {};
  for (const [name, at] of Object.entries(levels)) {
    words[name] = `${name}: which hosts were reached (${team.name})?`;
    await addQuestion(mara, team, { text: words[name], hypothesis_id: hid, level: at });
  }
  return words;
}

test("a lead moves a question up past the edge of its priority and down again, and two quick presses move it two places; the order holds after a reload, and someone who doesn't order has no Move buttons", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Order team");
  const mara = await as(browser, "mara");
  const w = await sixQuestions(mara, team);
  const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"] as const;
  const all = names.map((n) => w[n]!);
  const lena = await asMember(browser, team, "lena");
  const pat = await asMember(browser, team, "pat");
  await openAt(lena, HUNTER(team));
  await openAt(pat, HUNTER(team));
  await arrange(lena.page, "By priority");
  await arrange(pat.page, "By priority");
  const moveOf = (who: Person, name: string, by: "Move up" | "Move down") =>
    question(who.page, w[name]!).getByRole("button", { name: by });
  const inOrder = async (who: Person, ...wanted: string[]) =>
    expect.poll(() => orderIn(list(who.page), all)).toEqual(wanted.map((n) => w[n]!));
  expect(await orderIn(list(lena.page), all)).toEqual(all);
  await expect(list(lena.page).getByRole("button", { name: "Move up" })).toHaveCount(6);

  // within a priority: Bravo goes down past Charlie, and Pat's plan shows it at once
  await moveOf(lena, "Bravo", "Move down").click();
  await inOrder(lena, "Alpha", "Charlie", "Bravo", "Delta", "Echo", "Foxtrot");
  await inOrder(pat, "Alpha", "Charlie", "Bravo", "Delta", "Echo", "Foxtrot");

  // past the edge: Delta, the first medium one, goes up and is the last high one
  await moveOf(lena, "Delta", "Move up").click();
  await expect(level(lena.page, "High").getByRole("listitem").filter({ hasText: w.Delta! })).toBeVisible();
  await expect(level(lena.page, "Medium").getByRole("listitem").filter({ hasText: w.Delta! })).toHaveCount(0);
  await inOrder(lena, "Alpha", "Charlie", "Bravo", "Delta", "Echo", "Foxtrot");
  await expect.poll(async () => (await questionsOf(lena, team)).find((q) => q.text === w.Delta)?.level).toBe("high");

  // the order holds after a reload
  await openAt(lena, HUNTER(team));
  await arrange(lena.page, "By priority");
  await expect(level(lena.page, "High").getByRole("listitem").filter({ hasText: w.Delta! })).toBeVisible();
  await inOrder(lena, "Alpha", "Charlie", "Bravo", "Delta", "Echo", "Foxtrot");

  // and down again: the first medium one
  await moveOf(lena, "Delta", "Move down").click();
  await expect(level(lena.page, "Medium").getByRole("listitem").filter({ hasText: w.Delta! })).toBeVisible();
  await openAt(lena, HUNTER(team));
  await arrange(lena.page, "By priority");
  await expect(level(lena.page, "Medium").getByRole("listitem").filter({ hasText: w.Delta! })).toBeVisible();
  await inOrder(lena, "Alpha", "Charlie", "Bravo", "Delta", "Echo", "Foxtrot");

  // two quick presses, the second before the first has come back: Foxtrot is the only low one, so it goes into the
  // medium ones, and then past Echo
  // (a slow network: each move comes back long after the next press)
  await lena.page.route("**/plan/questions/*/move", async (route) => {
    await new Promise((done) => setTimeout(done, MOVE_DELAY_MS * slowdown()));
    await route.continue();
  });
  const up = moveOf(lena, "Foxtrot", "Move up");
  await up.click();
  await up.click();
  await expect(level(lena.page, "Low").getByText("Nothing at this priority.")).toBeVisible();
  await inOrder(lena, "Alpha", "Charlie", "Bravo", "Delta", "Foxtrot", "Echo");
  await expect
    .poll(async () => (await questionsOf(lena, team)).map((q) => `${q.level}:${q.text.split(":")[0]}`))
    .toEqual(["high:Alpha", "high:Charlie", "high:Bravo", "medium:Delta", "medium:Foxtrot", "medium:Echo"]);

  // someone who doesn't order has no Move buttons, and no way to set an owner or a priority, but sees the order
  await expect(list(pat.page).getByRole("button", { name: /^Move (up|down)$/ })).toHaveCount(0);
  await expect(list(pat.page).getByText("Move", { exact: true })).toHaveCount(0);
  await inOrder(pat, "Alpha", "Charlie", "Bravo", "Delta", "Foxtrot", "Echo");
  await openMenu(question(pat.page, w.Alpha!));
  await expect(menuItem(pat.page, "Suggest a change")).toBeVisible();
  await expect(menuItem(pat.page, "Change the owner")).toHaveCount(0);
  await expect(menuItem(pat.page, "Priority: High")).toHaveCount(0);
  for (const who of [lena, pat, mara]) who.watcher.expectNone();
});

// ---- the keyboard ----

test("a hunter opens the Add menu, suggests a question and chooses what it sits under, by keyboard alone", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Keyboard team");
  const mara = await as(browser, "mara");
  const under = `The actor reads the payroll share before building the archive (${team.name})`;
  await addHypothesis(mara, team, { tactic: "collection", text: under });
  // enough to choose from for the list to have its filter box
  for (const tactic of ["discovery", "persistence", "execution", "exfiltration", "impact", "defense-evasion"])
    await addHypothesis(mara, team, { tactic, text: `The actor was seen at the ${tactic} stage (${team.name})` });
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const words = `Which accounts opened the payroll share (${team.name})?`;

  // the menu opens on the button, and the keyboard walks to its items
  const add = addMenu(page, false);
  await add.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator(".page-head .menu");
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("button", { name: "Suggest a hypothesis", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("button", { name: "Suggest a question", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");

  // the words, then the priority, then the filter box and the choice of what it sits under
  const dialog = page.getByRole("dialog", { name: "Suggest a question" });
  await expect(dialog.getByRole("textbox", { name: "What the team needs to find out" })).toBeFocused();
  await page.keyboard.type(words);
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("tab", { name: "High" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(dialog.getByRole("tab", { name: "High" })).toHaveAttribute("aria-selected", "true");
  for (const name of ["Medium", "Low"]) {
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("tab", { name })).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("searchbox", { name: "Find a hypothesis or a requirement" })).toBeFocused();
  await page.keyboard.type("payroll share before");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("radio", { name: under })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(dialog.getByRole("radio", { name: under })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Send for approval" })).toBeFocused();
  await pressForToast(page, "Enter", "Question sent for approval");

  await expect(dialog).toBeHidden();
  await expect(add).toBeFocused();
  const row = question(page, words);
  await expect(hypothesis(page, under).getByRole("listitem").filter({ hasText: words })).toBeVisible();
  await expect(row.getByText("Waiting for approval")).toBeVisible();
  await expect(row.getByText("High", { exact: true })).toBeVisible();
  for (const who of [pat, mara]) who.watcher.expectNone();
});

test("a row's menu is opened, walked and closed with Escape, the focus going back to its button", async ({
  browser,
}) => {
  allow(120_000);
  const team = await newTeam(browser, "Keyboard team");
  const mara = await as(browser, "mara");
  const words = `Which hosts opened SMB sessions to FS-01 (${team.name})?`;
  const hid = await addHypothesis(mara, team, {
    tactic: "lateral-movement",
    text: `The actor uses SMB (${team.name})`,
  });
  await addQuestion(mara, team, { text: words, hypothesis_id: hid });
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;
  const button = question(page, words).getByRole("button", { name: "More actions" });

  // in view first: WebKit scrolls to what takes the focus a moment later, and a scroll under an open menu closes it
  await button.scrollIntoViewIfNeeded();
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".menu")).toBeVisible();
  for (const item of [
    "Edit the question",
    "Write the answer",
    "Change the owner",
    "Priority: High",
    "Priority: Medium",
    "Priority: Low",
    "Remove…",
  ]) {
    await page.keyboard.press("Tab");
    await expect(menuItem(page, item)).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu")).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0); // Escape only closed the menu

  // an item chosen with the keyboard opens its dialog, and Escape gives the focus back to the button
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Write the answer" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button).toBeFocused();
  mara.watcher.expectNone();
});

test("Move up is pressed three times by keyboard, across the edge of a priority, and keeps the focus", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Keyboard team");
  const mara = await as(browser, "mara");
  const w = await sixQuestions(mara, team);
  const lena = await asMember(browser, team, "lena");
  await openAt(lena, HUNTER(team));
  const page = lena.page;
  await arrange(page, "By priority");
  const all = Object.values(w);
  const echo = question(page, w.Echo!).getByRole("button", { name: "Move up" });
  const wanted = (...names: string[]) => names.map((n) => w[n]!);
  const showing = (...names: string[]) => expect.poll(() => orderIn(list(page), all)).toEqual(wanted(...names));

  await echo.focus();
  // past Delta, within the medium priority
  await page.keyboard.press("Enter");
  await showing("Alpha", "Bravo", "Charlie", "Echo", "Delta", "Foxtrot");
  await expect(echo).toBeFocused();
  // past the edge of it: the first medium one is now the last high one
  await page.keyboard.press("Enter");
  await expect(level(page, "High").getByRole("listitem").filter({ hasText: w.Echo! })).toBeVisible();
  await showing("Alpha", "Bravo", "Charlie", "Echo", "Delta", "Foxtrot");
  await expect(echo).toBeFocused();
  // and past Charlie, within the high priority
  await page.keyboard.press("Enter");
  await showing("Alpha", "Bravo", "Echo", "Charlie", "Delta", "Foxtrot");
  await expect(echo).toBeFocused();
  await expect(question(page, w.Echo!)).toBeVisible();
  await expect
    .poll(async () => (await questionsOf(lena, team)).map((q) => q.text))
    .toEqual(wanted("Alpha", "Bravo", "Echo", "Charlie", "Delta", "Foxtrot"));
  for (const who of [lena, mara]) who.watcher.expectNone();
});

// ---- live ----

test("a question answered by one person, and one moved by another, show for the others on the same plan without a reload", async ({
  browser,
}) => {
  allow(180_000);
  const team = await newTeam(browser, "Live team");
  const mara = await as(browser, "mara");
  const w = await sixQuestions(mara, team);
  const all = Object.values(w);
  const ian = await as(browser, "ian");
  const lena = await asMember(browser, team, "lena");
  const pat = await asMember(browser, team, "pat");
  const people = [ian, lena, pat];
  await openAt(ian, INTEL(team));
  await openAt(lena, HUNTER(team));
  await openAt(pat, HUNTER(team));
  for (const who of people) {
    await arrange(who.page, "By priority");
    await who.page.evaluate(() => (document.body.dataset.kept = "yes")); // gone on a reload
  }

  // Ian answers the first question: everyone sees it among the answered ones, with the answer
  const answer = "Only j.moreno, at 14:03.";
  await pickFromMenu(question(ian.page, w.Alpha!), "Write the answer");
  const dialog = ian.page.getByRole("dialog", { name: "Write the answer" });
  await dialog.getByRole("textbox", { name: "Answer", exact: true }).fill(answer);
  await clickForToast(dialog.getByRole("button", { name: "Save the answer" }), ian.page, "Answer saved");
  for (const who of people) {
    await showAnswered(who.page);
    await expect(question(who.page, w.Alpha!).getByText("Answered", { exact: true })).toBeVisible();
    await expect(question(who.page, w.Alpha!).getByText(answer)).toBeVisible();
  }

  // Lena moves Echo up past Delta: the order changes for Ian and for Pat
  await question(lena.page, w.Echo!).getByRole("button", { name: "Move up" }).click();
  for (const who of people)
    await expect
      .poll(() => orderIn(list(who.page), all))
      .toEqual([w.Bravo, w.Charlie, w.Alpha, w.Echo, w.Delta, w.Foxtrot]); // the answered one last at its priority

  // and past the edge into the high priority: Ian and Pat see it there
  await question(lena.page, w.Echo!).getByRole("button", { name: "Move up" }).click();
  for (const who of [ian, pat]) {
    await expect(level(who.page, "High").getByRole("listitem").filter({ hasText: w.Echo! })).toBeVisible();
    await expect(level(who.page, "Medium").getByRole("listitem").filter({ hasText: w.Echo! })).toHaveCount(0);
  }
  for (const who of people) await expect(who.page.locator("body")).toHaveAttribute("data-kept", "yes");
  for (const who of [...people, mara]) who.watcher.expectNone();
});

// ---- what waits ----

test("N waiting for approval shows a waiting question under its hypothesis, from either starting view", async ({
  browser,
}) => {
  allow(180_000);
  const team = await newTeam(browser, "Waiting team");
  const mara = await as(browser, "mara");
  const asked = `The actor stages data on FS-01 (${team.name})`;
  const quiet = `The actor keeps a run key (${team.name})`;
  const changed = `The actor uses a stolen VPN account (${team.name})`;
  const first = await addHypothesis(mara, team, { tactic: "collection", text: asked });
  await addHypothesis(mara, team, { tactic: "persistence", text: quiet });
  const second = await addHypothesis(mara, team, { tactic: "initial-access", text: changed });
  const onPlan = `Which folders were staged on FS-01 (${team.name})?`;
  const waiting = `Which user staged the archive on FS-01 (${team.name})?`;
  const alsoOnPlan = `Which VPN sign-ins came from new addresses (${team.name})?`;
  await addQuestion(mara, team, { text: onPlan, hypothesis_id: first, level: "high" });
  await addQuestion(mara, team, { text: alsoOnPlan, hypothesis_id: second });
  const pat = await asMember(browser, team, "pat");
  await addQuestion(pat, team, { text: waiting, hypothesis_id: first, level: "high" }); // suggested
  await pat.send("PATCH", `/workspaces/${team.id}/plan/hypotheses/${second}`, { text: `${changed}, over RDP` }); // a change
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;
  const button = page.getByRole("button", { name: "2 waiting for approval: show only these" });
  const all = page.getByRole("button", { name: "Clear" });

  // by priority, the suggested question shows at the priority it asks for, after those on the plan, with no Move buttons
  await arrange(page, "By priority");
  await expect.poll(() => orderIn(list(page), [onPlan, waiting])).toEqual([onPlan, waiting]);
  await expect(question(page, waiting).getByText("Waiting for approval")).toBeVisible();
  await expect(question(page, waiting).getByRole("button", { name: "Move up" })).toHaveCount(0);
  await expect(question(page, onPlan).getByRole("button", { name: "Move up" })).toBeVisible();

  for (const start of ["By tactic", "By priority"] as const) {
    await arrange(page, start);
    await button.click();
    await expect(all).toBeVisible();
    await expect(page.getByRole("tab", { name: "By tactic" })).toHaveAttribute("aria-selected", "true"); // by tactic, as hypotheses wait too
    // the question, under its hypothesis, which doesn't wait itself and has nothing else waiting
    await expect(hypothesis(page, asked).getByRole("listitem").filter({ hasText: waiting })).toBeVisible();
    await expect(hypothesis(page, asked).getByText("Waiting for approval")).toBeVisible(); // the question's own line
    await expect(hypothesis(page, asked).getByRole("listitem").filter({ hasText: onPlan })).toHaveCount(0);
    // the hypothesis with a change waiting, whose questions don't wait
    await expect(hypothesis(page, changed).getByText("None of its questions is waiting.")).toBeVisible();
    await expect(hypothesis(page, quiet)).toHaveCount(0); // nothing waits on it
    await expect(page.getByRole("button", { name: /^Add a question$/ })).toHaveCount(0); // not while only what waits shows
    await all.click();
    await expect(hypothesis(page, quiet)).toBeVisible();
    await expect(hypothesis(page, asked).getByRole("listitem").filter({ hasText: onPlan })).toBeVisible();
  }
  mara.watcher.expectNone();
  pat.watcher.expectNone();
});
