// A tactic the team doesn't expect, and an assumption turned into a question (SPEC 2.21): Management marks a tactic and a
// hunter sees it live, a hypothesis approved under it clears the mark; an assumption becomes a question by Management or
// as a hunter's suggestion, and what tests it leads to the question; and the filters, the strip and the dialog by
// keyboard. The filters are in plan-filters.spec.ts, the layout and accessibility in plan-filters-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Locator, Page } from "@playwright/test";
import { test, expect, allow } from "./fixtures";
import {
  addHypothesis,
  address,
  answer,
  arrange,
  as,
  asMember,
  cell,
  clickForToast,
  closeOpened,
  fiveQuestions,
  hypothesis,
  level,
  list,
  newTeam,
  openAt,
  orderIn,
  pressForToast,
  question,
  questionsOf,
  requirementButton,
  toggle,
  type Person,
  type RunTeam,
} from "./plan-kit";

test.afterEach(closeOpened);

const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;

// ---- a tactic not expected ----

/** The line a chosen tactic with no hypothesis says, with why and by whom. */
function notExpectedLine(page: Page): Locator {
  return page.locator(".plan-none").filter({ hasText: "Not expected:" });
}

test("Management marks a tactic as not expected, with a reason; a hunter sees it live in the strip and when the tactic is chosen; a hypothesis approved under it clears the mark for both", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Expected team");
  const mara = await as(browser, "mara");
  await addHypothesis(mara, team, { tactic: "execution", text: `The actor ran a macro (${team.name})` });
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  await openAt(mara, MANAGEMENT(team));
  await pat.page.evaluate(() => (document.body.dataset.kept = "yes")); // gone on a reload
  const maras = mara.page;
  const pats = pat.page;
  const strip = (p: Page) => p.getByRole("region", { name: "Tactics" });

  // Mara chooses Persistence, which has no hypothesis, and says why none is expected
  await expect(cell(pats, "Persistence")).toHaveAccessibleName("Persistence: No hypothesis yet");
  await cell(maras, "Persistence").click();
  await expect(maras.getByText("No hypothesis yet. What do you think the actor did at this stage?")).toBeVisible();
  await maras.getByRole("button", { name: "Mark as not expected" }).click();
  const dialog = maras.getByRole("dialog", { name: "Mark Persistence as not expected" });
  const reason = "The actor came in with a stolen session and left the same day; no host kept anything.";
  const save = dialog.getByRole("button", { name: "Mark as not expected" });
  await expect(save).toBeDisabled(); // a reason is required
  await dialog.getByRole("textbox", { name: "Why the team expects nothing here" }).fill("   ");
  await expect(save).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Why the team expects nothing here" }).fill(reason);
  await clickForToast(save, maras, "Persistence marked as not expected");
  await expect(dialog).toBeHidden();
  await expect(notExpectedLine(maras)).toContainText(reason);
  await expect(notExpectedLine(maras)).toContainText("Mara"); // and who said so
  await expect(maras.getByRole("button", { name: "Change the reason" })).toBeVisible();
  await expect(maras.getByRole("button", { name: "Mark as expected" })).toBeVisible();
  await expect(strip(maras).getByText("1 not expected")).toBeVisible();

  // Pat, without a reload: the strip says so, the cell's tooltip gives the reason
  await expect(cell(pats, "Persistence")).toHaveAccessibleName("Persistence: Not expected");
  await expect(cell(pats, "Persistence")).toHaveAttribute("title", new RegExp(`Not expected: ${reason}`));
  await expect(strip(pats).getByText("1 not expected")).toBeVisible();
  await expect(strip(pats).getByText("1 of 14 have a hypothesis")).toBeVisible();

  // and when Pat chooses it: the reason and who, but nothing to change it with
  await cell(pats, "Persistence").click();
  await expect(notExpectedLine(pats)).toContainText(reason);
  await expect(notExpectedLine(pats)).toContainText("Mara");
  await expect(pats.getByRole("button", { name: "Change the reason" })).toHaveCount(0);
  await expect(pats.getByRole("button", { name: "Mark as expected" })).toHaveCount(0);
  await expect(pats.getByRole("button", { name: "Mark as not expected" })).toHaveCount(0);

  // the reason changes, and Pat sees the new one
  await maras.getByRole("button", { name: "Change the reason" }).click();
  const change = maras.getByRole("dialog", { name: "Why Persistence is not expected" });
  const again = change.getByRole("textbox", { name: "Why the team expects nothing here" });
  await expect(again).toHaveValue(reason);
  await expect(change.getByRole("button", { name: "Save the reason" })).toBeDisabled(); // nothing has changed
  const second = "The actor held no foothold: it came in once, over a session cookie.";
  await again.fill(second);
  await clickForToast(change.getByRole("button", { name: "Save the reason" }), maras, "Reason saved");
  await expect(notExpectedLine(pats)).toContainText(second);
  await expect(notExpectedLine(pats)).not.toContainText(reason);
  await expect(pats.locator("body")).toHaveAttribute("data-kept", "yes");

  // Pat suggests a hypothesis under it: it shows with the mark still on, while it waits
  const words = `The actor added a run key on FS-01 (${team.name})`;
  await addHypothesis(pat, team, { tactic: "persistence", text: words });
  await expect(hypothesis(pats, words).getByText("Waiting for approval")).toBeVisible();
  await expect(notExpectedLine(pats)).toContainText(second);
  await expect(hypothesis(maras, words).getByText("Waiting for approval")).toBeVisible();
  await expect(notExpectedLine(maras)).toContainText(second);

  // Mara approves it: the mark goes, for both, without a reload
  await clickForToast(
    hypothesis(maras, words).getByRole("button", { name: "Approve" }),
    maras,
    "Hypothesis approved: it is on the plan",
  );
  for (const p of [maras, pats]) {
    await expect(notExpectedLine(p)).toHaveCount(0);
    await expect(strip(p).getByText(/not expected/)).toHaveCount(0);
    await expect(strip(p).getByText("2 of 14 have a hypothesis")).toBeVisible();
    await expect(cell(p, "Persistence")).toHaveAccessibleName("Persistence: 1 hypothesis");
    await expect(cell(p, "Persistence")).not.toHaveAttribute("title", /Not expected/);
    await expect(hypothesis(p, words)).toBeVisible();
  }
  await expect(pats.locator("body")).toHaveAttribute("data-kept", "yes");
  await openAt(pat, HUNTER(team));
  await expect(cell(pats, "Persistence")).toHaveAccessibleName("Persistence: 1 hypothesis"); // and the server agrees
  for (const who of [pat, mara]) who.watcher.expectNone();
});

test("a tactic marked as expected again says so for everyone, and the mark is refused while a hypothesis is under it", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Expected team");
  const mara = await as(browser, "mara");
  await mara.send("PUT", `/workspaces/${team.id}/plan/tactics/discovery/not-expected`, {
    reason: "The actor knew the network already.",
  });
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  await openAt(mara, MANAGEMENT(team));
  await expect(cell(pat.page, "Discovery")).toHaveAccessibleName("Discovery: Not expected");
  await cell(mara.page, "Discovery").click();
  await clickForToast(
    mara.page.getByRole("button", { name: "Mark as expected" }),
    mara.page,
    "Discovery is expected again",
  );
  await expect(notExpectedLine(mara.page)).toHaveCount(0);
  await expect(mara.page.getByText("No hypothesis yet. What do you think the actor did at this stage?")).toBeVisible();
  await expect(mara.page.getByRole("button", { name: "Mark as not expected" })).toBeVisible();
  await expect(cell(pat.page, "Discovery")).toHaveAccessibleName("Discovery: No hypothesis yet");
  await expect(pat.page.getByText(/not expected/)).toHaveCount(0);
  for (const who of [pat, mara]) who.watcher.expectNone();
});

// ---- an assumption turned into a question ----

/** The assumption on a page, by its words. */
function assumption(page: Page, words: string): Locator {
  return page.getByRole("list", { name: "Assumptions" }).getByRole("listitem").filter({ hasText: words });
}

async function addAssumption(who: Person, team: RunTeam, text: string): Promise<string> {
  return (await who.send<{ id: string }>("POST", `/workspaces/${team.id}/plan/known`, { kind: "assumption", text })).id;
}

test("Management turns an assumption into a question; what tests it shows on the assumption and leads to the question, by tactic, folded, and by priority, answered", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Assumption team");
  const mara = await as(browser, "mara");
  const under = `The actor used a valid account to reach FS-01 (${team.name})`;
  await addHypothesis(mara, team, { tactic: "initial-access", text: under });
  const words = `The VPN logs show every sign-in of the actor's account (${team.name})`;
  await addAssumption(mara, team, words);
  await openAt(mara, MANAGEMENT(team));
  const page = mara.page;
  const item = assumption(page, words);
  await expect(item.getByText("Nothing tests it yet")).toBeVisible();

  // the dialog starts from the assumption's words and says what it tests
  await item.getByRole("button", { name: "Turn into a question" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a question" });
  await expect(dialog.getByText("It tests the assumption:")).toBeVisible();
  await expect(dialog.getByText(words, { exact: false }).first()).toBeVisible();
  const asked = dialog.getByRole("textbox", { name: "What the team needs to find out" });
  await expect(asked).toHaveValue(words);
  const question_ = `Which VPN sign-ins of the actor's account are missing from the logs (${team.name})?`;
  await asked.fill(question_);
  await dialog.getByRole("tab", { name: "High" }).click();
  await dialog.getByRole("radio", { name: under }).check();
  await clickForToast(dialog.getByRole("button", { name: "Add", exact: true }), page, "Question added");
  await expect(dialog).toBeHidden();

  // the assumption says what tests it, and offers no second question
  await expect(item.getByText("Nothing tests it yet")).toHaveCount(0);
  await expect(item.getByRole("button", { name: "Turn into a question" })).toHaveCount(0);
  const tested = item.getByRole("link", { name: question_ });
  await expect(tested).toHaveAttribute("title", question_);
  await expect(item.getByText("· Open")).toBeVisible();
  const row = question(page, question_);
  await expect(hypothesis(page, under).getByRole("listitem").filter({ hasText: question_ })).toBeVisible();

  // by tactic, with its tactic folded: the link opens the group and leads to the question
  const fold = list(page).getByRole("button", { name: "Initial access", expanded: true });
  await fold.click();
  await expect(row).toHaveCount(0);
  await tested.click();
  const id = (await questionsOf(mara, team)).find((q) => q.text === question_)!.id;
  await expect.poll(() => new URL(page.url()).hash).toBe(`#${id}`);
  await expect(row).toBeVisible();
  await expect(row.locator(".plan-q-text").first()).toBeFocused();

  // by priority, with the question answered, which folds it behind its line: the link opens that
  await arrange(page, "By priority");
  await answer(mara, team, id);
  await expect(item.getByText("· Answered")).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(level(page, "High").getByRole("button", { name: "1 answered question" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await tested.click();
  await expect(row).toBeVisible();
  await expect(level(page, "High").getByRole("button", { name: "1 answered question" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(row.locator(".plan-q-text").first()).toBeFocused();
  expect(address(page).get("view")).toBe("priority"); // the link keeps the way it is arranged
  mara.watcher.expectNone();
});

test("a hunter suggests a question for an assumption, Management approves it, and the assumption follows each step live", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Assumption team");
  const mara = await as(browser, "mara");
  const under = `The actor staged data on FS-01 (${team.name})`;
  await addHypothesis(mara, team, { tactic: "collection", text: under });
  const words = `Nobody else used the finance share that week (${team.name})`;
  await addAssumption(mara, team, words);
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  await openAt(mara, MANAGEMENT(team));
  const pats = pat.page;
  const maras = mara.page;

  await assumption(pats, words).getByRole("button", { name: "Suggest a question" }).click();
  const dialog = pats.getByRole("dialog", { name: "Suggest a question" });
  await expect(dialog.getByText("It tests the assumption:")).toBeVisible();
  const asked = `Who else opened the finance share that week (${team.name})?`;
  await dialog.getByRole("textbox", { name: "What the team needs to find out" }).fill(asked);
  await dialog.getByRole("radio", { name: under }).check();
  await clickForToast(dialog.getByRole("button", { name: "Send for approval" }), pats, "Question sent for approval");
  const patsItem = assumption(pats, words);
  await expect(patsItem.getByRole("link", { name: asked })).toBeVisible();
  await expect(patsItem.getByText("· Waiting for approval")).toBeVisible();
  await expect(patsItem.getByRole("button", { name: "Suggest a question" })).toHaveCount(0);

  // Management sees it waiting on the assumption, and the question waiting under its hypothesis
  const marasItem = assumption(maras, words);
  await expect(marasItem.getByText("· Waiting for approval")).toBeVisible();
  await expect(marasItem.getByRole("button", { name: "Turn into a question" })).toHaveCount(0);
  await clickForToast(
    question(maras, asked).getByRole("button", { name: "Approve" }),
    maras,
    "Question approved: it is on the plan",
  );
  for (const item of [marasItem, patsItem]) await expect(item.getByText("· Open")).toBeVisible();
  await expect(patsItem.getByText("· Waiting for approval")).toHaveCount(0);

  // a suggestion that is declined leaves the assumption untested, to be turned into a question again
  const other = `The archive was built on FS-01 alone (${team.name})`;
  await addAssumption(mara, team, other);
  await assumption(pats, other).getByRole("button", { name: "Suggest a question" }).click();
  const second = pats.getByRole("dialog", { name: "Suggest a question" });
  const declined = `Was the archive built anywhere but FS-01 (${team.name})?`;
  await second.getByRole("textbox", { name: "What the team needs to find out" }).fill(declined);
  await second.getByRole("radio", { name: under }).check();
  await clickForToast(second.getByRole("button", { name: "Send for approval" }), pats, "Question sent for approval");
  await clickForToast(question(maras, declined).getByRole("button", { name: "Decline" }), maras, "Question declined");
  await expect(assumption(pats, other).getByText("Nothing tests it yet")).toBeVisible();
  await expect(assumption(maras, other).getByRole("button", { name: "Turn into a question" })).toBeVisible();
  for (const who of [pat, mara]) who.watcher.expectNone();
});

// ---- the keyboard ----

test("the filters and the tactic strip are used by keyboard, and the not-expected dialog is opened, filled in and closed with the focus going back", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Keyboard team");
  const mara = await as(browser, "mara");
  const w = await fiveQuestions(mara, team);
  const all = Object.values(w);
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const shows = async (...names: string[]) =>
    expect.poll(() => orderIn(list(page), all)).toEqual(names.map((n) => w[n]!));

  // Still open, then Mine, then the requirement filter: Tab walks them in that order, and Space and Enter press them
  const open = toggle(page, "Still open");
  await open.scrollIntoViewIfNeeded();
  await open.focus();
  await page.keyboard.press("Space");
  await expect(open).toHaveAttribute("aria-pressed", "true");
  await expect(open).toBeFocused();
  await shows("Bravo", "Delta", "Alpha", "Echo");
  await page.keyboard.press("Tab");
  await expect(toggle(page, "Mine")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "true");
  await expect(toggle(page, "Mine")).toBeFocused();
  await shows("Bravo", "Alpha");
  await page.keyboard.press("Tab");
  await expect(requirementButton(page)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter"); // Mine off again
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "false");
  await shows("Bravo", "Delta", "Alpha", "Echo");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(open).toHaveAttribute("aria-pressed", "false");

  // a tactic of the strip is chosen with Enter, and "Only Collection" is pressed off with Space
  const collection = cell(page, "Collection");
  await collection.scrollIntoViewIfNeeded();
  await collection.focus();
  await page.keyboard.press("Enter");
  await expect(toggle(page, "Only Collection")).toBeVisible();
  await expect(collection).toBeFocused();
  await shows("Alpha", "Charlie", "Echo"); // collection alone
  await toggle(page, "Only Collection").focus();
  await page.keyboard.press("Space");
  await expect(toggle(page, "Only Collection")).toHaveCount(0);
  await shows("Bravo", "Delta", "Alpha", "Charlie", "Echo");

  // Management's dialog: opened with the keyboard from the line under the chosen tactic, written, and closed with Escape
  await openAt(mara, MANAGEMENT(team));
  const m = mara.page;
  const persistence = cell(m, "Persistence");
  await persistence.scrollIntoViewIfNeeded();
  await persistence.focus();
  await m.keyboard.press("Enter");
  const mark = m.getByRole("button", { name: "Mark as not expected" });
  await mark.scrollIntoViewIfNeeded();
  await mark.focus();
  await m.keyboard.press("Enter");
  const dialog = m.getByRole("dialog", { name: "Mark Persistence as not expected" });
  const reason = dialog.getByRole("textbox", { name: "Why the team expects nothing here" });
  await expect(reason).toBeFocused();
  await m.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(mark).toBeFocused();

  // again: write it, Tab to the buttons, and the buttons are reached in order; Enter on the last saves it
  await m.keyboard.press("Enter");
  await expect(reason).toBeFocused();
  await m.keyboard.type("Nothing kept a foothold.");
  await m.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await m.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Mark as not expected" })).toBeFocused();
  await pressForToast(m, "Enter", "Persistence marked as not expected");
  await expect(dialog).toBeHidden();
  await expect(notExpectedLine(m)).toContainText("Nothing kept a foothold.");

  // the focus is in the line that took the place of the button it was on, and "Change the reason" is reached from it
  await expect(m.locator(".plan-none-under").locator(":focus")).toHaveCount(1);
  const change = m.getByRole("button", { name: "Change the reason" });
  await change.focus();
  await m.keyboard.press("Enter");
  await expect(m.getByRole("dialog", { name: "Why Persistence is not expected" })).toBeVisible();
  await m.keyboard.press("Escape");
  await expect(change).toBeFocused();
  for (const who of [pat, mara]) who.watcher.expectNone();
});
