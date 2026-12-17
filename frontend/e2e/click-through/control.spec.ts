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
    do: async (h) => {
      const { page } = await h.person("lee");
      await page.goto("/app/");
      await page.waitForURL(PLAN);
    },
    check: async (h) => [found("Lee is signed in", !!(await (await h.person("lee")).get("/me")))],
    ...over,
  };
}

/** A story on the demo server: two chapters, the first with a step that can't be done. */
function story(): Story {
  const broken = step("T-02", {
    do: () => Promise.reject(new Error("No such button")),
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
        steps: [step("T-03", { evidence: ["corp-it/T+0005-splunk-mailgw-delivery.txt"] })],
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
const goal = (page: Page, id: string): Locator => page.getByText(`Reach the goal of ${id}.`);

test("each step is judged, and a problem is written up with its note and screenshot", async ({ page }, info) => {
  const { control, ended } = await start(page, info.outputPath("results"));
  await expect(control.getByRole("radio", { name: /^The first chapter/ })).toBeChecked();
  await expect(control.getByRole("radio", { name: /^Watch/ })).toBeChecked();
  await press(control, "Start");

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
  await press(control, "Problem…");
  await control.getByLabel("What is the problem?").fill("The button is gone");
  await press(control, "Save the problem");

  await expect(goal(control, "T-03")).toBeVisible();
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
  expect(existsSync(path.join(folder, "shots", "T-02.png"))).toBe(true);
});

test("a step waiting for a control that never comes is reported, not waited for", async ({ page }, info) => {
  allow(120_000);
  const told = story();
  const stuck = step("T-01", {
    do: async (h) => (await h.person("lee")).page.getByRole("button", { name: "Not on any page" }).click(),
  });
  const chapters = [{ id: "only", title: "A stuck step", minutes: 1, steps: [stuck] }];
  const { control, ended } = await start(page, info.outputPath("results"), { ...told, chapters });
  await press(control, "Start");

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
  await press(first.control, "Start");
  await press(first.control, "Looks right, next");
  await press(first.control, "Stop");
  await press(first.control, "Close");
  await first.ended;

  const { control, ended } = await start(await context.newPage(), results);
  const goOn = control.getByRole("radio", { name: /^Go on at T-02/ });
  await expect(goOn).toBeChecked();
  await expect(control.getByRole("radio", { name: /2 steps, about 1 minutes · 1 judged/ })).toBeVisible();
  await press(control, "Start");

  await expect(goal(control, "T-02")).toBeVisible();
  await control.close(); // closing the window stops the run too
  await ended;
});

test("Try hands over the goal and the evidence, and checks what the person did", async ({ page }, info) => {
  let there = false;
  const told = story();
  const tried = step("T-03", {
    check: () => Promise.resolve([found("It was done", there, "not yet")]),
    evidence: ["corp-it/T+0005-splunk-mailgw-delivery.txt"],
  });
  const { control, ended } = await start(page, info.outputPath("results"), {
    ...told,
    chapters: [{ id: "only", title: "One to try", minutes: 1, steps: [tried, step("T-04")] }],
  });
  await control.getByRole("radio", { name: /^Try/ }).check();
  await press(control, "Start");

  await expect(control.getByText(/^You are Lee Park/)).toBeVisible();
  await expect(control.getByText("Found in Splunk: index=mail", { exact: false })).toBeVisible();
  await press(control, "Copy T+0005-splunk-mailgw-delivery.txt");
  await expect(control.getByRole("button", { name: "Copied T+0005-splunk-mailgw-delivery.txt" })).toBeVisible();
  await press(control, "Check");
  await expect(control.getByText("Not there yet")).toBeVisible();
  await expect(control.getByText("Instead: not yet")).toBeVisible();

  there = true;
  await press(control, "Check");
  await expect(control.getByText("What was done")).toBeHidden(); // the person did it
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

  await expect(control.getByRole("button", { name: "Looks right, next" })).toBeFocused();
  expect(await layoutProblems(control)).toEqual([]);
  await control.keyboard.press("Enter");
  await expect(goal(control, "T-02")).toBeVisible();
  await press(control, "Problem…");
  await expect(control.getByLabel("What is the problem?")).toBeFocused();
  expect(await layoutProblems(control)).toEqual([]);
  await press(control, "Stop");
  await press(control, "Close");
  await ended;
});
