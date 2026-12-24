// A detection pasted over several lines, from Add findings to a report (SPEC 4.3 "Event suggestions", 4.14 autofill): its
// one event names its machine, its text wraps between words, and the report made from it asks for its behavior.
/// <reference lib="dom" />
import type { Locator } from "@playwright/test";
import { addFindings, dialog, openTab, side, type Click } from "./click-through/clicks";
import { reportAs, tickEvents } from "./click-through/reports";
import { expect, settle, signIn, teamCode, test } from "./fixtures";
import { atEveryWidth, layoutProblems } from "./widths";

interface Me {
  csrf_token: string;
  workspaces: { id: string }[];
}

/** The words of the text that are cut in two by the end of a line. A name may break after a hyphen, as in any text. */
const cutWords = (text: Locator): Promise<string[]> =>
  text.evaluate((el) => {
    const node = el.firstChild;
    const cut: string[] = [];
    for (const word of (el.textContent || "").matchAll(/[^\s-]+/g)) {
      const at = document.createRange();
      at.setStart(node!, word.index);
      at.setEnd(node!, word.index + word[0].length);
      if (new Set(Array.from(at.getClientRects()).map((r) => r.top)).size > 1) cut.push(word[0]);
    }
    return cut;
  });

test("a detection of several lines is one event on its machine, and its report starts with no log text (regression: the event named no machine)", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as Me;
  const ws = me.workspaces[0]!.id;
  const made = await context.request.post(`/v1/workspaces/${ws}/investigations`, {
    data: { title: "LSASS memory read" },
    headers: { "X-CSRF-Token": me.csrf_token },
  });
  const { investigation } = (await made.json()) as { investigation: { id: string } };
  const machine = `WKS-${teamCode()}-14`;
  const detection = [
    "Severity: Critical (90)  Tactic: Credential Access  Technique: T1003.001 OS Credential Dumping: LSASS Memory",
    `Host: ${machine}`,
    "User: CORP\\j.moreno",
    "Timestamp: 2026-09-21T10:15:07Z",
  ].join("\n");
  const doing = async (clicks: Click[]): Promise<void> => {
    for (const click of clicks) await click.do(page);
  };

  await page.goto(`/app/w/${ws}/i/${investigation.id}`);
  await settle(page, watcher);
  const findings = addFindings(
    { file: "detection.txt", source: "CrowdStrike Falcon", search: "", text: detection },
    { noSearch: true },
  );
  await doing(findings.slice(0, -1));

  const event = dialog(page).getByRole("region", { name: "Events to make" }).getByRole("listitem");
  await expect(event).toHaveCount(1);
  await expect(event).toContainText(`Credential access 2026-09-21 10:15:07Z → ${machine}`);
  const problems = await atEveryWidth(page, async () => [
    ...(await cutWords(event.locator(".sugg-line"))).map((word) => `${word} is cut in two`),
    ...(await layoutProblems(page)),
  ]);
  expect(problems).toEqual([]);

  await doing([...findings.slice(-1), openTab("Events")]);
  const saved = side(page)
    .getByRole("listitem")
    .filter({ hasText: /^Credential access/ });
  await expect(saved.getByRole("button", { name: machine })).toBeVisible();

  await doing([tickEvents("", /Credential access/), ...reportAs({ id: "T1003.001", name: "LSASS Memory" })]);
  const report = page.getByRole("dialog", { name: /^TTP report / });
  await expect(report.getByRole("textbox", { name: "Behavior" })).toHaveValue("");
  await expect(report.getByText("Describe the behavior in a sentence or two.").first()).toBeVisible();
  watcher.expectNone();
});
