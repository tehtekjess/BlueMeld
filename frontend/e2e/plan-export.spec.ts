// A team's plan downloaded as CSV (SPEC 2.21, 4.17), from the Download menu in its list's toolbar, in each of the three
// areas that show it: the team's lead in the investigator, the Intel cell and Management each download both files, and
// each arrives under its name, starting with its header row; once by keyboard. Also the toolbar with the menu open at
// every width, beside the page's own button, and the open menu under axe in both themes.
import fs from "node:fs";
import type { Download, Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { test, expect, allow } from "./fixtures";
import {
  LIST,
  addHypothesis,
  addMenu,
  addQuestion,
  as,
  asMember,
  closeOpened,
  list,
  newTeam,
  onScreen,
  openAt,
  type Person,
  type RunTeam,
} from "./plan-kit";
import { atEveryWidth, layoutProblems, withinWidth } from "./widths";

test.afterEach(closeOpened);

const FILES = {
  "Questions (CSV)": {
    file: "questions",
    header:
      "priority,place,question,status,under,hypothesis,tactic,verdict,requirements,owner,answer,technical_questions," +
      "technical_answered,investigations,added,changed",
  },
  "Queries and actions (CSV)": {
    file: "queries",
    header:
      "place,question,technical_question,technical_question_text,why,ttps,source,source_gap,query_or_action,looking_for," +
      "outcome,note,cited_cards,worked_in,technical_answer",
  },
} as const;
type Label = keyof typeof FILES;
const LABELS = Object.keys(FILES) as Label[];

const BOM = "﻿";
const QUESTION = "Did anyone else open the attachment?";
const QUERY = "search attachment:invoice.docm";

/** A team made for this run, its plan with one question that has a technical question, a source and a query. */
async function planned(lena: Person, ian: Person, team: RunTeam): Promise<string> {
  const hyp = await addHypothesis(ian, team, { tactic: "initial-access", text: "They got in through a phish" });
  const q = await addQuestion(ian, team, { text: QUESTION, hypothesis_id: hyp });
  const sources = [{ name: "Mail gateway", steps: [{ what: QUERY, looking_for: "Who opened it" }] }];
  await lena.send("POST", `/workspaces/${team.id}/plan/questions/${q}/rows`, { text: "Which mailboxes?", sources });
  const me = (await (await lena.page.request.get("/v1/me")).json()) as { workspaces: { id: string; slug: string }[] };
  return me.workspaces.find((w) => w.id === team.id)!.slug;
}

function downloadButton(page: Page) {
  return list(page).getByRole("button", { name: "Download the plan" });
}

/** Pick a file from the Download menu, by mouse or by keyboard, and wait for the browser to receive it. */
async function downloadFrom(page: Page, label: Label, by: "mouse" | "keyboard" = "mouse"): Promise<Download> {
  const arrives = page.waitForEvent("download");
  if (by === "mouse") {
    await downloadButton(page).click();
    await page.getByRole("button", { name: label }).click();
  } else {
    await downloadButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: label })).toBeVisible();
    for (const each of LABELS) {
      await page.keyboard.press("Tab");
      if (each === label) break;
    }
    await expect(page.getByRole("button", { name: label })).toBeFocused();
    await page.keyboard.press("Enter");
  }
  return arrives;
}

/** The file as it arrived: its name, and its text without the byte-order mark (which it must start with). */
async function received(download: Download): Promise<{ name: string; text: string }> {
  const raw = fs.readFileSync(await download.path(), "utf8");
  expect(raw.startsWith(BOM), "the file starts with a byte-order mark").toBeTruthy();
  return { name: download.suggestedFilename(), text: raw.slice(BOM.length) };
}

async function expectBoth(page: Page, slug: string): Promise<void> {
  for (const label of LABELS) {
    const { file, header } = FILES[label];
    const { name, text } = await received(await downloadFrom(page, label));
    expect(name).toMatch(new RegExp(`^plan-${slug}-${file}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
    const [first, second] = text.split("\n");
    expect(first).toBe(header);
    expect(second).toContain(QUESTION);
    if (file === "queries") expect(second).toContain(QUERY);
  }
}

test("the team, the Intel cell and Management each download the plan's two files under their names", async ({
  browser,
}) => {
  allow(240_000);
  const team = await newTeam(browser, "Plan export");
  const lena = await asMember(browser, team, "lena");
  const ian = await as(browser, "ian");
  const mara = await as(browser, "mara");
  const slug = await planned(lena, ian, team);

  for (const [who, at] of [
    [lena, `/app/w/${team.id}/plan`],
    [ian, `/intel/plan/${team.id}`],
    [mara, `/management/plan/${team.id}`],
  ] as const) {
    await openAt(who, at);
    await expectBoth(who.page, slug);
    who.watcher.expectNone();
  }
});

test("the plan downloads by keyboard, and the focus comes back to the menu's button", async ({ browser }) => {
  const team = await newTeam(browser, "Plan export keys");
  const lena = await asMember(browser, team, "lena");
  const slug = await planned(lena, await as(browser, "ian"), team);
  await openAt(lena, `/app/w/${team.id}/plan`);

  const { name, text } = await received(await downloadFrom(lena.page, "Queries and actions (CSV)", "keyboard"));

  expect(name).toMatch(new RegExp(`^plan-${slug}-queries-`));
  expect(text).toContain(QUERY);
  await expect(downloadButton(lena.page)).toBeFocused();
  lena.watcher.expectNone();
});

/** What is wrong with the page at this width: scrolled to the top, the page's own button in its heading, on screen;
 * then, the Download menu open, the page, the menu's button and its files inside the width. The menu is closed again. */
async function toolbarProblems(page: Page, decides: boolean): Promise<string[]> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelectorAll(".ws-outlet, main").forEach((e) => (e.scrollTop = 0));
  });
  const name = decides ? "Add to the plan" : "Suggest for the plan";
  const problems = [...(await layoutProblems(page)), ...(await onScreen(addMenu(page, decides), name))];
  const button = downloadButton(page);
  await button.click();
  for (const label of LABELS) {
    if (!(await withinWidth(page.getByRole("button", { name: label })))) problems.push(`"${label}" runs off the page`);
  }
  if (!(await withinWidth(button))) problems.push("Download the plan runs off the page");
  problems.push(...(await layoutProblems(page)).map((p) => `with the menu open: ${p}`));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: LABELS[0] })).toBeHidden();
  return problems;
}

test("the toolbar and its open menu hold at every width, in each area, and pass axe in both themes", async ({
  browser,
  browserName,
}, info) => {
  allow(240_000);
  const team = await newTeam(browser, "Plan export widths");
  const lena = await asMember(browser, team, "lena");
  const mara = await as(browser, "mara");
  await planned(lena, await as(browser, "ian"), team);
  const known = loadKnown();
  const found: A11yViolation[] = [];

  for (const [who, name, at, decides] of [
    [lena, "lena", `/app/w/${team.id}/plan`, false],
    [mara, "mara", `/management/plan/${team.id}`, true],
  ] as const) {
    await openAt(who, at);
    await expect(who.page.getByRole("heading", { name: LIST })).toBeVisible();
    expect(await atEveryWidth(who.page, () => toolbarProblems(who.page, decides))).toEqual([]);
    await who.page.setViewportSize({ width: 1440, height: 900 });
    await downloadButton(who.page).click();
    found.push(...(await scanThemes(who.page, { user: name, browser: browserName }, known))); // the menu open
    who.watcher.expectNone();
  }

  save(info, "plan-export", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
});
