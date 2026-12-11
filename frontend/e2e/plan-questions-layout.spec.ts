// The questions on a team's plan, as only a browser with the real stylesheets shows them (SPEC 2.21): at the five widths
// the app supports, by tactic and by priority, on the demo's Blue team 1 and on the heaviest plan the limits allow (every
// tactic with hypotheses, 100 questions or more, long words, an unbroken string of 80 characters, 20 waiting); and the
// questions' dialogs, menus and both views under axe, in both themes. The task, the order and the keyboard are in
// plan-questions.spec.ts.
/// <reference lib="dom" />
import type { Browser, Locator, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, signIn, settle, allow, type Who } from "./fixtures";
import {
  LIST,
  addHypothesis,
  addMenu,
  addQuestion,
  arrange,
  as,
  asMember,
  chooseFromAdd,
  closeOpened,
  list,
  newTeam,
  openAt,
  openMenu,
  onScreen,
  pickFromMenu,
  question,
  requirements,
  showAnswered,
  type Person,
  type RunTeam,
} from "./plan-kit";
import { atEveryWidth, layoutProblems } from "./widths";

test.afterEach(closeOpened);

/** Below this width a question's priority, status, owner and time are on a line under its words (SPEC 2.21). */
const STACKED_BELOW = 860;

/** Nothing in the list reaches past the list's own edge, or runs out of its own box (a long word the box doesn't wrap):
 * the list clips what does, so only this shows a word cut off. */
async function cutOffProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const box = document.querySelector(".plan-list");
    if (!box) return [];
    const edge = box.getBoundingClientRect().right + 1;
    const found = Array.from(box.querySelectorAll<HTMLElement>("*")).filter((e) => {
      const r = e.getBoundingClientRect();
      const runsOut =
        e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible";
      return r.width > 0 && (r.right > edge || runsOut);
    });
    return found.slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${e.className} is cut off by the list's edge`);
  });
}

/** The columns line up down the whole list, under the names over them: each starts at one place for every row. Below 860
 * px the rows stack, and each one's priority, status, owner and time are then under its words, with no names over them. */
async function columnProblems(page: Page): Promise<string[]> {
  return page.evaluate((stackedBelow) => {
    const out: string[] = [];
    const box = document.querySelector(".plan-list");
    if (!box) return out;
    const seen = (e: Element): boolean => e.getClientRects().length > 0;
    if (innerWidth <= stackedBelow) {
      if (Array.from(box.querySelectorAll(".plan-cols")).some(seen))
        out.push("the names of the columns show on a narrow row");
      const rows = Array.from(box.querySelectorAll<HTMLElement>(".plan-q")).filter(seen);
      const flat = rows.filter((r) => {
        const words = r.querySelector(".plan-q-main")!.getBoundingClientRect();
        return r.querySelector(".plan-q-pri")!.getBoundingClientRect().top < words.bottom - 1;
      });
      if (flat.length) out.push(`${flat.length} narrow row(s) keep their priority beside their words`);
      return out;
    }
    for (const name of ["pri", "status", "owner", "updated", "actions"]) {
      const lefts = Array.from(box.querySelectorAll(`.plan-q > .plan-q-${name}`))
        .filter(seen)
        .map((e) => Math.round(e.getBoundingClientRect().left));
      if (lefts.length && Math.max(...lefts) - Math.min(...lefts) > 1)
        out.push(`the ${name} column starts at ${[...new Set(lefts)].sort((a, b) => a - b).join(", ")}`);
    }
    return out;
  }, STACKED_BELOW);
}

/** Everything the plan's list must hold at the width the page is now: no sideways scroll, nothing past the edge or cut
 * off, the columns in line, and the main action in view. */
async function planProblems(page: Page, action: Locator, name: string): Promise<string[]> {
  await page.evaluate(() => document.querySelectorAll(".ws-outlet, main").forEach((e) => (e.scrollTop = 0)));
  return [
    ...(await layoutProblems(page)),
    ...(await cutOffProblems(page)),
    ...(await columnProblems(page)),
    ...(await onScreen(action, name)),
  ];
}

async function teamIdOf(page: Page, name: string): Promise<string> {
  const teams = (await (await page.context().request.get("/v1/teams")).json()) as { id: string; name: string }[];
  return teams.find((t) => t.name === name)!.id;
}

// ---- layout ----

test("the plan's questions hold at every width, by tactic and by priority, on the typical plan", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  await openAt({ page, watcher }, `/app/w/${me.workspaces[0]!.id}/plan`);
  await expect(list(page).getByRole("article").first()).toBeVisible();
  await expect(list(page).getByRole("listitem").filter({ hasText: "Reopened" }).first()).toBeVisible();
  const action = addMenu(page, false);

  const byTactic = await atEveryWidth(page, () => planProblems(page, action, "Suggest for the plan"));
  await arrange(page, "By priority");
  await expect(list(page).getByRole("button", { name: "Move up" }).first()).toBeVisible(); // Lee leads the team
  const byPriority = await atEveryWidth(page, () => planProblems(page, action, "Suggest for the plan"));

  expect(byTactic).toEqual([]);
  expect(byPriority).toEqual([]);
  watcher.expectNone();
});

/** A sentence at the limit's scale, to put in a question and in an answer. */
const LONG =
  "Which of the finance share's folders did the actor read before the archive was built, and did any of them hold card or payroll data that the regulator must be told about within the 72 hours?";
/** One unbroken string of 80 characters. */
const UNBROKEN = "a1b2c3d4".repeat(10);

const HYPOTHESES = 28;
const QUESTIONS = 120;
/** Of them, those still to be answered: a fourth are answered, and a fourth of those reopened (`dress`). */
const STILL_OPEN = 98;
const WAITING = 20;

/** What the i-th hypothesis on the heaviest plan says. */
function hypothesisWords(i: number): string {
  if (i % 7 === 0) return `${LONG} (${i})`;
  return i % 11 === 0 ? `Beacon ${UNBROKEN} (${i})` : `Hypothesis ${i}: host group ${i} was reached`;
}

/** What the i-th question says: now and then a long sentence, or an unbroken string. */
function questionWords(i: number): string {
  if (i % 7 === 0) return `${LONG} (q${i})`;
  return i % 11 === 0 ? `Beacon ${UNBROKEN} (q${i})` : `Question ${i}: which hosts in group ${i} were reached?`;
}

/** Someone on the team with a name that is one long word, to own questions. */
async function longNamedOwner(browser: Browser, team: RunTeam): Promise<string> {
  const admin = await as(browser, "admin");
  const email = `long-${Date.now()}-${test.info().workerIndex}@demo.test`;
  await admin.send("POST", "/admin/users", {
    display_name: UNBROKEN,
    email,
    password: `plan-pass-${Date.now()}`,
    roles: [{ role: "investigator", workspace_id: team.id }],
  });
  return UNBROKEN;
}

/** Answers, owners and reopened questions on the plan, and the questions waiting for approval. */
async function dress(who: { mara: Person; pat: Person }, team: RunTeam, ids: string[], owner: string): Promise<void> {
  const { mara, pat } = who;
  const people = (await (await mara.page.request.get(`/v1/workspaces/${team.id}/plan/people`)).json()) as {
    id: string;
    name: string;
  }[];
  const ownerId = people.find((p) => p.name === owner)!.id;
  for (const [i, id] of ids.entries()) {
    const at = `/workspaces/${team.id}/plan/questions/${id}`;
    if (i % 3 === 0) await mara.send("PUT", `${at}/owner`, { user_id: ownerId });
    if (i % 4 === 0) await mara.send("POST", `${at}/answer`, { text: i % 8 === 0 ? `${LONG} ${LONG}` : UNBROKEN });
    if (i % 16 === 0) await mara.send("POST", `${at}/reopen`, { why: LONG });
  }
  const hyps = (await (await mara.page.request.get(`/v1/workspaces/${team.id}/plan/list`)).json()) as {
    hypotheses: { id: string }[];
  };
  for (let i = 0; i < WAITING; i++)
    await addQuestion(pat, team, {
      text: i % 4 === 0 ? `${LONG} (waiting ${i})` : `Waiting ${i}: ${UNBROKEN}`,
      hypothesis_id: hyps.hypotheses[i % hyps.hypotheses.length]!.id,
      level: i % 2 ? "high" : "low",
    });
}

/** The heaviest plan the limits allow, for a team made for the test: every tactic with hypotheses, more than 100
 * questions under them and under requirements, long words, 20 waiting. */
async function fillTeam(browser: Browser, mara: Person, pat: Person, team: RunTeam): Promise<void> {
  const tactics = (
    (await (await mara.page.request.get(`/v1/workspaces/${team.id}/plan/list`)).json()) as { tactics: { id: string }[] }
  ).tactics.map((t) => t.id);
  const reqs = (await requirements(mara, team)).map((r) => r.id);
  const owner = await longNamedOwner(browser, team);
  const hyps: string[] = [];
  for (let i = 0; i < HYPOTHESES; i++)
    hyps.push(
      await addHypothesis(mara, team, {
        tactic: tactics[i % tactics.length]!,
        text: hypothesisWords(i),
        why: i % 3 === 0 ? LONG : "",
        requirement_ids: reqs.slice(0, i % 4),
      }),
    );
  const ids: string[] = [];
  for (let i = 0; i < QUESTIONS; i++) {
    const under = i % 10 === 9 ? { requirement_id: reqs[i % reqs.length]! } : { hypothesis_id: hyps[i % hyps.length]! };
    ids.push(
      await addQuestion(mara, team, {
        text: questionWords(i),
        level: (["high", "medium", "low"] as const)[i % 3]!,
        ...under,
      }),
    );
  }
  await dress({ mara, pat }, team, ids, owner);
}

test("the heaviest plan's questions hold at every width: by tactic as it opens and unfolded, and by priority", async ({
  browser,
}) => {
  allow(420_000);
  const team = await newTeam(browser, "Heavy team");
  const mara = await as(browser, "mara");
  const pat = await asMember(browser, team, "pat");
  await fillTeam(browser, mara, pat, team);
  await openAt(mara, `/management/plan/${team.id}`);
  const page = mara.page;
  await expect(list(page).getByText(`${WAITING} waiting for approval`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Tactics" }).getByRole("button")).toHaveCount(14);
  const action = addMenu(page, true);

  // as it opens: more than 40 questions, so every tactic is folded
  await expect(list(page).getByRole("article")).toHaveCount(0);
  const folded = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));

  await page.getByRole("button", { name: "Open every tactic" }).click();
  await expect(list(page).getByRole("article")).toHaveCount(HYPOTHESES);
  await expect(list(page).getByRole("button", { name: "More actions" })).toHaveCount(QUESTIONS);
  const unfolded = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));

  await arrange(page, "By priority");
  await showAnswered(page);
  await expect(list(page).getByRole("button", { name: "More actions" })).toHaveCount(QUESTIONS);
  await expect(list(page).getByRole("button", { name: "Move up" })).toHaveCount(STILL_OPEN);
  const byPriority = await atEveryWidth(page, () => planProblems(page, action, "Add to the plan"));

  expect(folded).toEqual([]);
  expect(unfolded).toEqual([]);
  expect(byPriority).toEqual([]);
  for (const who of [mara, pat]) who.watcher.expectNone();
});

// ---- accessibility ----

/** The words of a question that is answered on the demo's Blue team 1, and of one reopened. */
const ANSWERED = "Did anyone else open Invoice_4471.docm";
const REOPENED = "Are there other archives on the file servers";

async function openDemo(page: Page, who: Who, watcher: Parameters<typeof settle>[1]): Promise<void> {
  const context = page.context();
  await signIn(context, who);
  const id = await teamIdOf(page, "Blue team 1");
  await page.goto(who === "mara" ? `/management/plan/${id}` : `/app/w/${id}/plan`);
  await settle(page, watcher);
  await expect(page.getByRole("region", { name: LIST }).getByRole("article").first()).toBeVisible();
}

test("the plan's questions, their dialogs and menus pass axe in both themes, for Management", async ({
  page,
  watcher,
  browserName,
}, info) => {
  allow(240_000);
  await openDemo(page, "mara", watcher);
  const known = loadKnown();
  const where = { user: "mara", browser: browserName };
  const found: A11yViolation[] = [];
  const scan = async (): Promise<void> => void found.push(...(await scanThemes(page, where, known)));

  await scan(); // by tactic: hypotheses with their questions, one reopened, one suggested, a change waiting
  await arrange(page, "By priority");
  await scan(); // by priority, with Move up and Move down
  await addMenu(page, true).click();
  await scan(); // the Add menu
  await page.keyboard.press("Escape");
  await chooseFromAdd(page, true, "Add a question");
  await scan(); // adding a question, with the list of what it can sit under
  await page.keyboard.press("Escape");

  await showAnswered(page);
  const answered = question(page, ANSWERED);
  await openMenu(answered);
  await scan(); // a row's menu
  await page.keyboard.press("Escape");
  await pickFromMenu(answered, "Answer again");
  await scan(); // answering
  await page.keyboard.press("Escape");
  await pickFromMenu(question(page, REOPENED), "Answer again");
  await expect(page.getByRole("dialog", { name: "Answer again" }).getByText("Not actually answered")).toBeVisible();
  await scan(); // answering one that was reopened: why it was
  await page.keyboard.press("Escape");
  await pickFromMenu(answered, "Change the owner");
  await expect(
    page.getByRole("dialog", { name: "Change the owner" }).getByRole("combobox", { name: "Owner" }),
  ).toBeVisible();
  await scan(); // the owner
  await page.keyboard.press("Escape");
  await pickFromMenu(answered, "Not actually answered…");
  await scan(); // not actually answered
  await page.keyboard.press("Escape");
  await pickFromMenu(answered, "Remove…");
  await scan(); // the confirmation
  await page.getByRole("button", { name: "Cancel" }).click();

  save(info, "plan-questions-management", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  watcher.expectNone();
});

test("the plan's questions and the dialogs of a suggestion pass axe in both themes, for a hunter", async ({
  page,
  watcher,
  browserName,
}, info) => {
  allow(180_000);
  await openDemo(page, "alice", watcher);
  const known = loadKnown();
  const where = { user: "alice", browser: browserName };
  const found: A11yViolation[] = [];
  const scan = async (): Promise<void> => void found.push(...(await scanThemes(page, where, known)));

  await scan(); // by tactic
  await arrange(page, "By priority");
  await scan(); // by priority, with no Move buttons
  await addMenu(page, false).click();
  await scan();
  await page.keyboard.press("Escape");
  await chooseFromAdd(page, false, "Suggest a question");
  await scan(); // suggesting
  await page.keyboard.press("Escape");
  await showAnswered(page);
  await openMenu(question(page, ANSWERED));
  await scan(); // a hunter's menu: a change to suggest, and not actually answered
  await page.keyboard.press("Escape");
  await pickFromMenu(question(page, ANSWERED), "Suggest a change");
  await scan(); // suggesting a change
  await page.keyboard.press("Escape");

  save(info, "plan-questions-hunter", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  watcher.expectNone();
});
