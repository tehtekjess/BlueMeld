// The line a board's stream shows when it starts to overlap another board (SPEC Part 9, "System cards and overlap
// (deconfliction) cards"): what only the real stylesheets show, that its machines and buttons keep their shape.
/// <reference lib="dom" />
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, settle, signIn, teamCode, test } from "./fixtures";
import { atEveryWidth, layoutProblems } from "./widths";

/** Two machines for both boards to name, each a name a browser would break at its hyphens. New ones for each run: the
 * engines share one server, and a board overlaps every other that names its machines. */
const newMachines = (): string[] => {
  const code = teamCode();
  return [`WKS-${code}-14`, `FS-${code}-ARCHIVE-03`];
};

/** The narrowest the notice's own words may get, in pixels: about four words a line. */
const NOTICE_MIN_PX = 200;

interface Me {
  csrf_token: string;
  workspaces: { id: string }[];
}

/** A post through the API as the person signed in; answers what it made. */
async function post<T>(context: BrowserContext, me: Me, path: string, data: object): Promise<T> {
  const r = await context.request.post(path, { data, headers: { "X-CSRF-Token": me.csrf_token } });
  expect(r.ok(), `${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return (await r.json()) as T;
}

/** A new board of the person's team with one event between the two machines; answers its id. */
async function boardNaming(context: BrowserContext, me: Me, title: string, machines: string[]): Promise<string> {
  const path = `/v1/workspaces/${me.workspaces[0]!.id}/investigations`;
  const { investigation } = await post<{ investigation: { id: string } }>(context, me, path, { title });
  const [source, target] = machines.map((value) => ({ type: "host", value }));
  await post(context, me, `/v1/investigations/${investigation.id}/events`, {
    occurred_at: "2026-09-21T10:00:00Z",
    kind: "movement",
    source,
    target,
    description_analyst: "Signed in.",
  });
  return investigation.id;
}

/** What is wrong with the line at this width: words or a name outside their box, a control outside the line, or the
 * notice squeezed to a column. */
async function lineProblems(line: Locator): Promise<string[]> {
  return line.evaluate((el, minimum) => {
    const out: string[] = [];
    const frame = el.getBoundingClientRect();
    const outside = (a: DOMRect, b: DOMRect): boolean =>
      [b.left - a.left, b.top - a.top, a.right - b.right, a.bottom - b.bottom].some((over) => over > 1);
    for (const control of Array.from(el.querySelectorAll<HTMLElement>("button"))) {
      const box = control.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(control);
      if (outside(words.getBoundingClientRect(), box)) out.push(`${control.innerText} spills out of its button`);
      if (outside(box, frame)) out.push(`${control.innerText} leaves the line`);
    }
    const notice = el.querySelector(".sys-text")?.parentElement?.getBoundingClientRect().width ?? 0;
    if (notice < minimum) out.push(`the notice is ${Math.round(notice)}px wide`);
    return out;
  }, NOTICE_MIN_PX);
}

const overlapLine = (page: Page): Locator => page.locator(".sysline.sys-deconf");

test("an overlap line keeps its machines' names inside their buttons at every width (regression: WKS-CORP-14 broke at its hyphens and spilled out)", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as Me;
  const machines = newMachines();
  await boardNaming(context, me, "Sign-ins to the archive server from a finance workstation", machines);
  const second = await boardNaming(context, me, "The archive server read at night", machines);

  await page.goto(`/app/w/${me.workspaces[0]!.id}/i/${second}`);
  await settle(page, watcher);
  const line = overlapLine(page);
  await expect(line).toHaveCount(1);
  for (const name of [...machines, "Hop", "Peek", "Link", "Consolidate"])
    await expect(line.getByRole("button", { name })).toBeVisible();

  const problems = await atEveryWidth(page, async () => [
    ...(await lineProblems(line)),
    ...(await layoutProblems(page)),
  ]);

  expect(problems).toEqual([]);
  watcher.expectNone();
});
