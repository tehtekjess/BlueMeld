// Two people at one technical question (SPEC 2.21): one is editing it, or writing a result or an answer on it, while the
// other saves it, records a result on it, answers it or removes it. A live update never takes the cursor, closes what is
// open or changes what is typed; what was typed joins what the other did, and what is stored at the end holds both.
// The journeys are in plan-investigation.spec.ts, the layout in plan-investigation-layout.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Browser } from "@playwright/test";
import { test, expect, allow } from "./fixtures";
import { as, asMember, closeOpened, newTeam } from "./plan-kit";
import {
  aQuestion,
  addRow,
  editor,
  expectNoneBut,
  HUNTER_AT,
  openQuestionAt,
  pencil,
  pressAndSave,
  record,
  rowNow,
  rowsOf,
  saveAs,
  tally,
  techRow,
  techRowById,
  type Row,
  type RowIn,
} from "./plan-tech-kit";

test.afterEach(closeOpened);

const BASE_TEXT = "Which hosts did the archive reach?";

/** A technical question with two sources and three queries, two on the first. */
function baseRow(): RowIn {
  return {
    text: BASE_TEXT,
    why: "To size the scope",
    ttps: ["T1560"],
    sources: [
      {
        name: "Proxy logs",
        gap: "Kept 7 days",
        steps: [
          { what: "index=proxy a", looking_for: "upload" },
          { what: "index=proxy b", looking_for: "download" },
        ],
      },
      { name: "EDR", steps: [{ what: "FileCreate *.7z", looking_for: "archive on disk" }] },
    ],
  };
}

/** A team with Pat and Lena both at the question's page, and a technical question for them to work on. */
async function twoAtOne(browser: Browser, base: RowIn = baseRow()) {
  const team = await newTeam(browser, "Meanwhile team");
  const mara = await as(browser, "mara");
  const asked = await aQuestion(mara, team);
  const pat = await asMember(browser, team, "pat");
  const lena = await asMember(browser, team, "lena");
  const row = await addRow(pat, team, asked.id, base);
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  await openQuestionAt(lena, HUNTER_AT(team, asked.id));
  return { team, asked, pat, lena, row, open: techRowById(pat.page, row.id) };
}

/** The ids of the queries of the technical question in the order of baseRow: a, b and the one on the EDR. */
function queriesOf(row: Row): [string, string, string] {
  return [row.sources[0]!.steps[0]!.id, row.sources[0]!.steps[1]!.id, row.sources[1]!.steps[0]!.id];
}

/** The refusals of a save that came second, and of one for a technical question that is gone: the page is to take them. */
const REFUSED = /(PUT|PATCH) \/v1\/.+\/(rows|steps)\/.+ -> (404|409)$/;

// ---- somebody saves it while it is open ----

test("a technical question saved by somebody else while it is open for editing keeps what was typed, lists what changed, and saves both people's changes", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, lena, row, open: reading } = await twoAtOne(browser);
  const page = pat.page;

  // Pat changes the words, a query, takes out another and adds a source
  await pencil(reading).click();
  const open = editor(page);
  const words = open.getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially(" — by Pat");
  const proxy = open.getByRole("group", { name: "Source 1", exact: true });
  await proxy.getByRole("textbox", { name: "Query or action 1 on Proxy logs" }).fill("index=proxy a | stats count");
  await proxy.getByRole("button", { name: "Remove query or action 2 on Proxy logs" }).click();
  await open.getByRole("button", { name: "Add a source" }).click();
  const firewall = open.getByRole("group", { name: "Source 3", exact: true });
  await firewall.getByRole("textbox", { name: "Source", exact: true }).fill("Firewall");
  const firewallQuery = firewall.getByRole("textbox", { name: /^Query or action 1 on / });
  await firewallQuery.fill("dest_ip=203.0.113.9");
  await expect(open.locator(".plan-ed-meanwhile")).toHaveCount(0);

  // Lena saves it from her own page: the words (which Pat changed too), why, a query's looking-for (Pat changed its
  // query), the query Pat took out, a new query, and what is missing from the EDR
  await saveAs(lena, team, row, (s) => {
    s.text = "Which hosts did the archive reach, and when?";
    s.why = "To size the scope and the dates";
    s.sources[0]!.steps[0]!.looking_for = "uploads over 1 GB";
    s.sources[0]!.steps[1]!.what = "index=proxy b | head 10";
    s.sources[0]!.steps.push({ what: "index=proxy c", looking_for: "" });
    s.sources[1]!.gap = "No sensor on 3 hosts";
  });
  await expect(techRow(lena.page, "and when?")).toBeVisible(); // her page shows her save, and not Pat's open editor

  // nothing typed is lost, nothing is closed, the cursor stays where it was, and Pat is told
  const note = open.locator(".plan-ed-meanwhile");
  await expect(note).toContainText(
    "Somebody changed this technical question while you were editing it. What you typed is kept.",
  );
  await expect(open).toBeVisible();
  await expect(words).toHaveValue(`${BASE_TEXT} — by Pat`);
  await expect(firewallQuery).toHaveValue("dest_ip=203.0.113.9");
  await expect(firewallQuery).toBeFocused();
  await expect(proxy.getByRole("textbox", { name: "Query or action 1 on Proxy logs" })).toHaveValue(
    "index=proxy a | stats count",
  );
  await expect(open.getByRole("textbox", { name: "Why it is asked (optional)" })).toHaveValue("To size the scope"); // not brought in yet

  // See what changed: their changes come in with his, and the list says what they were
  await note.getByRole("button", { name: "See what changed" }).click();
  const seen = open.locator(".plan-ed-seen");
  await expect(seen).toContainText("Their changes are in here now, with yours. Check them, then save.");
  const item = (text: string) => seen.getByRole("listitem").filter({ hasText: text });
  await expect(item("and when?")).toContainText("You changed it too, and yours is kept.");
  await expect(item("and the dates")).not.toContainText("You changed it too");
  await expect(item("uploads over 1 GB")).toContainText("You changed it too, and yours is kept.");
  await expect(item("index=proxy b | head 10")).toContainText("You took it out, so it goes when you save.");
  await expect(item("index=proxy c")).toContainText("Query or action on Proxy logs added:");
  await expect(item("No sensor on 3 hosts")).toContainText("Source:");
  await expect(seen.getByRole("listitem")).toHaveCount(6);
  // what is in the form now: his words and his query, their why, their looking-for, their new query, their EDR note
  await expect(words).toHaveValue(`${BASE_TEXT} — by Pat`);
  await expect(open.getByRole("textbox", { name: "Why it is asked (optional)" })).toHaveValue(
    "To size the scope and the dates",
  );
  await expect(proxy.getByRole("textbox", { name: "Query or action 1 on Proxy logs" })).toHaveValue(
    "index=proxy a | stats count",
  );
  await expect(proxy.getByRole("textbox", { name: "Looking for 1 on Proxy logs" })).toHaveValue("uploads over 1 GB");
  await expect(proxy.getByRole("textbox", { name: "Query or action 2 on Proxy logs" })).toHaveValue("index=proxy c");
  await expect(proxy.getByRole("textbox", { name: /^Query or action \d on Proxy logs$/ })).toHaveCount(2);
  await expect(
    open
      .getByRole("group", { name: "Source 2", exact: true })
      .getByRole("textbox", { name: "What is missing from it (optional)" }),
  ).toHaveValue("No sensor on 3 hosts");
  await expect(firewallQuery).toHaveValue("dest_ip=203.0.113.9");

  // Save saves both: the store holds Lena's and Pat's changes, with every kept query still its own
  await words.focus(); // the button that was pressed has gone, and Ctrl+Enter is a key of the form
  await pressAndSave(page, "Control+Enter", "PUT", `/plan/rows/${row.id}`);
  await expect(editor(page)).toHaveCount(0);
  const stored = await rowNow(pat, team, asked.id, row.id);
  const [a, , c] = queriesOf(row);
  expect(stored.text).toBe(`${BASE_TEXT} — by Pat`);
  expect(stored.why).toBe("To size the scope and the dates");
  expect(stored.sources.map((s) => [s.name, s.gap])).toEqual([
    ["Proxy logs", "Kept 7 days"],
    ["EDR", "No sensor on 3 hosts"],
    ["Firewall", ""],
  ]);
  expect(stored.sources[0]!.steps.map((k) => [k.id === a ? "a" : "new", k.what, k.looking_for])).toEqual([
    ["a", "index=proxy a | stats count", "uploads over 1 GB"],
    ["new", "index=proxy c", ""],
  ]);
  expect(stored.sources[1]!.steps[0]!.id).toBe(c);
  expect(stored.sources[2]!.steps.map((k) => k.what)).toEqual(["dest_ip=203.0.113.9"]);
  await expect(techRow(lena.page, "by Pat")).toBeVisible(); // and Lena's page shows both, unasked
  await expect(techRow(lena.page, "by Pat").getByText("Firewall")).toBeVisible();
  for (const who of [pat, lena]) who.watcher.expectNone();
});

test("a save that comes second is refused and shows what changed, nothing is stored of it, and saving again keeps both", async ({
  browser,
}) => {
  allow(240_000);
  const { team, asked, pat, lena, row } = await twoAtOne(browser);
  const page = pat.page;
  await pencil(techRowById(page, row.id)).click();
  const open = editor(page);
  const words = open.getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially(" — by Pat");
  await saveAs(lena, team, row, (s) => (s.why = "To size the scope and the dates"));
  await expect(open.locator(".plan-ed-meanwhile")).toContainText("Somebody changed this technical question");

  // Save, without having looked: the server refuses it, and the page brings the change in, as See what changed does
  const refused = page.waitForResponse((r) => r.request().method() === "PUT" && r.status() === 409);
  await page.keyboard.press("Control+Enter");
  await refused;
  await expect(open.locator(".plan-ed-seen")).toContainText("Their changes are in here now, with yours.");
  await expect(open.locator(".plan-ed-seen").getByRole("listitem")).toHaveCount(1);
  await expect(open.getByRole("textbox", { name: "Why it is asked (optional)" })).toHaveValue(
    "To size the scope and the dates",
  );
  await expect(words).toHaveValue(`${BASE_TEXT} — by Pat`);
  const kept = await rowNow(pat, team, asked.id, row.id);
  expect(kept.text).toBe(BASE_TEXT); // nothing of Pat's was stored by the refused save
  await pressAndSave(page, "Control+Enter", "PUT", `/plan/rows/${row.id}`);
  await expect(editor(page)).toHaveCount(0);
  const stored = await rowNow(pat, team, asked.id, row.id);
  expect([stored.text, stored.why]).toEqual([`${BASE_TEXT} — by Pat`, "To size the scope and the dates"]);
  expectNoneBut(pat, REFUSED);
  lena.watcher.expectNone();
});

// ---- somebody records a result, answers it or removes it ----

test("a result recorded on a technical question that is open for editing shows in it and in the list of what changed, and saving keeps the result", async ({
  browser,
}) => {
  allow(240_000);
  const { team, asked, pat, lena, row } = await twoAtOne(browser);
  const page = pat.page;
  const [a] = queriesOf(row);
  await pencil(techRowById(page, row.id)).click();
  const open = editor(page);
  const words = open.getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially(" — by Pat");

  await record(lena, team, a, { outcome: "found", note: "14 GB to 203.0.113.9" });
  await expect(open.locator(".plan-ed-meanwhile")).toContainText("Somebody changed this technical question");
  await expect(open.locator(".plan-ed-result").first()).toContainText("Found something"); // the badge of its query follows
  await expect(words).toBeFocused();
  await open.getByRole("button", { name: "See what changed" }).click();
  const change = open.locator(".plan-ed-seen").getByRole("listitem");
  await expect(change).toHaveCount(1);
  await expect(change).toContainText("Result on Proxy logs:");
  await expect(change).toContainText("Found something");
  await expect(change).toContainText("14 GB to 203.0.113.9");
  await expect(change).not.toContainText("You changed it too");
  await words.focus();
  await pressAndSave(page, "Control+Enter", "PUT", `/plan/rows/${row.id}`);
  const stored = await rowNow(pat, team, asked.id, row.id);
  expect(stored.text).toBe(`${BASE_TEXT} — by Pat`);
  expect(stored.sources[0]!.steps[0]).toMatchObject({ id: a, outcome: "found", note: "14 GB to 203.0.113.9" });
  await expect(techRowById(page, row.id).getByText("14 GB to 203.0.113.9")).toBeVisible();
  pat.watcher.expectNone();
});

test("a technical question that somebody removes while it is open for editing stays as typed, and Add it again puts it back as written", async ({
  browser,
}) => {
  allow(240_000);
  const { team, asked, pat, lena, row } = await twoAtOne(browser);
  const page = pat.page;
  await pencil(techRowById(page, row.id)).click();
  const open = editor(page);
  const words = open.getByRole("textbox", { name: "Technical question 1" });
  await words.press("End");
  await words.pressSequentially(" — by Pat");
  await expect(open.getByRole("button", { name: /^Remove this technical question/ })).toBeVisible();

  await lena.send("DELETE", `/workspaces/${team.id}/plan/rows/${row.id}`);
  await expect(open.locator(".plan-ed-meanwhile")).toContainText(
    "Somebody removed this technical question while you were editing it. You can add it again, as you have written it here.",
  );
  await expect(open).toBeVisible();
  await expect(words).toHaveValue(`${BASE_TEXT} — by Pat`);
  await expect(words).toBeFocused();
  await expect(open.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(open.getByRole("button", { name: /^Remove this technical question/ })).toHaveCount(0);
  expect(await rowsOf(pat, team, asked.id)).toEqual([]);

  await pressAndSave(page, "Control+Enter", "POST", `/questions/${asked.id}/rows`); // Ctrl+Enter is Add it again
  await expect(editor(page)).toHaveCount(0);
  const again = await rowsOf(pat, team, asked.id);
  expect(again).toHaveLength(1);
  expect(again[0]!.id).not.toBe(row.id);
  expect(again[0]!.text).toBe(`${BASE_TEXT} — by Pat`);
  expect(again[0]!.sources.map((s) => s.name)).toEqual(["Proxy logs", "EDR"]);
  await expect(techRow(page, "by Pat").getByText("Proxy logs")).toBeVisible();
  await expect(tally(lena.page)).toContainText("1 technical question"); // and Lena's page has it back
  pat.watcher.expectNone();
});

test("a result being written stays open as typed when somebody else records one, answers the technical question or removes it, and saving it says if it is gone", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, lena, row } = await twoAtOne(browser);
  const page = pat.page;
  const [, , c] = queriesOf(row);
  const reading = techRowById(page, row.id);

  // somebody records a result on the query while Pat writes one: told, and nothing typed changes
  const cell = reading.locator(".plan-tech-step").nth(2);
  await cell.getByRole("button", { name: "Record the result" }).click();
  await cell.getByRole("combobox", { name: "Result" }).selectOption({ label: "Nothing found" });
  await cell.getByRole("textbox", { name: "Note" }).fill("Pat looked: nothing");
  await record(lena, team, c, { outcome: "found", note: "Lena found it" });
  await expect(cell.getByText("Lena Lead recorded “Found something” meanwhile: “Lena found it”.")).toBeVisible();
  await expect(cell.getByRole("combobox", { name: "Result" })).toHaveValue("nothing");
  await expect(cell.getByRole("textbox", { name: "Note" })).toHaveValue("Pat looked: nothing");
  await expect(cell.getByRole("textbox", { name: "Note" })).toBeFocused(); // the cursor stays where Pat put it
  await pressAndSave(page, "Control+Enter", "PATCH", `/plan/steps/${c}`);
  const stored = await rowNow(pat, team, asked.id, row.id);
  expect(stored.sources[1]!.steps[0]).toMatchObject({ outcome: "nothing", note: "Pat looked: nothing" });

  // somebody answers the technical question while Pat writes its answer: told, and what he typed stays
  await reading.getByRole("button", { name: "Answer", exact: true }).click();
  const answer = reading.getByRole("textbox", { name: "Answer" });
  await answer.fill("Pat: three hosts");
  await lena.send("PUT", `/workspaces/${team.id}/plan/rows/${row.id}/answer`, { text: "Lena: four hosts" });
  await expect(reading.getByText("Lena Lead answered it meanwhile: “Lena: four hosts”")).toBeVisible();
  await expect(answer).toHaveValue("Pat: three hosts");
  await expect(answer).toBeFocused();
  await pressAndSave(page, "Control+Enter", "PUT", "/answer");
  expect((await rowNow(pat, team, asked.id, row.id)).answer?.text).toBe("Pat: three hosts");

  // somebody removes the technical question while Pat writes a result: it stays open with what he typed, and saving says
  // it is gone, in a toast that names the reason
  const again = reading.locator(".plan-tech-step").first();
  await again.getByRole("button", { name: "Record the result" }).click();
  await again.getByRole("combobox", { name: "Result" }).selectOption({ label: "Running" });
  await again.getByRole("textbox", { name: "Note" }).fill("Typed before it was removed");
  await lena.send("DELETE", `/workspaces/${team.id}/plan/rows/${row.id}`);
  await expect(techRowById(lena.page, row.id)).toHaveCount(0); // gone from Lena's page, and the plan's
  await expect(again.getByRole("textbox", { name: "Note" })).toHaveValue("Typed before it was removed");
  await expect(again.getByRole("combobox", { name: "Result" })).toHaveValue("running");
  await expect(techRowById(page, row.id)).toBeVisible(); // the row stays on the page while its result is open
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".toasts .toast").filter({ hasText: "The query or action was not found" })).toBeVisible();
  await expect(again.getByRole("textbox", { name: "Note" })).toHaveValue("Typed before it was removed");
  expectNoneBut(pat, REFUSED);
});

// ---- a technical question that grows while its result is written ----

/** `n` queries on one source. */
function queriesOn(n: number, from = 1): RowIn["sources"] {
  return [
    {
      name: "Sensor",
      steps: Array.from({ length: n }, (_, i) => ({
        what: `sensor query ${from + i}`,
        looking_for: `looks for ${from + i}`,
      })),
    },
  ];
}

test("a result being written stays open with what was typed while somebody adds queries, until the technical question is long enough to fold, and its query stays shown", async ({
  browser,
}) => {
  allow(300_000);
  const { team, asked, pat, lena, row } = await twoAtOne(browser, {
    text: "Which sensors saw it?",
    sources: queriesOn(9),
  });
  const page = pat.page;
  const reading = techRowById(page, row.id);
  await expect(reading.locator(".plan-tech-step")).toHaveCount(9); // not long enough to fold
  await expect(reading.getByRole("button", { name: /^Show all/ })).toHaveCount(0);

  // Pat writes a result on the ninth
  const ninth = reading.locator(".plan-tech-step").nth(8);
  await ninth.getByRole("button", { name: "Record the result" }).click();
  await ninth.getByRole("combobox", { name: "Result" }).selectOption({ label: "Found something" });
  const note = ninth.getByRole("textbox", { name: "Note" });
  await note.fill("Seen on the ninth sensor");

  // Lena adds three queries: 12 are still shown whole, and the form is as it was, with the cursor in it
  const add = async (n: number): Promise<Row> => {
    const now = await rowNow(lena, team, asked.id, row.id);
    return saveAs(lena, team, now, (s) => {
      const have = s.sources[0]!.steps.length;
      s.sources[0]!.steps.push(
        ...Array.from({ length: n }, (_, i) => ({ what: `sensor query ${have + i + 1}`, looking_for: "" })),
      );
    });
  };
  await add(3);
  await expect(reading.locator(".plan-tech-step")).toHaveCount(12);
  await expect(reading.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  await expect(note).toBeFocused();
  await page.keyboard.type(", twice");

  // one more makes 13: it folds to the first 8 and the query whose result is being written, and the form stays
  await add(1);
  await expect(reading.getByRole("button", { name: "Show all 13 queries and actions" })).toBeVisible();
  await expect(reading.locator(".plan-tech-step")).toHaveCount(9);
  await expect(reading.getByText("sensor query 9", { exact: true })).toBeVisible();
  await expect(reading.getByText("sensor query 10", { exact: true })).toHaveCount(0);
  await expect(reading.getByText("Not shown: 4 not started")).toBeVisible();
  await expect(note).toHaveValue("Seen on the ninth sensor, twice");
  await expect(note).toBeFocused();
  await expect(ninth.getByRole("combobox", { name: "Result" })).toHaveValue("found");

  // saved, it is put away like the rest, and what came of it is counted with the others that are not shown
  await pressAndSave(page, "Control+Enter", "PATCH", "/plan/steps/");
  await expect(reading.locator(".plan-tech-step")).toHaveCount(8);
  await expect(reading.getByText("Not shown: 1 found something, 4 not started")).toBeVisible();
  const stored = await rowNow(pat, team, asked.id, row.id);
  expect(stored.sources[0]!.steps).toHaveLength(13);
  expect(stored.sources[0]!.steps[8]).toMatchObject({ outcome: "found", note: "Seen on the ninth sensor, twice" });
  pat.watcher.expectNone();
});
