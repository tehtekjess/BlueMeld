// Two quick actions on a question's investigation plan, one right after the other (SPEC 2.21, "One thing is open at a
// time"): saving an answer or a result and at once opening another asks nothing, and the other opens once the first is
// saved, and not when it is refused. The save is held back so that the second click is certainly made while the first
// is still being saved. The other journeys are in plan-worked.spec.ts.
// Each journey works on a team made for it (plan-kit.ts): the engines run at once, and other specs count what Blue
// team 1 holds.
import type { Browser, Page } from "@playwright/test";
import { test, expect, allow } from "./fixtures";
import { asMember, closeOpened } from "./plan-kit";
import { addRow, discard, expectNoneBut, HUNTER_AT, openQuestionAt, rowNow, small } from "./plan-tech-kit";
import { holdBack, rowOf, setUp } from "./plan-worked-kit";

test.afterEach(closeOpened);

/** Two frames, so that what a click set going has had its turn. */
async function frames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** A team with a question and two technical questions, Pat at its page. */
async function twoRows(browser: Browser, label: string) {
  const made = await setUp(browser, label);
  const { team, asked, pat } = made;
  const first = `First: were archives written at night (${team.name})?`;
  const second = `Second: did the actor stay (${team.name})?`;
  const one = await addRow(pat, team, asked.id, small(first, "EDR", "file_create host:FS-02"));
  await addRow(pat, team, asked.id, small(second, "Proxy", "dest:198.51.100.77"));
  await openQuestionAt(pat, HUNTER_AT(team, asked.id));
  return { ...made, first, second, one };
}

test("saving an answer and at once opening another asks nothing: the other opens once the first is saved", async ({
  browser,
}) => {
  allow(240_000);
  const { team, asked, pat, first, second, one } = await twoRows(browser, "Quick answer team");
  const page = pat.page;
  const [top, bottom] = [rowOf(page, first), rowOf(page, second)];

  await top.getByRole("button", { name: "Answer", exact: true }).click();
  await top.getByRole("textbox", { name: "Answer", exact: true }).fill("Yes: one a night.");
  const held = await holdBack(page, "PUT", new RegExp(`/rows/${one.id}/answer$`), { answer: true });
  await top.getByRole("button", { name: "Save", exact: true }).click();
  await held.arrived;

  // the second is asked for while the first is being saved: nothing asks, and the second waits
  await bottom.getByRole("button", { name: "Answer", exact: true }).click();
  await frames(page);
  await expect(discard(page)).toHaveCount(0);
  await expect(bottom.getByRole("textbox", { name: "Answer", exact: true })).toHaveCount(0);
  await expect(top.getByRole("textbox", { name: "Answer", exact: true })).toHaveValue("Yes: one a night.");

  // saved, the first shows its answer and the second is open, with the cursor in it
  held.release();
  await expect(top.getByText("Yes: one a night.")).toBeVisible();
  await expect(top.getByRole("textbox", { name: "Answer", exact: true })).toHaveCount(0);
  await expect(bottom.getByRole("textbox", { name: "Answer", exact: true })).toBeFocused();
  await expect(discard(page)).toHaveCount(0);
  expect((await rowNow(pat, team, asked.id, one.id)).answer?.text).toBe("Yes: one a night.");
  pat.watcher.expectNone();
});

test("saving a result and at once opening another asks nothing: the other opens once the first is saved", async ({
  browser,
}) => {
  allow(240_000);
  const { team, asked, pat, first, second, one } = await twoRows(browser, "Quick result team");
  const page = pat.page;
  const [top, bottom] = [rowOf(page, first), rowOf(page, second)];

  await top.getByRole("button", { name: "Record the result" }).click();
  await top.getByRole("combobox", { name: "Result" }).selectOption({ label: "Found something" });
  await top.getByRole("textbox", { name: "Note" }).fill("night.7z, every night at 02:14");
  const step = (await rowNow(pat, team, asked.id, one.id)).sources[0]!.steps[0]!.id;
  const held = await holdBack(page, "PATCH", new RegExp(`/steps/${step}$`), { answer: true });
  await top.getByRole("button", { name: "Save", exact: true }).click();
  await held.arrived;

  await bottom.getByRole("button", { name: "Record the result" }).click();
  await frames(page);
  await expect(discard(page)).toHaveCount(0);
  await expect(bottom.getByRole("combobox", { name: "Result" })).toHaveCount(0);
  await expect(top.getByRole("textbox", { name: "Note" })).toHaveValue("night.7z, every night at 02:14");

  held.release();
  await expect(top.getByText("Found something", { exact: true })).toBeVisible();
  await expect(top.getByText("night.7z, every night at 02:14")).toBeVisible();
  await expect(bottom.getByRole("combobox", { name: "Result" })).toBeFocused();
  await expect(discard(page)).toHaveCount(0);
  const stored = (await rowNow(pat, team, asked.id, one.id)).sources[0]!.steps[0]!;
  expect(stored).toMatchObject({ outcome: "found", note: "night.7z, every night at 02:14" });
  pat.watcher.expectNone();
});

test("when the save is refused the other is not opened, nothing asks, and what was typed stays", async ({
  browser,
}) => {
  allow(240_000);
  const { team, pat, first, second, one } = await twoRows(browser, "Quick refused team");
  const lena = await asMember(browser, team, "lena");
  const page = pat.page;
  const [top, bottom] = [rowOf(page, first), rowOf(page, second)];

  await top.getByRole("button", { name: "Answer", exact: true }).click();
  await top.getByRole("textbox", { name: "Answer", exact: true }).fill("Yes: one a night.");
  const held = await holdBack(page, "PUT", new RegExp(`/rows/${one.id}/answer$`), { answer: false });
  await top.getByRole("button", { name: "Save", exact: true }).click();
  await held.arrived;
  await bottom.getByRole("button", { name: "Answer", exact: true }).click();
  // somebody takes the first out before its save arrives, so it is refused
  await lena.send("DELETE", `/workspaces/${team.id}/plan/rows/${one.id}`);
  held.release();

  await expect(page.locator(".toasts .toast").first()).toBeVisible();
  await frames(page);
  await expect(top.getByRole("textbox", { name: "Answer", exact: true })).toHaveValue("Yes: one a night.");
  await expect(bottom.getByRole("textbox", { name: "Answer", exact: true })).toHaveCount(0);
  await expect(discard(page)).toHaveCount(0);
  expectNoneBut(pat, /PUT .*\/answer -> 404/);
  lena.watcher.expectNone();
});
