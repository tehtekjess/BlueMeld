// The addresses of a question's investigation plan (SPEC 2.21): a technical question's own address, the way back to the
// question on the plan, a question that isn't there, one that is only suggested, and one that leaves the plan while its
// page is open with something typed; and a technical question with many queries: the fold, and an editor with the most
// the server takes. The journeys are in plan-investigation.spec.ts, the layout in plan-investigation-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import { test, expect, allow, settle } from "./fixtures";
import {
  addQuestion,
  address,
  as,
  asMember,
  closeOpened,
  filters,
  list,
  newTeam,
  openAt,
  own,
  question,
  toggle,
} from "./plan-kit";
import {
  aQuestion,
  addRow,
  discard,
  editor,
  entry,
  entryBox,
  HUNTER_AT,
  openQuestionAt,
  PLAN_AT,
  pencil,
  pressAndSave,
  rowNow,
  rowsOf,
  small,
  tally,
  techRow,
  techRowById,
  type SourceIn,
} from "./plan-tech-kit";

test.afterEach(closeOpened);

/** How many technical questions a long plan has: enough that the last ones are far below the first screen. */
const MANY_ROWS = 30;

// ---- a technical question's own address ----

test("a technical question's address opens at it, under what stays at the top, marked, with the cursor in its words; Back returns to it all", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Address team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const ids: string[] = [];
  for (let i = 1; i <= MANY_ROWS; i++)
    ids.push((await addRow(pat, team, asked.id, small(`Technical question number ${i} of the plan`))).id);
  const [target, other] = [ids[12]!, ids[3]!]; // with a screenful of rows still below the target
  const page = pat.page;
  const row = techRowById(page, target);

  // the first visit: the address names it, and it is scrolled to, below the names of the columns
  await page.goto(`${HUNTER_AT(team, asked.id)}#${target}`);
  await settle(page, pat.watcher);
  await expect(row.getByText("Linked here")).toBeVisible();
  await expect(row.locator(".plan-tech-text")).toBeFocused();
  await expect(row).toHaveClass(/addressed/);
  await expect(techRowById(page, other).getByText("Linked here")).toHaveCount(0);
  await expect(page.getByText("Linked here")).toHaveCount(1);
  const place = async () =>
    page.evaluate((id) => {
      const head = document.querySelector(".plan-tech-cols")!.getBoundingClientRect();
      const at = document.getElementById(id)!.getBoundingClientRect();
      return { headTop: head.top, headBottom: head.bottom, rowTop: at.top, rowBottom: at.bottom, height: innerHeight };
    }, target);
  await expect.poll(async () => (await place()).rowTop).toBeGreaterThanOrEqual((await place()).headBottom - 1);
  const where = await place();
  expect(where.headTop).toBeGreaterThanOrEqual(0); // the names stay in view at the top
  expect(where.rowTop).toBeLessThan(where.headBottom + 80); // the row starts just under them
  expect(where.rowBottom).toBeLessThanOrEqual(where.height);
  await expect(page.getByRole("heading", { level: 1 })).not.toBeInViewport(); // what is above has scrolled away

  // the link back leaves, and Back returns to the same place, marked, with the cursor there
  await page.getByRole("link", { name: /^Plan · / }).click();
  await expect(list(page)).toBeVisible();
  await page.goBack();
  await expect(techRowById(page, target).getByText("Linked here")).toBeVisible();
  await expect(row.locator(".plan-tech-text")).toBeFocused();
  await expect.poll(async () => (await place()).rowTop).toBeGreaterThanOrEqual((await place()).headBottom - 1);
  expect((await place()).rowBottom).toBeLessThanOrEqual((await place()).height);

  // another technical question's address, put in the address bar's place, moves the mark and the cursor there
  await page.evaluate((id) => (window.location.hash = id), other);
  await expect(techRowById(page, other).getByText("Linked here")).toBeVisible();
  await expect(techRowById(page, other).locator(".plan-tech-text")).toBeFocused();
  await expect(page.getByText("Linked here")).toHaveCount(1);
  pat.watcher.expectNone();
});

// ---- the way back to the plan ----

test("the link back leads to the question on the plan, arranged and narrowed as it was, with the cursor on it; from a link typed in, to the question on the plan as it opens", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Way back team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  await own(mara, team, asked.id, "Pat Planner");
  for (let i = 1; i <= 3; i++) await aQuestion(mara, team, `Beside question ${i}: which hosts`); // others, so that the plan has something to scroll past
  const pat = await asMember(browser, team, "pat");
  const page = pat.page;

  // the plan narrowed to Pat's open questions by priority; the question's words lead to its page
  await openAt(pat, `${PLAN_AT(team)}?view=priority&open=1&mine=1`);
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "true");
  await question(page, asked.words).getByRole("link", { name: asked.words }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  const back = page.getByRole("link", { name: /^Plan · / });
  await expect(back).toHaveAttribute("href", new RegExp(`\\?view=priority&open=1&mine=1#${asked.id}$`));
  await back.click();
  await expect(list(page)).toBeVisible();
  expect(address(page).get("view")).toBe("priority");
  expect(address(page).get("open")).toBe("1");
  expect(address(page).get("mine")).toBe("1");
  await expect(page.getByRole("tab", { name: "By priority" })).toHaveAttribute("aria-selected", "true");
  await expect(toggle(page, "Still open")).toHaveAttribute("aria-pressed", "true");
  await expect(toggle(page, "Mine")).toHaveAttribute("aria-pressed", "true");
  await expect(filters(page)).toBeVisible();
  await expect(question(page, asked.words).getByRole("link", { name: asked.words })).toBeFocused();

  // a page opened by its address has no plan it came from: the link back goes to the plan, at the question
  await page.goto(HUNTER_AT(team, asked.id));
  await settle(page, pat.watcher);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await page.getByRole("link", { name: /^Plan · / }).click();
  await expect(list(page)).toBeVisible();
  expect(address(page).get("view")).toBeNull();
  await expect(page.getByRole("tab", { name: "By tactic" })).toHaveAttribute("aria-selected", "true");
  await expect(question(page, asked.words).getByRole("link", { name: asked.words })).toBeFocused();
  pat.watcher.expectNone();
});

// ---- a question that isn't there, one that waits, one that leaves ----

test("a question that isn't on the plan says so with a way back, one that is only suggested says it waits and opens once it is approved, and one that leaves the plan while it is open keeps what was typed", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Gone team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const page = pat.page;

  // an address that isn't on the plan
  await page.goto(HUNTER_AT(team, "pqn_nothing"));
  await settle(page, pat.watcher);
  await expect(page.getByText("Question not found")).toBeVisible();
  await expect(
    page.getByText("It isn't on this plan. It may have been taken off, or the link may be wrong."),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to the plan" }).click();
  await expect(list(page)).toBeVisible();

  // one that is only suggested: its words on the plan lead nowhere, and its page waits
  const hypothesis = (await (await page.request.get(`/v1/workspaces/${team.id}/plan/list`)).json()) as {
    hypotheses: { id: string }[];
  };
  const suggested = await addQuestion(pat, team, {
    text: `Which accounts were used from the VPN (${team.name})?`,
    hypothesis_id: hypothesis.hypotheses[0]!.id,
  });
  await openAt(pat, PLAN_AT(team));
  await expect(question(page, "Which accounts were used from the VPN").getByRole("link")).toHaveCount(0);
  await page.goto(HUNTER_AT(team, suggested));
  await settle(page, pat.watcher);
  await expect(page.getByText("This question waits for approval")).toBeVisible();
  await expect(
    page.getByText(/It gets its investigation plan once Management or the .+ cell approves it\./),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the plan" })).toBeVisible();
  await expect(entry(page)).toHaveCount(0);
  // approved, it opens in the same page, unasked
  await mara.send("POST", `/workspaces/${team.id}/plan/questions/${suggested}/approve`);
  await expect(page.getByRole("heading", { name: "Technical questions", level: 2 })).toBeVisible();
  await expect(page.getByText("This question waits for approval")).toHaveCount(0);

  // a question open with a technical question half-written and a line half-typed, which somebody takes off the plan
  await addRow(pat, team, asked.id, small("Which host held the archive?", "EDR", "FileCreate where name=*.7z"));
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  await pencil(techRow(page, "Which host held the archive?")).click();
  const open = editor(page);
  await open.getByRole("textbox", { name: "Why it is asked (optional)" }).fill("Typed before it was taken off");
  await entryBox(page, "Technical question").fill("Half of another technical question");
  await mara.send("DELETE", `/workspaces/${team.id}/plan/questions/${asked.id}`);
  await expect(page.getByText("This question is no longer on the plan.")).toBeVisible();
  await expect(page.getByText(/Somebody took it off, so nothing here can be saved\./)).toBeVisible();
  // what was open stays, as typed, without Save; every other control goes
  await expect(open.getByRole("textbox", { name: "Why it is asked (optional)" })).toHaveValue(
    "Typed before it was taken off",
  );
  await expect(entryBox(page, "Technical question")).toHaveValue("Half of another technical question");
  await expect(open.getByRole("button", { name: "Save", exact: true })).toBeDisabled(); // nothing can be saved
  await expect(open.getByRole("button", { name: /^Remove this technical question/ })).toHaveCount(0);
  await expect(page.getByText("The question is no longer on the plan, so this can't be saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a technical question" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Write the answer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Not actually answered…" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change the owner" })).toHaveCount(0);
  // adding from the line says so, and keeps the words
  await entryBox(page, "Technical question").press("Enter");
  await expect(page.locator(".plan-tech-entry [role='status']")).toHaveText("The question is no longer on the plan.");
  await expect(entryBox(page, "Technical question")).toHaveValue("Half of another technical question");
  // the way back asks first, as what was typed is not saved: Keep editing stays, Discard goes
  await page.getByRole("link", { name: "go back to the plan" }).click();
  await expect(discard(page)).toBeVisible();
  await discard(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(open.getByRole("textbox", { name: "Why it is asked (optional)" })).toHaveValue(
    "Typed before it was taken off",
  );
  await page.getByRole("link", { name: "go back to the plan" }).click();
  await discard(page).getByRole("button", { name: "Discard" }).click();
  await expect(list(page)).toBeVisible();
  await expect(question(page, asked.words)).toHaveCount(0);
  // what the page was told, and said so itself: a question that isn't there is 404, one that waits is 409
  pat.watcher.problems = pat.watcher.problems.filter(
    (p) => !/GET \/v1\/.+\/questions\/.+\/rows -> (404|409)$/.test(p.detail),
  );
  pat.watcher.expectNone();
});

// ---- many queries ----

/** `n` queries on a source, with the results that `outcomes` gives in turn. */
function queries(n: number, source: string, outcomes: readonly string[]): SourceIn {
  return {
    name: source,
    steps: Array.from({ length: n }, (_, i) => ({
      what: `${source.toLowerCase()} query ${i + 1}`,
      looking_for: `what query ${i + 1} looks for`,
      outcome: outcomes[i % outcomes.length]!,
    })),
  };
}

test("a technical question with more than 12 queries shows the first 8, says what came of the rest, and shows all of them on request", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Fold team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  // 8 not started, then 2 found, 2 nothing, 1 done, 3 couldn't check, 1 running and 3 not started: 20 in all
  const turns = [
    ...Array<string>(8).fill("todo"),
    "found",
    "found",
    "nothing",
    "nothing",
    "done",
    "cant",
    "cant",
    "cant",
    "running",
    "todo",
    "todo",
    "todo",
  ];
  const long = await addRow(pat, team, asked.id, {
    text: "Which of twenty hosts were reached?",
    sources: [queries(20, "Sensor", turns)],
  });
  const exactly12 = await addRow(pat, team, asked.id, {
    text: "Exactly twelve queries",
    sources: [queries(12, "Twelve", ["todo"])],
  });
  const thirteen = await addRow(pat, team, asked.id, {
    text: "Thirteen queries",
    sources: [queries(7, "Seven", ["todo"]), queries(6, "Six", ["found"])],
  });
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  const [folded, twelve, many] = [
    techRowById(page, long.id),
    techRowById(page, exactly12.id),
    techRowById(page, thirteen.id),
  ];

  // 12 are shown whole; 20 show 8, with the button and what came of the other 12
  await expect(twelve.locator(".plan-tech-step")).toHaveCount(12);
  await expect(twelve.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  await expect(folded.locator(".plan-tech-step")).toHaveCount(8);
  const more = folded.getByRole("button", { name: "Show all 20 queries and actions" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(
    folded.getByText(
      "Not shown: 2 found something, 2 nothing found, 1 done, 3 couldn't check, 1 running, 3 not started",
    ),
  ).toBeVisible();
  await expect(folded.getByText("sensor query 8", { exact: true })).toBeVisible();
  await expect(folded.getByText("sensor query 9", { exact: true })).toHaveCount(0);
  await expect(tally(page)).toContainText("45 queries and actions");

  // the second source of the 13 shows what is left of the first 8
  await expect(many.locator(".plan-tech-step")).toHaveCount(8);
  await expect(many.getByText("Not shown: 5 found something")).toBeVisible();

  // all of them on request, and fewer again
  await more.click();
  await expect(folded.locator(".plan-tech-step")).toHaveCount(20);
  await expect(folded.getByText("sensor query 20", { exact: true })).toBeVisible();
  await expect(folded.getByText(/^Not shown:/)).toHaveCount(0);
  const fewer = folded.getByRole("button", { name: "Show fewer" });
  await expect(fewer).toHaveAttribute("aria-expanded", "true");
  await fewer.click();
  await expect(folded.locator(".plan-tech-step")).toHaveCount(8);
  await expect(folded.getByText(/^Not shown: 2 found something/)).toBeVisible();
  pat.watcher.expectNone();
});

/** The most the server takes of a technical question: 20 sources of 20 queries, 400 in all. */
const SOURCES = 20;
const STEPS = 20;

test("editing a technical question with 400 queries stays quick enough to type in: every key lands, a source opens on request, and saving keeps every result", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Most team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const sources = Array.from({ length: SOURCES }, (_, s) =>
    queries(STEPS, `Source ${s + 1}`, s % 2 === 0 ? ["found", "todo"] : ["nothing"]),
  );
  const big = await addRow(pat, team, asked.id, { text: "Everything the finance share held", sources });
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  const page = pat.page;
  await expect(techRowById(page, big.id).getByText("Show all 400 queries and actions")).toBeVisible();
  await pencil(techRowById(page, big.id)).click();
  const open = editor(page);
  await expect(open.getByRole("textbox", { name: "Technical question 1" })).toBeFocused();

  // the sources are put away under their counts: typing in the words goes on, with 400 queries behind them
  await expect(open.getByRole("button", { name: "20 queries and actions" })).toHaveCount(SOURCES);
  await expect(open.locator(".plan-ed-step")).toHaveCount(0);
  const typed = " and what left it";
  const words = open.getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially(typed);
  await expect(words).toHaveValue(`Everything the finance share held${typed}`);

  // a source opens on request, and its queries take typing too
  await open.getByRole("button", { name: "20 queries and actions" }).first().click();
  await expect(open.locator(".plan-ed-step")).toHaveCount(STEPS);
  const query = open.getByRole("textbox", { name: "Query or action 20 on Source 1" });
  await query.press("End");
  await query.pressSequentially(" | head 5");
  await expect(query).toHaveValue("source 1 query 20 | head 5");

  // all of them open: 400 queries, and the last one is typed in
  for (let i = 0; i < SOURCES - 1; i++)
    await open.getByRole("button", { name: "20 queries and actions" }).first().click();
  await expect(open.locator(".plan-ed-step")).toHaveCount(SOURCES * STEPS);
  const last = open.getByRole("textbox", { name: "Query or action 20 on Source 20" });
  await last.scrollIntoViewIfNeeded();
  await last.press("End");
  await last.pressSequentially(" | tail 5");
  await expect(last).toHaveValue("source 20 query 20 | tail 5");
  await expect(open.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await pressAndSave(page, "Control+Enter", "PUT", `/plan/rows/${big.id}`);
  await expect(editor(page)).toHaveCount(0);

  // what is stored holds both changes, and no query lost its id or its result
  const stored = await rowNow(pat, team, asked.id, big.id);
  expect(stored.text).toBe(`Everything the finance share held${typed}`);
  expect(stored.sources).toHaveLength(SOURCES);
  expect(stored.sources.flatMap((s) => s.steps.map((k) => k.id))).toEqual(
    big.sources.flatMap((s) => s.steps.map((k) => k.id)),
  );
  expect(stored.sources.flatMap((s) => s.steps.map((k) => k.outcome))).toEqual(
    big.sources.flatMap((s) => s.steps.map((k) => k.outcome)),
  );
  expect(stored.sources[0]!.steps[19]!.what).toBe("source 1 query 20 | head 5");
  expect(stored.sources[19]!.steps[19]!.what).toBe("source 20 query 20 | tail 5");
  expect(await rowsOf(pat, team, asked.id)).toHaveLength(1);
  pat.watcher.expectNone();
});
