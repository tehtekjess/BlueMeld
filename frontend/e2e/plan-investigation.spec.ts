// A question's investigation plan (SPEC 2.21): a hunter breaks a question down with no investigation at all, from the
// keyboard alone, while Management watches it grow and answers the question; the Intel cell works on it from its own
// console; Management reads, and another team's hunter finds nothing. The addresses and the many queries are in
// plan-investigation-places.spec.ts, two people at one technical question in plan-investigation-meanwhile.spec.ts,
// leaving with something typed in plan-investigation-leaving.spec.ts, the layout and accessibility in
// plan-investigation-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Locator } from "@playwright/test";
import { test, expect, allow, settle } from "./fixtures";
import { as, asMember, clickForToast, closeOpened, newTeam, openAt, question } from "./plan-kit";
import {
  aQuestion,
  addRow,
  attempt,
  editor,
  entry,
  entryBox,
  HUNTER_AT,
  INTEL_AT,
  MANAGEMENT_AT,
  openQuestionAt,
  pencil as pencilOf,
  PLAN_AT,
  pressAndSave,
  primary,
  rowNow,
  rowsOf,
  sentBack,
  small,
  tally,
  techRow,
  typeInEntry,
} from "./plan-tech-kit";

test.afterEach(closeOpened);

// ---- the task: a hunter breaks a question down, Management reads it and answers ----

test("a hunter follows a question's words to its page and breaks it down from the keyboard alone, records results and answers each technical question; Management sees every change without a reload, has nothing it can't use, and answers the question, and the hunter sees that", async ({
  browser,
}) => {
  allow(360_000);
  const team = await newTeam(browser, "Breakdown team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const [page, boss] = [pat.page, mara.page];

  // Management opens its page of the question first: nothing is written yet, and it has nothing to write with
  await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
  await expect(boss.getByText("No technical questions yet")).toBeVisible();
  await expect(boss.getByText("The team writes them here, with where it looks and what it finds.")).toBeVisible();
  await expect(entry(boss)).toHaveCount(0);
  await expect(boss.getByRole("button", { name: "Add a technical question" })).toHaveCount(0);
  await expect(primary(boss)).toHaveText("Write the answer");

  // Pat follows the question's words on the plan to its page
  await openAt(pat, PLAN_AT(team));
  await question(page, asked.words).getByRole("link", { name: asked.words }).click();
  await expect(page).toHaveURL(new RegExp(`${HUNTER_AT(team, asked.id)}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await expect(page.getByText("No technical questions yet")).toBeVisible();
  await expect(page.getByText("Write the first one below")).toBeVisible();
  await expect(page.getByText("Not answered yet.")).toBeVisible();
  await expect(page.getByText(/Management or the .+ cell writes the answer from what the team finds\./)).toBeVisible();
  await expect(primary(page)).toHaveText("Add a technical question"); // the one thing to do, for someone who can't answer
  await expect(page.getByRole("button", { name: "Write the answer" })).toHaveCount(0);

  // the button puts the cursor in the line at the foot; Tab moves across, Shift+Enter starts a line in the query
  await primary(page).click();
  await typeInEntry(page, {
    text: "Did the archive leave the network?",
    ttps: "t1560.001, T1041",
    source: "Proxy logs",
    what: ["index=proxy bytes_out>1000000000", "| stats count by dest"],
    lookingFor: "Large uploads to a host nobody uses",
  });
  await pressAndSave(page, "Enter", "POST", `/questions/${asked.id}/rows`);
  const first = techRow(page, "Did the archive leave the network?");
  await expect(first).toBeVisible();
  await expect(first.locator(".plan-tech-query")).toHaveText(
    "index=proxy bytes_out>1000000000\n| stats count by dest",
    {
      useInnerText: true,
    },
  );
  await expect(first.getByText("T1560.001")).toBeVisible();
  await expect(first.getByText("T1041")).toBeVisible();
  await expect(first.getByText("Large uploads to a host nobody uses")).toBeVisible();
  await expect(first.getByText("Open", { exact: true })).toBeVisible();
  await expect(entryBox(page, "Technical question")).toHaveValue(""); // the line is empty and the cursor is back at its start
  await expect(entryBox(page, "Technical question")).toBeFocused();
  await expect(tally(page)).toHaveText("1 technical question · 0 answered · 1 query or action: 1 not started");

  // Management sees it, without a reload
  await expect(techRow(boss, "Did the archive leave the network?")).toBeVisible();
  await expect(tally(boss)).toHaveText("1 technical question · 0 answered · 1 query or action: 1 not started");
  await expect(boss.getByText("Not answered yet. 0 of 1 technical question answered so far.")).toBeVisible();

  // words alone are a technical question; its source and queries can follow
  const says = page.locator(".plan-tech-entry [role='status']");
  await page.keyboard.type("Which accounts used the archive tool?");
  await page.keyboard.press("Enter");
  const second = techRow(page, "Which accounts used the archive tool?");
  await expect(second.getByText("No sources yet.")).toBeVisible();
  await expect(entryBox(page, "Technical question")).toBeFocused();

  // what is missing is said at the line's end, its box outlined and given the cursor, and what was typed stays
  await typeInEntry(page, { text: "Who else could reach FS-01?", what: ["Get-ADGroupMember"] });
  await page.keyboard.press("Enter");
  await expect(says).toHaveText("Name the source to look in.");
  await expect(entryBox(page, "Source")).toBeFocused();
  await expect(entryBox(page, "Source")).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.type("Active Directory");
  await expect(says).toHaveText("Tab moves across. Enter adds it, and Ctrl+Enter opens it for more."); // typing puts it right
  await entryBox(page, "Query or action").fill("");
  await entryBox(page, "Looking for").fill("only what it looks for");
  await page.keyboard.press("Enter");
  await expect(says).toHaveText("Write what to run, in every query or action.");
  await expect(entryBox(page, "Query or action")).toBeFocused();
  await entryBox(page, "TTP").fill("abc");
  await page.keyboard.press("Enter");
  await expect(says).toHaveText("Write a TTP as a technique's ID, such as T1059 or T1059.001, and not “ABC”.");
  await expect(entryBox(page, "TTP")).toBeFocused();
  await expect(entryBox(page, "Technical question")).toHaveValue("Who else could reach FS-01?");
  expect(await rowsOf(pat, team, asked.id)).toHaveLength(2); // nothing of that was sent

  // with it put right, Ctrl+Enter adds the third and opens it for more
  await entryBox(page, "TTP").fill("");
  await entryBox(page, "Query or action").fill("Get-ADGroupMember -Identity FS01-finance");
  await entryBox(page, "Looking for").press("Control+Enter");
  const open = editor(page);
  await expect(open).toBeVisible();
  await expect(open.getByRole("textbox", { name: "Technical question 3" })).toHaveValue("Who else could reach FS-01?");
  await expect(open.getByRole("textbox", { name: "Technical question 3" })).toBeFocused();
  await open
    .getByRole("textbox", { name: "Why it is asked (optional)" })
    .fill("The share's permissions were changed that week");
  await open.getByRole("button", { name: "Add a source" }).click();
  await page.keyboard.type("Share permissions export"); // the new source takes the cursor
  await page.keyboard.press("Tab");
  await page.keyboard.type("Exported once a day, so changes between runs are lost"); // what is missing from it
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab"); // past its Remove
  await page.keyboard.type("icacls \\\\FS-01\\finance /t");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Everyone with write access");
  await page.keyboard.press("Enter"); // in Looking for, Enter starts another query
  await page.keyboard.type("icacls \\\\FS-01\\payroll /t");
  await pressAndSave(page, "Control+Enter", "PUT", "/plan/rows/");
  await expect(open).toHaveCount(0);
  const third = techRow(page, "Who else could reach FS-01?");
  await expect(third.getByText("Why: The share's permissions were changed that week")).toBeVisible();
  await expect(third.getByText("Share permissions export")).toBeVisible();
  await expect(third.getByText("Exported once a day, so changes between runs are lost")).toBeVisible();
  await expect(third.getByText("icacls \\\\FS-01\\payroll /t")).toBeVisible();
  await expect(third.locator(".plan-tech-text")).toBeFocused(); // saved: its words have the cursor
  await expect(tally(page)).toContainText("3 technical questions · 0 answered · 4 queries and actions: 4 not started");
  await expect(tally(boss)).toContainText("3 technical questions · 0 answered · 4 queries and actions: 4 not started");

  // Management has nothing there that it can't use: it reads the grid, and has no pencil, no Record and no Answer
  const reads = boss.locator(".plan-tech");
  await expect(reads.getByText("Share permissions export")).toBeVisible();
  for (const name of ["Edit the technical question", "Record the result", "Add a source", "Add a technical question"])
    await expect(reads.getByRole("button", { name })).toHaveCount(0);
  await expect(reads.getByRole("button", { name: "Answer", exact: true })).toHaveCount(0);
  await expect(boss.getByRole("button", { name: "Add a technical question" })).toHaveCount(0);

  // a result is recorded from its cell, by Ctrl+Enter, without opening the technical question
  await first.getByRole("button", { name: "Record the result" }).click();
  await expect(first.getByRole("combobox", { name: "Result" })).toBeFocused();
  await expect(first.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await first.getByRole("combobox", { name: "Result" }).selectOption({ label: "Found something" });
  await first.getByRole("textbox", { name: "Note" }).fill("14 GB to 203.0.113.9 at 02:14");
  await pressAndSave(page, "Control+Enter", "PATCH", "/plan/steps/");
  await expect(first.getByText("Found something", { exact: true })).toBeVisible();
  await expect(first.getByText("14 GB to 203.0.113.9 at 02:14")).toBeVisible();
  await expect(first.getByText("Pat Planner")).toBeVisible();
  await expect(first.getByText("In progress", { exact: true })).toBeVisible();
  const firstForBoss = techRow(boss, "Did the archive leave the network?");
  await expect(firstForBoss.getByText("Found something", { exact: true })).toBeVisible();
  await expect(firstForBoss.getByText("In progress", { exact: true })).toBeVisible();
  await expect(tally(boss)).toContainText("4 queries and actions: 1 found something, 3 not started");

  // none of the third's queries could be checked: it is blocked
  for (let n = 0; n < 3; n++) await recordResult(third, n, "Couldn't check", `No access, try ${n + 1}`);
  await expect(third.getByText("Blocked", { exact: true })).toBeVisible();
  await expect(techRow(boss, "Who else could reach FS-01?").getByText("Blocked", { exact: true })).toBeVisible();
  await expect(tally(boss)).toContainText("4 queries and actions: 1 found something, 3 couldn't check");

  // each is answered, the first with the button, the others by Ctrl+Enter; a box with nothing in it can't be saved
  await first.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(first.getByRole("textbox", { name: "Answer" })).toBeFocused();
  await expect(first.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await first.getByRole("textbox", { name: "Answer" }).fill("Yes: 14 GB to a host nobody uses, from FS-01.");
  await first.getByRole("button", { name: "Save", exact: true }).click();
  await expect(first.getByText("Yes: 14 GB to a host nobody uses, from FS-01.")).toBeVisible();
  await expect(first.getByText("Answered", { exact: true })).toBeVisible();
  await expect(second.getByRole("button", { name: "Answer", exact: true })).toBeVisible();
  await expect(page.getByText("1 of 3 technical questions answered so far.")).toBeVisible();
  await expect(tally(boss)).toContainText("3 technical questions · 1 answered");
  for (const [row, said] of [
    [second, "Pat, Lena and Lena's deputy: a service account is not among them."],
    [third, "Only the finance team and the service account."],
  ] as const) {
    await row.getByRole("button", { name: "Answer", exact: true }).click();
    await row.getByRole("textbox", { name: "Answer" }).fill(said);
    await pressAndSave(page, "Control+Enter", "PUT", "/answer");
    await expect(row.getByText(said)).toBeVisible();
  }
  await expect(page.getByText("3 of 3 technical questions answered so far.")).toBeVisible();
  await expect(boss.getByText("3 of 3 technical questions answered so far.")).toBeVisible();
  await expect(tally(boss)).toContainText("3 technical questions · 3 answered");
  await expect(reads.getByRole("button", { name: "Edit the answer" })).toHaveCount(0);
  const stored = await rowsOf(pat, team, asked.id);
  expect(stored.map((r) => r.answer?.text)).toEqual([
    "Yes: 14 GB to a host nobody uses, from FS-01.",
    "Pat, Lena and Lena's deputy: a service account is not among them.",
    "Only the finance team and the service account.",
  ]);

  // Management answers the question from what the team found; Pat's page shows it without a reload
  await expect(boss.getByRole("button", { name: "Write the answer" })).toBeEnabled();
  await boss.getByRole("button", { name: "Write the answer" }).click();
  const dialog = boss.getByRole("dialog", { name: "Write the answer" });
  const final = "Yes. 14 GB left through the proxy at 02:14 from FS-01, and only the service account could reach it.";
  await dialog.getByRole("textbox", { name: "Answer", exact: true }).fill(final);
  await clickForToast(dialog.getByRole("button", { name: "Save the answer" }), boss, "Answer saved");
  await expect(boss.getByRole("region", { name: "Answer", exact: true }).getByText(final)).toBeVisible();
  await expect(page.getByRole("region", { name: "Answer", exact: true }).getByText(final)).toBeVisible();
  await expect(page.getByText("Not answered yet.")).toHaveCount(0);
  await expect(page.locator(".plan-question-facts").getByText("Answered", { exact: true })).toBeVisible();
  await expect(primary(boss)).toHaveCount(0); // nothing more is the thing to do: answered, and the rest is not primary

  // the plan says how far it came, under the question's words, and the way back leads to it
  await page.getByRole("link", { name: /^Plan · / }).click();
  const onPlan = question(page, asked.words);
  await expect(onPlan).toContainText("3 of 3 technical questions answered");
  await expect(onPlan.getByRole("link", { name: asked.words })).toBeFocused();
  for (const who of [pat, mara]) who.watcher.expectNone();
});

/** Record what came of the query that is `n`th in the row, from its cell. */
async function recordResult(row: Locator, n: number, label: string, note: string): Promise<void> {
  const page = row.page();
  await row.getByRole("button", { name: "Record the result" }).nth(n).click();
  await row.getByRole("combobox", { name: "Result" }).selectOption({ label });
  await row.getByRole("textbox", { name: "Note" }).fill(note);
  await pressAndSave(page, "Control+Enter", "PATCH", "/plan/steps/");
  await expect(row.getByRole("combobox", { name: "Result" })).toHaveCount(0);
}

// ---- who can do what ----

test("the Intel cell works on an investigation plan from its own console, in step with the team's page; Management's writes are refused; another team's hunter finds nothing", async ({
  browser,
}) => {
  allow(300_000);
  const team = await newTeam(browser, "Roles team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const mine = await addRow(
    pat,
    team,
    asked.id,
    small("Which host held the archive?", "EDR", "FileCreate where name=*.7z"),
  );
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));

  // Ian, of the Intel cell, adds one, records a result on Pat's and answers it: from the Intel console
  const ian = await as(browser, "ian");
  await openQuestionAt(ian, INTEL_AT(team, asked.id));
  const ians = ian.page;
  await expect(ians.getByRole("heading", { level: 1 })).toHaveText(asked.words);
  await expect(primary(ians)).toHaveText("Write the answer"); // the Intel cell answers the question
  await ians.getByRole("button", { name: "Add a technical question" }).click();
  await typeInEntry(ians, {
    text: "Was the archive moved off FS-01?",
    source: "Firewall",
    what: ["dest_ip=203.0.113.9"],
  });
  await ians.keyboard.press("Enter");
  await expect(techRow(ians, "Was the archive moved off FS-01?")).toBeVisible();
  await expect(techRow(pat.page, "Was the archive moved off FS-01?")).toBeVisible(); // and Pat's page has it, unasked
  const pats = techRow(ians, "Which host held the archive?");
  await pats.getByRole("button", { name: "Record the result" }).click();
  await pats.getByRole("combobox", { name: "Result" }).selectOption({ label: "Nothing found" });
  await pressAndSave(ians, "Control+Enter", "PATCH", "/plan/steps/");
  await expect(
    techRow(pat.page, "Which host held the archive?").getByText("Nothing found", { exact: true }),
  ).toBeVisible();
  await pats.getByRole("button", { name: "Answer", exact: true }).click();
  await pats.getByRole("textbox", { name: "Answer" }).fill("FS-01, in the Finance share.");
  await pressAndSave(ians, "Control+Enter", "PUT", "/answer");
  await expect(
    techRow(pat.page, "Which host held the archive?").getByText("FS-01, in the Finance share."),
  ).toBeVisible();
  await pencilOf(pats).click(); // and edits, in its place
  await expect(editor(ians)).toBeVisible();
  await editor(ians).getByRole("textbox", { name: "Why it is asked (optional)" }).fill("It names the host to image");
  await pressAndSave(ians, "Control+Enter", "PUT", `/plan/rows/${mine.id}`);
  await expect(
    techRow(pat.page, "Which host held the archive?").getByText("Why: It names the host to image"),
  ).toBeVisible();
  const stored = await rowNow(pat, team, asked.id, mine.id);
  expect(stored.sources[0]!.steps[0]!.outcome).toBe("nothing"); // the result stayed with its query through the save
  expect(stored.answer?.text).toBe("FS-01, in the Finance share.");

  // Management reads it, and what it tries to write is refused with the reason
  await openQuestionAt(mara, MANAGEMENT_AT(team, asked.id));
  await expect(
    techRow(mara.page, "Which host held the archive?").getByText("FS-01, in the Finance share."),
  ).toBeVisible();
  const base = `/workspaces/${team.id}/plan`;
  const step = stored.sources[0]!.steps[0]!.id;
  const refused = [
    await attempt(mara, "POST", `${base}/questions/${asked.id}/rows`, { text: "A technical question" }),
    await attempt(mara, "PUT", `${base}/rows/${mine.id}`, { ...sentBack(stored), text: "Changed" }),
    await attempt(mara, "DELETE", `${base}/rows/${mine.id}`),
    await attempt(mara, "PUT", `${base}/rows/${mine.id}/answer`, { text: "No" }),
    await attempt(mara, "PATCH", `${base}/steps/${step}`, { outcome: "found" }),
  ];
  for (const r of refused) {
    expect(r.status).toBe(403);
    expect(r.text).toMatch(/Only the team and the .+ work on an investigation plan/);
  }
  expect((await rowsOf(pat, team, asked.id)).map((r) => r.text)).toEqual([
    "Which host held the archive?",
    "Was the archive moved off FS-01?",
  ]);

  // a hunter of another team finds no such question, by its address on their own team or on this one
  const other = await newTeam(browser, "Other roles team");
  const stranger = await asMember(browser, other, "pat");
  await stranger.page.goto(HUNTER_AT(other, asked.id));
  await settle(stranger.page, stranger.watcher);
  await expect(stranger.page.getByText("Question not found")).toBeVisible();
  await expect(
    stranger.page.getByText("It isn't on this plan. It may have been taken off, or the link may be wrong."),
  ).toBeVisible();
  await expect(stranger.page.getByRole("link", { name: "Back to the plan" })).toBeVisible();
  await expect(stranger.page.getByText("Which host held the archive?")).toHaveCount(0);
  const theirs = await stranger.page.request.get(`/v1${base}/questions/${asked.id}/rows`);
  expect(theirs.status()).toBe(404);
  await stranger.page.goto(HUNTER_AT(team, asked.id)); // this team's address, which isn't theirs
  await settle(stranger.page, stranger.watcher);
  await expect(stranger.page.getByText(/That .+ is not available to you\./)).toBeVisible();
  await expect(stranger.page.getByText("Which host held the archive?")).toHaveCount(0);
  await expect(stranger.page.getByText("Was the archive moved off FS-01?")).toHaveCount(0);
  for (const who of [pat, ian, mara]) who.watcher.expectNone();
});
