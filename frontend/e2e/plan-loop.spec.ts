// The whole loop of a team's plan (SPEC 2.21), from a question to a TTP report and back: Management asks a question; a
// hunter breaks it down, starts an investigation from a technical question, posts a card on it, records a result that
// cites the card, and files a TTP report; everyone who reads the plan sees what came of it without a reload, Management
// once it may open the investigation; Management answers the question; and closing the investigation asks which
// question it served.
// The journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue team 1
// holds.
import type { Browser, Locator, Page } from "@playwright/test";
import { test, expect, allow, settle } from "./fixtures";
import {
  addHypothesis,
  as,
  asMember,
  chooseFromAdd,
  clickForToast,
  closeOpened,
  newTeam,
  openAt,
  question,
  requirements,
  type Person,
  type RunTeam,
} from "./plan-kit";

test.afterEach(closeOpened);

const HUNTER = (team: RunTeam): string => `/app/w/${team.id}/plan`;
const MANAGEMENT = (team: RunTeam): string => `/management/plan/${team.id}`;
const INTEL = (team: RunTeam): string => `/intel/plan/${team.id}`;

/** A technical question's row on an investigation plan. */
function techRow(page: Page, words: string): Locator {
  return page.getByRole("region", { name: "Technical questions" }).locator(".plan-tech-row").filter({ hasText: words });
}

/** The line of the requirement at this place on the plan. */
function requirementLine(page: Page, n: number): Locator {
  return page
    .getByRole("list", { name: "Requirements" })
    .getByRole("button", { name: new RegExp(`^Requirement ${n}: `) });
}

function dialog(page: Page, name: string): Locator {
  return page.getByRole("dialog", { name });
}

/** A person of the team whose screen shows the advanced tools, as an experienced hunter's does. */
async function experienced(browser: Browser, team: RunTeam, who: "pat" | "lena"): Promise<Person> {
  const person = await asMember(browser, team, who);
  await person.send("PATCH", "/me", { show_advanced_tools: true });
  return person;
}

/** The Intel lead checks what would be sent of a TTP report, and forwards it to Management. */
async function forward(ian: Person, ttp: string): Promise<void> {
  const url = `/intel/ttp-reports/${ttp}`;
  const draft = (await (await ian.page.request.get(`/v1${url}/version-draft`)).json()) as { events: { id: string }[] };
  await ian.send("PUT", `${url}/version-draft`, {
    tlp: "AMBER",
    change_note: "Initial report.",
    management_text: "A file server kept contacting an outside server; it is being contained.",
    events: draft.events.map(({ id }) => ({ id, description_management: "The server contacted an outside server." })),
  });
  await ian.send("POST", `${url}/forward`);
}

test("a question on the plan becomes an investigation, a result that cites its card, a TTP report and an answer", async ({
  browser,
}) => {
  allow(150_000);
  const team = await newTeam(browser, "Loop team");
  const mara = await as(browser, "mara");
  const [first] = await requirements(mara, team);
  const under = `The actor stages archives on the file servers (${team.name})`;
  await addHypothesis(mara, team, { tactic: "collection", text: under, requirement_ids: [first!.id] });
  const asked = `Are there other archives on the file servers (${team.name})?`;
  const technical = `Were archives written to FS-02 at night (${team.name})?`;

  // ---- Management asks a question ------------------------------------------------------------------------
  await openAt(mara, MANAGEMENT(team));
  await chooseFromAdd(mara.page, true, "Add a question");
  const add = dialog(mara.page, "Add a question");
  await add.getByRole("textbox", { name: "What the team needs to find out" }).fill(asked);
  await add.getByRole("radio", { name: under }).check();
  await add.getByRole("button", { name: "Add", exact: true }).click();
  const maras = question(mara.page, asked);
  await expect(maras.getByText("Open", { exact: true })).toBeVisible();
  await expect(requirementLine(mara.page, 1)).toContainText("1 hypothesis · 1 question still open");

  // the others who read it, each with the plan open all along
  const lena = await experienced(browser, team, "lena");
  await openAt(lena, HUNTER(team));
  const ian = await as(browser, "ian");
  await openAt(ian, INTEL(team));
  const lenas = question(lena.page, asked);
  const ians = question(ian.page, asked);

  // ---- a hunter breaks it down, and starts an investigation from a technical question --------------------
  const pat = await experienced(browser, team, "pat");
  await openAt(pat, HUNTER(team));
  await question(pat.page, asked).getByRole("link", { name: asked }).click();
  await expect(pat.page.getByRole("heading", { level: 1, name: asked })).toBeVisible();
  const worked = pat.page.getByRole("region", { name: "Investigations" });
  await expect(worked).toContainText("None yet. A question can be answered without an investigation.");
  const entry = pat.page.getByRole("group", { name: "Add a technical question" });
  await entry.getByRole("textbox", { name: "Technical question" }).fill(technical);
  await entry.getByRole("textbox", { name: "Source" }).fill("EDR, file events");
  await entry.getByRole("textbox", { name: "Query or action" }).fill("file_create host:FS-02 ext:(7z OR rar)");
  await entry.getByRole("textbox", { name: "Query or action" }).press("Enter");
  const row = techRow(pat.page, technical);
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: "Work it in an investigation" }).click();
  await pat.page.locator(".menu").getByRole("button", { name: "Start an investigation" }).click();
  const start = dialog(pat.page, "New investigation");
  await expect(start.getByRole("textbox", { name: "Title" })).toHaveValue(technical);
  await expect(start.getByRole("textbox", { name: "Hypothesis" })).toHaveValue(under);
  await start.getByRole("button", { name: /^Create( anyway)?$/ }).click();
  await pat.page.waitForURL(/\/i\/inv_/);
  await settle(pat.page, pat.watcher);
  const board = new URL(pat.page.url()).pathname;
  await expect(pat.page.getByRole("heading", { name: technical })).toBeVisible();

  // the team and the Intel cell see it at once; Management may not open it yet, and isn't told of it
  for (const theirs of [lenas, ians]) {
    await expect(theirs.getByText("In progress", { exact: true })).toBeVisible();
    await expect(theirs.getByRole("link", { name: `#1 ${technical}` })).toBeVisible();
  }
  await expect(requirementLine(lena.page, 1)).toContainText("1 question still open · 1 investigation");
  await expect(maras.getByText("Open", { exact: true })).toBeVisible();
  await expect(maras).not.toContainText("#1");
  await expect(requirementLine(mara.page, 1)).not.toContainText("investigation");

  // ---- what they find: a card on the board, and a result on the plan that cites it -----------------------
  const found = "2026-09-21T02:14:00Z FS-02 proxy src=FS-02 dst=198.51.100.77 method=POST uri=/night.7z";
  await pat.page.getByRole("tab", { name: "Excerpt", exact: true }).click();
  const composer = pat.page.getByPlaceholder(/^Paste log lines or tool output/);
  await composer.fill(found);
  await composer.press("Enter");
  const card = pat.page.locator("article.bcard", { hasText: "/night.7z" }).first();
  await expect(card).toBeVisible();

  // the board's Summary leads to the row it works
  await pat.page.keyboard.press("Escape");
  await pat.page.getByRole("tab", { name: /^Summary/ }).click();
  const here = pat.page.getByRole("list", { name: "Technical question worked here:" });
  await here.getByRole("link", { name: technical }).click();
  await expect(pat.page).toHaveURL(/\/plan\/pqn_[^/]+#prw_/);
  await expect(row.getByText("Linked here")).toBeVisible();
  await expect(row.getByRole("link", { name: "Worked in #1" })).toHaveAttribute("href", board);
  await expect(worked.getByRole("link", { name: `#1 ${technical}` })).toBeVisible();

  await row.getByRole("button", { name: "Record the result" }).click();
  await row.getByRole("combobox", { name: "Result" }).selectOption({ label: "Found something" });
  await row.getByRole("textbox", { name: "Note" }).fill("night.7z, every night at 02:14");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row.getByText("Found something", { exact: true })).toBeVisible();

  // the cards are chosen without a mouse
  await row.getByRole("button", { name: "Cite cards" }).focus();
  await pat.page.keyboard.press("Enter");
  const cite = dialog(pat.page, "Cite cards");
  await expect(cite.getByRole("button", { name: "Save" })).toBeDisabled();
  await cite.getByRole("checkbox", { name: /night\.7z/ }).focus();
  await pat.page.keyboard.press("Space");
  await expect(cite.getByText("1 of 2 chosen")).toBeVisible(); // the hypothesis it was started with is the other
  await cite.getByRole("button", { name: "Save" }).focus();
  await pat.page.keyboard.press("Enter");
  const cites = row.getByRole("link", { name: "1 card on #1" });
  await expect(cites).toBeVisible();
  await expect(row.getByRole("button", { name: "Change the cited cards" })).toBeFocused();

  // ---- a TTP report on the board -------------------------------------------------------------------------
  await cites.click();
  await expect(pat.page).toHaveURL(new RegExp(`${board}$`));
  await settle(pat.page, pat.watcher);
  // by its author's name: a click on the card's middle can land on a value, which opens the tagging menu
  await card.getByText("Pat Planner", { exact: true }).click();
  await pat.page.keyboard.press("m");
  const events = dialog(pat.page, "Make events from this card");
  await events.getByRole("button", { name: "Add event" }).first().click();
  await expect(events.getByText("added").first()).toBeVisible();
  await pat.page.keyboard.press("Escape");
  await pat.page.keyboard.press("2");
  await pat.page.getByTitle("Select all for a TTP report").locator("input").check();
  await pat.page.keyboard.press("Shift+T");
  const report = dialog(pat.page, "Report as TTP");
  await report.getByPlaceholder(/Search technique ID or name/).fill("T1071.001");
  await report.locator(".tech-item", { hasText: "T1071.001" }).first().click();
  await clickForToast(report.getByRole("button", { name: "Create T1071.001" }), pat.page, "created");

  // counted on the question and on the requirement, for everyone who may open the investigation, as it is drafted
  for (const theirs of [lenas, ians]) await expect(theirs).toContainText("Open · 1 TTP report");
  await expect(requirementLine(lena.page, 1)).toContainText("1 investigation · 1 TTP report");
  await expect(requirementLine(mara.page, 1)).not.toContainText("TTP report");

  // the two required items the selection can't fill: the behavior (the event only repeats its log) and the
  // team's confidence
  await pat.page
    .getByRole("dialog", { name: /^TTP report / })
    .getByRole("textbox", { name: "Behavior", exact: true })
    .fill("FS-02 sent an archive to an outside address at night.");
  await pat.page.getByRole("tab", { name: "High", exact: true }).first().click();
  await clickForToast(pat.page.getByRole("button", { name: /^Submit to / }), pat.page, "Submitted to the ");
  const ttp = new URL(pat.page.url()).searchParams.get("ttp");
  expect(ttp, "the TTP report's drawer is open").toBeTruthy();

  // ---- it reaches Management, who sees the investigation from then on, and answers the question ----------
  await forward(ian, ttp!);
  await expect(maras.getByText("In progress", { exact: true })).toBeVisible();
  await expect(maras).toContainText(`#1 ${technical}`);
  await expect(maras).toContainText("Open · 1 TTP report");
  await expect(requirementLine(mara.page, 1)).toContainText("1 question still open · 1 investigation · 1 TTP report");
  await maras.getByRole("link", { name: asked }).click();
  await expect(mara.page.getByRole("heading", { level: 1, name: asked })).toBeVisible();
  const marasRow = techRow(mara.page, technical);
  await expect(marasRow.getByRole("link", { name: "Worked in #1" })).toBeVisible();
  await expect(marasRow.getByRole("link", { name: "1 card on #1" })).toBeVisible();
  await expect(marasRow.getByRole("button")).toHaveCount(0); // Management reads it
  await mara.page.getByRole("button", { name: "Write the answer" }).click();
  const answer = dialog(mara.page, "Write the answer");
  const says = "Yes: one a night on FS-02, sent to 198.51.100.77.";
  await answer.getByRole("textbox", { name: "Answer", exact: true }).fill(says);
  await clickForToast(answer.getByRole("button", { name: "Save the answer" }), mara.page, "Answer saved");
  await expect(mara.page.getByRole("region", { name: "Answer" })).toContainText(says);
  await mara.page.getByRole("link", { name: /^Plan · / }).click();
  await expect(requirementLine(mara.page, 1)).toContainText("1 question answered · 1 investigation · 1 TTP report");
  await expect(requirementLine(lena.page, 1)).toContainText("1 question answered"); // and on the team's, without a reload

  // ---- closing the investigation asks which question it served -------------------------------------------
  await lena.page.goto(board);
  await settle(lena.page, lena.watcher);
  const header = lena.page.locator("header").filter({ hasText: technical });
  await header.getByRole("button", { name: "More", exact: true }).click();
  await lena.page.locator(".menu").getByRole("button", { name: "Close", exact: true }).click();
  const close = dialog(lena.page, "Close this board?");
  await expect(close.getByText("Which questions on the plan did it serve? (optional)")).toBeVisible();
  await expect(close.getByRole("checkbox", { name: asked })).toBeChecked();
  await close.locator(".modal-foot").getByRole("button", { name: "Close", exact: true }).click();
  await expect(close).toHaveCount(0);
  await expect(lena.page.getByText("This board is closed", { exact: false }).first()).toBeVisible();

  // it still serves it, as the plan says
  await openAt(lena, HUNTER(team));
  await expect(question(lena.page, asked)).toContainText("Closed · 1 TTP report");
  for (const who of [mara, lena, ian, pat]) who.watcher.expectNone();
});
