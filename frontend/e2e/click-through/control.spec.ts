// The click-through's own working: the control window, the person's answers and what is kept of them, with a small story
// in place of a real one. The stories' steps are auto.spec.ts's.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { layoutProblems } from "../widths";
import { allow, expect, slowdown, test, USERS, PASSWORD, type Who } from "../fixtures";
import { E2E_PORT } from "../ports";
import { Control } from "./control";
import { HALCYON } from "./halcyon/story";
import { Record as Results } from "./record";
import { clickThrough } from "./run";
import { allSteps, found, type Step, type Story } from "./story";

/** The control window's page on a small laptop's screen (person.run.ts). */
const WINDOW = { width: 500, height: 700 };
const PLAN = /\/app\/w\/[^/]+\/plan$/;

/** A step as Lee: go to a page, and check that the API knows him. */
function step(id: string, over: Partial<Step> = {}): Step {
  return {
    id,
    who: "lee",
    goal: `Reach the goal of ${id}.`,
    does: `Opens the page of ${id}.`,
    look: [`What ${id} shows.`],
    screens: [],
    clicks: [
      {
        say: `Open the page of **${id}**.`,
        do: async (page) => {
          await page.goto("/app/");
          await page.waitForURL(PLAN);
        },
      },
    ],
    check: async (h) => [found("Lee is signed in", !!(await (await h.person("lee")).get("/me")))],
    ...over,
  };
}

/** A story on the demo server: two chapters, the first with a step that can't be done. */
function story(): Story {
  const broken = step("T-02", {
    clicks: [{ say: "Click **Nothing**.", do: () => Promise.reject(new Error("No such button")) }],
    check: () => Promise.resolve([found("The thing is there", false, "nothing")]),
  });
  const member = (who: Who) => ({ name: "Lee Park", email: `${who}@demo.test`, role: `lands in ${USERS[who]}` });
  return {
    id: "small",
    title: "A small story",
    password: PASSWORD,
    folder: "01-apt-phishing",
    setUp: () => Promise.resolve(), // the demo is there already
    cast: { lee: member("lee") },
    chapters: [
      { id: "one", title: "The first chapter", minutes: 1, steps: [step("T-01"), broken] },
      {
        id: "two",
        title: "The second chapter",
        minutes: 2,
        steps: [step("T-03", { ask: "Is the page of T-03 clear?" })],
      },
    ],
  };
}

test("every step names the screens it visits as SPEC.md does", () => {
  const spec = readFileSync(path.join(import.meta.dirname, "../../../SPEC.md"), "utf8");
  const headings = new Set([...spec.matchAll(/^### (.+)$/gm)].map(([, heading]) => heading));
  const unknown = allSteps(HALCYON).flatMap(({ step: s }) =>
    s.screens.filter((x) => !headings.has(x)).map((x) => `${s.id}: ${x}`),
  );
  expect(unknown).toEqual([]);
});

interface Running {
  control: Page;
  /** Settles when the run ends. */
  ended: Promise<void>;
}

/** Start a run, with its control window in `page`. */
async function start(page: Page, results: string, told = story()): Promise<Running> {
  const browser = page.context().browser();
  if (!browser) throw new Error("This page has no browser");
  await page.setViewportSize(WINDOW);
  const control = await Control.open(page);
  const record = new Results(results, told);
  const ended = clickThrough({ story: told, baseURL: `http://127.0.0.1:${E2E_PORT}`, control, record, browser });
  return { control: page, ended };
}

const press = (page: Page, name: string | RegExp): Promise<void> => page.getByRole("button", { name }).click();
/** Start with each step done for the person. */
async function watch(page: Page): Promise<void> {
  await page.getByRole("radio", { name: /^Watch/ }).check();
  await press(page, "Start");
}
const goal = (page: Page, id: string): Locator => page.getByText(`Reach the goal of ${id}.`);

test("each step is judged, and a problem is written up with its note and screenshot", async ({ page }, info) => {
  const { control, ended } = await start(page, info.outputPath("results"));
  await expect(control.getByRole("radio", { name: /^The first chapter/ })).toBeChecked();
  await expect(control.getByRole("radio", { name: /^By hand/ })).toBeChecked();
  await watch(control);

  await expect(goal(control, "T-01")).toBeVisible();
  await expect(control.getByText("Step 1 of 2 · T-01")).toBeVisible();
  await expect(
    control.getByRole("listitem").filter({ hasText: "Lee is signed in" }).getByRole("img", { name: "Yes" }),
  ).toBeVisible();
  await press(control, "Looks right, next");

  // a step that can't be done is shown for what it is, and the run goes on
  await expect(goal(control, "T-02")).toBeVisible();
  await expect(control.getByRole("alert")).toContainText("This step could not be done: No such button");
  await expect(control.getByText("Instead: nothing")).toBeVisible();
  await press(control, "It's a problem"); // a problem is written down in words
  await expect(control.getByRole("status")).toContainText("Say what is wrong here");
  await control.getByLabel("Your notes (optional)").fill("The button is gone");
  await press(control, "It's a problem");

  await expect(goal(control, "T-03")).toBeVisible();
  await control.getByLabel("Is the page of T-03 clear?").fill("Yes, all of it");
  await press(control, "Looks right, finish");
  await expect(control.getByText("2 looked right, 1 had a problem, 0 skipped.")).toBeVisible();
  await press(control, "Close");
  await ended;

  const folder = info.outputPath("results");
  const written = readFileSync(path.join(folder, "findings.md"), "utf8");
  expect(written).toContain("3 steps judged: 2 right, 1 with a problem, 0 skipped.");
  expect(written).toContain("## F-01: T-02");
  expect(written).toContain("- **What is wrong:** The button is gone");
  expect(written).toContain("- **Check failed:** The thing is there (instead: nothing)");
  expect(written).toContain("## Notes\n\n- **T-03:** *Is the page of T-03 clear?* Yes, all of it");
  expect(existsSync(path.join(folder, "shots", "T-02.png"))).toBe(true);
});

test("a step waiting for a control that never comes is reported, not waited for", async ({ page }, info) => {
  allow(120_000);
  const told = story();
  const stuck = step("T-01", {
    clicks: [{ say: "Click it.", do: (p) => p.getByRole("button", { name: "Not on any page" }).click() }],
  });
  const chapters = [{ id: "only", title: "A stuck step", minutes: 1, steps: [stuck] }];
  const { control, ended } = await start(page, info.outputPath("results"), { ...told, chapters });
  await watch(control);

  await expect(control.getByRole("alert")).toContainText("This step could not be done", {
    timeout: 60_000 * slowdown(),
  });
  await press(control, "Stop");
  await press(control, "Close");
  await ended;
});

test("stopping keeps the answers, and the next run offers to go on from there", async ({ page, context }, info) => {
  const results = info.outputPath("results");
  const first = await start(page, results);
  await watch(first.control);
  await press(first.control, "Looks right, next");
  await press(first.control, "Stop");
  await press(first.control, "Close");
  await first.ended;

  const { control, ended } = await start(await context.newPage(), results);
  const goOn = control.getByRole("radio", { name: /^Go on at T-02/ });
  await expect(goOn).toBeChecked();
  await expect(control.getByRole("radio", { name: /2 steps, about 1 minutes · 1 judged/ })).toBeVisible();
  await watch(control);

  await expect(goal(control, "T-02")).toBeVisible();
  await control.close(); // closing the window stops the run too
  await ended;
});

test("By hand writes out each click with what to paste, and checks what the person did", async ({ page }, info) => {
  let there = false;
  const told = story();
  const pasted = "2026-06-15T08:41:19Z\n  <indented> & **not bold**";
  const nothing = () => Promise.resolve();
  const byHand = step("T-03", {
    check: () => Promise.resolve([found("It was done", there, "not yet")]),
    clicks: [
      { say: "Click **Add findings**.", heading: "The first part", do: nothing },
      { say: "Paste this into **What you found**:", paste: pasted, do: nothing },
      { say: "Paste this into **Title**:", paste: "A title", heading: "The second part", do: nothing },
      { say: "Untick these values:", values: ["cmd.exe", "0".repeat(64)], do: nothing },
    ],
  });
  const { control, ended } = await start(page, info.outputPath("results"), {
    ...told,
    chapters: [{ id: "only", title: "One to do", minutes: 1, steps: [byHand, step("T-04")] }],
  });
  await press(control, "Start");

  await expect(control.getByText(/^You are Lee Park/)).toBeVisible();
  await expect(control.getByRole("heading", { level: 3 })).toHaveText(["The first part", "The second part"]);
  await expect(control.getByRole("list").first().getByRole("listitem")).toHaveCount(2);
  await expect(control.getByText("What you found", { exact: true })).toHaveCSS("font-weight", "700");
  await expect(control.getByText("0".repeat(64), { exact: true })).toBeVisible(); // whole, however long
  expect(await layoutProblems(control)).toEqual([]);

  const copies = control.getByRole("button", { name: /^Cop/ });
  await copies.last().click();
  await copies.first().click();
  await expect(copies).toHaveText(["Copied", "Copy"]); // the one that is on the clipboard
  await press(control, "Done, check it");
  await expect(control.getByRole("alert")).toContainText("Not there yet");
  await expect(control.getByRole("alert")).toContainText("Instead: not yet");
  await expect(control.getByRole("button", { name: "Copy" }).first()).toBeVisible(); // the instructions stay

  there = true;
  await press(control, "Done, check it");
  await expect(control.getByText("What was done")).toBeHidden(); // the person did it
  const notes = control.getByLabel("Your notes (optional)");
  await notes.focus();
  await control.keyboard.press("ControlOrMeta+V");
  await expect(notes).toHaveValue(pasted);
  await press(control, "Looks right, next");

  await press(control, "Do it for me");
  await expect(control.getByText("What was done")).toBeVisible();
  await press(control, "Skip");
  await expect(control.getByText("1 looked right, 0 had a problem, 1 skipped.")).toBeVisible();
  await press(control, "Close");
  await ended;
});

test("the control window fits its place, and works by keyboard", async ({ page }, info) => {
  const { control, ended } = await start(page, info.outputPath("results"));
  expect(await layoutProblems(control)).toEqual([]);
  await expect(control.getByRole("button", { name: "Start" })).toBeFocused();
  await control.keyboard.press("Enter");
  await expect(control.getByRole("button", { name: "Done, check it" })).toBeFocused();
  await control.keyboard.press("Enter");

  await expect(control.getByRole("button", { name: "Looks right, next" })).toBeFocused();
  expect(await layoutProblems(control)).toEqual([]);
  await control.keyboard.press("Enter");
  await expect(goal(control, "T-02")).toBeVisible();
  await press(control, "Do it for me"); // it can't be done, by hand or otherwise
  await press(control, "It's a problem");
  await expect(control.getByLabel("Your notes (optional)")).toBeFocused();
  expect(await layoutProblems(control)).toEqual([]);
  await press(control, "Stop");
  await press(control, "Close");
  await ended;
});
