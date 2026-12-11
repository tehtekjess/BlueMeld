// What a team's plan narrows to (SPEC 2.21): a hunter finds their own open questions from the line at the top, the filters
// by requirement (by mouse and by keyboard), the answered questions behind one line, and the far moves of a question in
// its priority. A tactic the team doesn't expect and an assumption turned into a question are in plan-tactics.spec.ts,
// the layout and accessibility in plan-filters-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Locator, Page } from "@playwright/test";
import { test, expect, allow } from "./fixtures";
import {
  addHypothesis,
  addQuestion,
  address,
  answer,
  arrange,
  as,
  asMember,
  cell,
  clickForToast,
  closeOpened,
  counts,
  fiveQuestions,
  hypothesis,
  level,
  list,
  menuItem,
  newTeam,
  openAt,
  openMenu,
  orderIn,
  pickFromMenu,
  question,
  questionsOf,
  requirementButton,
  requirements,
  showAnswered,
  tick,
  toggle,
  type Person,
  type RunTeam,
} from "./plan-kit";

test.afterEach(closeOpened);

const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;

// ---- what to work on next ----

test("a hunter follows the line at the top to their own open questions, by priority; the address holds it, Back goes back, and the filters come off one at a time; a link copied to Management shows the plan without an error", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Filter team");
  const mara = await as(browser, "mara");
  const w = await fiveQuestions(mara, team);
  const all = Object.values(w);
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const shows = async (...names: string[]) =>
    expect.poll(() => orderIn(list(page), all)).toEqual(names.map((n) => w[n]!));
  await expect(counts(page)).toContainText("2 hypotheses");

  // the line says how many are left for Pat, not those answered, Lena's or nobody's
  await shows("Bravo", "Delta", "Alpha", "Charlie", "Echo");
  const link = page.getByRole("link", { name: "2 of your questions are still open" });
  await link.click();
  expect(address(page).get("view")).toBe("priority");
  expect(address(page).get("open")).toBe("1");
  expect(address(page).get("mine")).toBe("1");
  await expect(page.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
  await expect(toggle(page, "Still open")).toHaveAttribute("aria-pressed", "true");
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "true");
  await shows("Alpha", "Bravo"); // by priority, as they are worked
  await expect(counts(page)).toHaveText("2 of 5 questions shown");
  await expect(page.getByRole("heading", { name: "Hypotheses and questions" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();

  // a reload shows the same
  await openAt(pat, `${HUNTER(team)}?${address(page)}`);
  await expect(toggle(page, "Still open")).toHaveAttribute("aria-pressed", "true");
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
  await shows("Alpha", "Bravo");
  await page.reload();
  await expect(list(page)).toBeVisible();
  await shows("Alpha", "Bravo");

  // Back goes back to the whole plan, by tactic; and forward to the narrowed list again
  await page.goBack();
  await expect(page.getByRole("tab", { name: "By tactic" })).toHaveAttribute("aria-selected", "true");
  await expect(toggle(page, "Still open")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => address(page).toString()).toBe("");
  await shows("Bravo", "Delta", "Alpha", "Charlie", "Echo");
  await page.goForward();
  await shows("Alpha", "Bravo");

  // a tactic chosen in the strip joins the filters, and "Only {tactic}" takes it off again
  await cell(page, "Collection").click();
  await expect(toggle(page, "Only Collection")).toHaveAttribute("aria-pressed", "true");
  expect(address(page).get("tactic")).toBe("collection");
  await shows("Alpha");
  await expect(counts(page)).toHaveText("1 of 5 questions shown");
  await toggle(page, "Only Collection").click();
  await expect(toggle(page, "Only Collection")).toHaveCount(0);
  expect(address(page).get("tactic")).toBeNull();
  await shows("Alpha", "Bravo");
  await expect(cell(page, "Collection")).toHaveAttribute("aria-pressed", "false");

  // Still open alone, and Mine alone, each off with its own button
  await toggle(page, "Mine").click();
  await shows("Alpha", "Echo", "Bravo", "Delta"); // open ones only: Charlie is answered
  expect(address(page).get("mine")).toBeNull();
  await toggle(page, "Still open").click();
  await expect(list(page).getByRole("button", { name: "1 answered question" })).toBeVisible(); // the answered one is behind its line
  await shows("Alpha", "Echo", "Bravo", "Delta");
  await showAnswered(page);
  await shows("Alpha", "Echo", "Charlie", "Bravo", "Delta");
  await toggle(page, "Mine").click();
  await shows("Alpha", "Charlie", "Bravo"); // Pat's, answered or not
  await expect(counts(page)).toHaveText("3 of 5 questions shown");

  // Clear takes them all off
  await toggle(page, "Still open").click();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(toggle(page, "Still open")).toHaveAttribute("aria-pressed", "false");
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "false");
  await shows("Alpha", "Echo", "Charlie", "Bravo", "Delta"); // the answered one is open still, under the others
  await expect(page.getByRole("button", { name: "Clear" })).toHaveCount(0);
  await expect(counts(page)).toHaveText("1 of 5 questions answered"); // as it reads with all of it showing

  // the same address, copied to Lena, who leads the team and owns Delta: it shows hers
  const lena = await asMember(browser, team, "lena");
  await openAt(lena, `${HUNTER(team)}?view=priority&open=1&mine=1`);
  await expect(toggle(lena.page, "Mine")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => orderIn(list(lena.page), all)).toEqual([w.Delta]);

  // and to Management, who can't own a question: "Mine" isn't offered, and the plan shows without an error
  await openAt(mara, `${MANAGEMENT(team)}?view=priority&open=1&mine=1`);
  await expect(mara.page.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
  await expect(toggle(mara.page, "Still open")).toHaveAttribute("aria-pressed", "true");
  await expect(toggle(mara.page, "Mine")).toHaveCount(0);
  await expect.poll(() => orderIn(list(mara.page), all)).toEqual([w.Alpha, w.Echo, w.Bravo, w.Delta]);
  await expect(mara.page.getByRole("link", { name: /of your questions/ })).toHaveCount(0);
  for (const who of [pat, lena, mara]) who.watcher.expectNone();
});

test("what the address names and the plan doesn't have is left out, and a plan with nothing open says so with a way back", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Filter team");
  const mara = await as(browser, "mara");
  const w = await fiveQuestions(mara, team);
  const pat = await asMember(browser, team, "pat");

  // a tactic and a requirement that aren't there, in an address someone typed
  await openAt(pat, `${HUNTER(team)}?tactic=no-such-tactic&requirement=req_nothing`);
  await expect.poll(() => orderIn(list(pat.page), Object.values(w))).toHaveLength(5);

  // nobody's still open on one tactic: no question under it
  await openAt(pat, `${HUNTER(team)}?view=priority&open=1&mine=1&tactic=impact`);
  const none = list(pat.page).getByText("Nothing matches these filters");
  await expect(none.or(list(pat.page).getByText("No questions under Impact"))).toBeVisible();
  await list(pat.page).getByRole("button", { name: "Show the whole plan" }).click();
  await expect(toggle(pat.page, "Still open")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => orderIn(list(pat.page), Object.values(w))).toHaveLength(4); // by priority, Charlie is answered
  expect(address(pat.page).get("open")).toBeNull();
  pat.watcher.expectNone();
});

// ---- by requirement ----

/** Three hypotheses and five questions: the first requirement is helped by the collection hypothesis (and one question
 * is asked straight under it), the second by the execution one; the impact hypothesis helps none. */
async function underRequirements(mara: Person, team: RunTeam) {
  const [first, second, third] = await requirements(mara, team);
  const make = (tactic: string, text: string, requirement_ids: string[]) =>
    addHypothesis(mara, team, { tactic, text: `${text} (${team.name})`, requirement_ids });
  const collecting = await make("collection", "The actor staged documents", [first!.id]);
  const running = await make("execution", "The actor ran a macro", [second!.id]);
  const impact = await make("impact", "The actor encrypted shares", []);
  const words = {
    Alpha: `Alpha: what was staged (${team.name})?`,
    Bravo: `Bravo: what did the macro start (${team.name})?`,
    Charlie: `Charlie: what was encrypted (${team.name})?`,
    Delta: `Delta: who asked for the files straight (${team.name})?`,
    Echo: `Echo: who else saw the files (${team.name})?`,
  };
  const add = (text: string, under: Record<string, string>, at: "high" | "medium" | "low") =>
    addQuestion(mara, team, { text, level: at, ...under });
  await add(words.Alpha, { hypothesis_id: collecting }, "high");
  await add(words.Bravo, { hypothesis_id: running }, "medium");
  await add(words.Charlie, { hypothesis_id: impact }, "low");
  await add(words.Delta, { requirement_id: first!.id }, "medium");
  await add(words.Echo, { requirement_id: third!.id }, "low");
  return { words, first: first!, second: second!, third: third!, collecting, running, impact };
}

test("a requirement filter keeps what would help answer it, in both views, and counts what it keeps; by mouse", async ({
  browser,
}) => {
  allow(180_000);
  const team = await newTeam(browser, "Requirement team");
  const mara = await as(browser, "mara");
  const { words, first, second } = await underRequirements(mara, team);
  const all = Object.values(words);
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const shows = async (...names: (keyof typeof words)[]) =>
    expect.poll(() => orderIn(list(page), all)).toEqual(names.map((n) => words[n]));
  await expect(requirementButton(page)).toHaveText("Requirement");

  // one requirement: its hypothesis, that hypothesis's question and the one asked straight under it, by tactic
  await requirementButton(page).click();
  const menu = page.locator(".menu").filter({ has: page.getByRole("group", { name: "Only what would help answer" }) });
  await expect(menu.getByText("None chosen")).toBeVisible();
  await tick(menu.getByRole("checkbox", { name: new RegExp(`^1\\. ${first.text.slice(0, 20)}`) }));
  await expect(requirementButton(page)).toHaveText("Requirement 1");
  await expect(requirementButton(page)).toHaveAccessibleName("Filter by requirement: Requirement 1");
  await expect(menu.getByText(/^1 of \d+ chosen$/)).toBeVisible();
  expect(address(page).getAll("requirement")).toEqual([first.id]);
  await shows("Alpha", "Delta");
  await expect(hypothesis(page, `The actor staged documents (${team.name})`)).toBeVisible();
  await expect(hypothesis(page, `The actor ran a macro (${team.name})`)).toHaveCount(0);
  await expect(hypothesis(page, `The actor encrypted shares (${team.name})`)).toHaveCount(0);
  await expect(
    list(page)
      .getByRole("region", { name: "Asked under a requirement" })
      .getByRole("listitem")
      .filter({ hasText: words.Delta }),
  ).toBeVisible();
  await expect(counts(page)).toHaveText("1 of 3 hypotheses · 2 of 5 questions shown");

  // by priority: the same two questions, as they are worked (the medium one after the high one)
  await page.keyboard.press("Escape");
  await arrange(page, "By priority");
  await shows("Alpha", "Delta");
  await expect(counts(page)).toHaveText("2 of 5 questions shown");
  expect(address(page).getAll("requirement")).toEqual([first.id]);

  // two requirements keep what helps answer either
  await requirementButton(page).click();
  await tick(menu.getByRole("checkbox", { name: new RegExp(`^2\\. ${second.text.slice(0, 20)}`) }));
  await expect(requirementButton(page)).toHaveText("2 requirements");
  await shows("Alpha", "Bravo", "Delta");
  await expect(counts(page)).toHaveText("3 of 5 questions shown");

  // the first off again leaves the second, and the address says so
  await tick(menu.getByRole("checkbox", { name: new RegExp(`^1\\. ${first.text.slice(0, 20)}`) }), false);
  await expect(requirementButton(page)).toHaveText("Requirement 2");
  await shows("Bravo");
  expect(address(page).getAll("requirement")).toEqual([second.id]);

  // with Still open too: they add up; a reload keeps all of it
  await page.keyboard.press("Escape");
  await toggle(page, "Still open").click();
  await openAt(pat, `${HUNTER(team)}?${address(page)}`);
  await expect(requirementButton(page)).toHaveText("Requirement 2");
  await expect(toggle(page, "Still open")).toHaveAttribute("aria-pressed", "true");
  await shows("Bravo");

  // a requirement and a tactic that share nothing: nothing is left, and the plan is one press away
  await cell(page, "Impact").click();
  await expect(list(page).getByText("Nothing matches these filters")).toBeVisible();
  await list(page).getByRole("button", { name: "Show the whole plan" }).click();
  await expect(requirementButton(page)).toHaveText("Requirement");
  await expect.poll(() => orderIn(list(page), all)).toHaveLength(5);
  for (const who of [pat, mara]) who.watcher.expectNone();
});

test("the requirement filter is opened, ticked, walked and closed by keyboard alone", async ({ browser }) => {
  allow(150_000);
  const team = await newTeam(browser, "Requirement team");
  const mara = await as(browser, "mara");
  const { words, first } = await underRequirements(mara, team);
  const pat = await asMember(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  const page = pat.page;
  const all = Object.values(words);
  const button = requirementButton(page);

  // the button is in view before it is used: WebKit scrolls to what takes the focus late, and that closes a fixed menu
  await button.scrollIntoViewIfNeeded();
  await button.focus();
  await page.keyboard.press("Enter");
  const box = page.getByRole("group", { name: "Only what would help answer" });
  await expect(box).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const tickable = (await requirements(mara, team)).length;
  if (tickable > 7) {
    await page.keyboard.press("Tab");
    await expect(page.getByRole("searchbox", { name: "Find a requirement" })).toBeFocused();
  }
  await page.keyboard.press("Tab");
  const firstBox = box.getByRole("checkbox").first();
  await expect(firstBox).toBeFocused();
  await expect(firstBox).toHaveAccessibleName(new RegExp(`^1\\. ${first.text.slice(0, 20)}`));
  await page.keyboard.press("Space");
  await expect(firstBox).toBeChecked();
  await expect(button).toHaveText("Requirement 1");
  await expect.poll(() => orderIn(list(page), all)).toEqual([words.Alpha, words.Delta]);
  await expect(box).toBeVisible(); // the menu stays open while it is used
  await page.keyboard.press("Tab");
  await expect(box.getByRole("checkbox").nth(1)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(button).toHaveText("2 requirements");
  await page.keyboard.press("Space"); // and off again
  await expect(button).toHaveText("Requirement 1");

  // Escape closes it and the focus is on the button again
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => orderIn(list(page), all)).toEqual([words.Alpha, words.Delta]);

  // leaving the menu with Tab closes it, and the list keeps what was ticked
  await page.keyboard.press("Enter");
  await expect(box).toBeVisible();
  for (let i = 0; i < tickable + (tickable > 7 ? 2 : 1); i++) await page.keyboard.press("Tab");
  await expect(box).toHaveCount(0);
  await expect(button).toHaveText("Requirement 1");
  pat.watcher.expectNone();
});

// ---- the answered questions, and moving far ----

/** Eight high questions under one hypothesis, Third and Fifth of them answered, then two medium and a low one, in that
 * order. */
async function manyHigh(mara: Person, team: RunTeam): Promise<Record<string, string>> {
  const under = await addHypothesis(mara, team, {
    tactic: "lateral-movement",
    text: `The actor reaches the file servers over SMB (${team.name})`,
  });
  const names = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];
  const words: Record<string, string> = {};
  for (const name of names) {
    words[name] = `${name}: which hosts were reached (${team.name})?`;
    const id = await addQuestion(mara, team, { text: words[name], hypothesis_id: under, level: "high" });
    if (name === "Third" || name === "Fifth") await answer(mara, team, id);
  }
  for (const [name, at] of [
    ["Ninth", "medium"],
    ["Tenth", "medium"],
    ["Eleventh", "low"],
  ] as const) {
    words[name] = `${name}: which hosts were reached (${team.name})?`;
    await addQuestion(mara, team, { text: words[name], hypothesis_id: under, level: at });
  }
  return words;
}

/** The High group of a person's page. */
function high(page: Page): Locator {
  return level(page, "High");
}

/** The questions still to be answered, by priority, in the order the server lists them. */
async function openOrder(who: Person, team: RunTeam, words: Record<string, string>): Promise<string[]> {
  const byText = Object.fromEntries(Object.entries(words).map(([name, text]) => [text, name]));
  return (await questionsOf(who, team)).filter((q) => q.status !== "answered").map((q) => byText[q.text]!);
}

test("the answered questions are behind one line at their priority; Move up passes over them, with Still open on too", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Answered team");
  const mara = await as(browser, "mara");
  const w = await manyHigh(mara, team);
  const all = Object.values(w);
  const lena = await asMember(browser, team, "lena");
  await openAt(lena, HUNTER(team));
  const page = lena.page;
  await arrange(page, "By priority");
  const high = level(page, "High");
  const open = ["First", "Second", "Fourth", "Sixth", "Seventh", "Eighth"];
  const shows = async (...names: string[]) =>
    expect.poll(() => orderIn(list(page), all)).toEqual(names.map((n) => w[n]!));

  // the questions still to be answered, and one line for the two answered
  await shows(...open, "Ninth", "Tenth", "Eleventh");
  const fold = high.getByRole("button", { name: "2 answered questions" });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(question(page, w.Third!)).toHaveCount(0);
  await expect(question(page, w.Fifth!)).toHaveCount(0);
  await expect(high.getByText("6 of 8 questions answered")).toHaveCount(0); // the heading counts the answered ones
  await expect(high.getByText("2 of 8 questions answered")).toBeVisible();

  // opening it shows them under the rest, and folding it takes them away again
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await shows(...open, "Third", "Fifth", "Ninth", "Tenth", "Eleventh");
  await fold.click();
  await expect(question(page, w.Third!)).toHaveCount(0);

  // Fourth goes up one place and passes over Third, which is answered: it is above Second now
  const up = (name: string) => question(page, w[name]!).getByRole("button", { name: "Move up" });
  await up("Fourth").click();
  await shows("First", "Fourth", "Second", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh");
  await expect
    .poll(async () => (await openOrder(lena, team, w)).slice(0, 4))
    .toEqual(["First", "Fourth", "Second", "Sixth"]);

  // with Still open on, the same
  await toggle(page, "Still open").click();
  await expect(up("Sixth")).not.toHaveAttribute("aria-disabled", "true");
  await up("Sixth").click();
  await shows("First", "Fourth", "Sixth", "Second", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh");
  await expect(up("Sixth")).toBeFocused();
  await expect
    .poll(async () => (await openOrder(lena, team, w)).slice(0, 5))
    .toEqual(["First", "Fourth", "Sixth", "Second", "Seventh"]);

  // and the page agrees with the server after a reload: the same order, the answered ones as they were
  await openAt(lena, `${HUNTER(team)}?view=priority`);
  await shows("First", "Fourth", "Sixth", "Second", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh");
  await showAnswered(page);
  await shows(
    "First",
    "Fourth",
    "Sixth",
    "Second",
    "Seventh",
    "Eighth",
    "Third",
    "Fifth",
    "Ninth",
    "Tenth",
    "Eleventh",
  );
  lena.watcher.expectNone();
});

test("a question is moved to the top and to the bottom of its priority from its menu, among many; the page agrees with the server after a reload", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Far moves team");
  const mara = await as(browser, "mara");
  const w = await manyHigh(mara, team);
  const all = Object.values(w);
  const lena = await asMember(browser, team, "lena");
  const pat = await asMember(browser, team, "pat");
  await openAt(lena, HUNTER(team));
  await openAt(pat, HUNTER(team));
  await arrange(lena.page, "By priority");
  await arrange(pat.page, "By priority");
  const page = lena.page;
  const row = (name: string) => question(page, w[name]!);

  // the first of a priority has no "Move to the top", and the last has no "Move to the bottom"
  await openMenu(row("First"));
  await expect(menuItem(page, "Move to the top")).toHaveCount(0);
  await expect(menuItem(page, "Move to the bottom")).toBeVisible();
  await page.keyboard.press("Escape");
  await openMenu(row("Eighth"));
  await expect(menuItem(page, "Move to the bottom")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Seventh, with five open questions above it, goes to the top in one press
  await openMenu(row("Seventh"));
  await clickForToast(menuItem(page, "Move to the top"), page, "Moved to the top of High");
  const opened = ["Seventh", "First", "Second", "Fourth", "Sixth", "Eighth"];
  await expect.poll(() => orderIn(high(page), all)).toEqual(opened.map((n) => w[n]!));
  await expect(row("Seventh").getByRole("button", { name: "More actions" })).toBeVisible();
  await expect.poll(() => orderIn(high(pat.page), all)).toEqual(opened.map((n) => w[n]!)); // and Pat's plan, live
  await expect.poll(async () => (await openOrder(lena, team, w)).slice(0, 6)).toEqual(opened);

  // First goes to the bottom of the priority: after the last of those still to be answered, and in its priority
  await pickFromMenu(row("First"), "Move to the bottom");
  const moved = ["Seventh", "Second", "Fourth", "Sixth", "Eighth", "First"];
  await expect.poll(() => orderIn(high(page), all)).toEqual(moved.map((n) => w[n]!));
  await expect.poll(async () => (await questionsOf(lena, team)).find((q) => q.text === w.First)?.level).toBe("high");
  await expect
    .poll(async () => (await openOrder(lena, team, w)).slice(0, 9))
    .toEqual([...moved, "Ninth", "Tenth", "Eleventh"].slice(0, 9));

  // the page agrees with the server after a reload, with the answered ones too
  await openAt(lena, `${HUNTER(team)}?view=priority`);
  await expect.poll(() => orderIn(high(page), all)).toEqual(moved.map((n) => w[n]!));
  await showAnswered(page);
  expect(await orderIn(list(page), all)).toEqual(
    [...moved, "Third", "Fifth", "Ninth", "Tenth", "Eleventh"].map((n) => w[n]!),
  );
  const server = (await questionsOf(lena, team)).filter((q) => q.status !== "answered").map((q) => q.text);
  expect(server.slice(0, 6)).toEqual(moved.map((n) => w[n]!));
  for (const who of [lena, pat, mara]) who.watcher.expectNone();
});
