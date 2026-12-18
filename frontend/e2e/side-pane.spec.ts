// The board's side pane folded away, and in a window of its own (SPEC Part 9, "Side pane tabs" and "The details in a
// window of their own"): what only a real browser shows, its windows, keys and layout, in every engine.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, settle, signIn, slowdown, test, type Watcher } from "./fixtures";
import { atEveryWidth, layoutProblems } from "./widths";

interface Boards {
  ws: string;
  open: { id: string; title: string }[];
}

async function boards(context: BrowserContext): Promise<Boards> {
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  const ws = me.workspaces[0]!.id;
  const all = (await (await context.request.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    title: string;
    raw_status: string;
  }[];
  return { ws, open: all.filter((b) => b.raw_status === "open") };
}

/** The window's title for a board titled `title`: "Details · #{number} {title}". */
const detailsTitle = (title: string): RegExp =>
  new RegExp(`^Details · #\\d+ ${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

/** An open board with another open board adjacent to it, and the closest of those, which Hop goes to. */
async function adjacentPair(context: BrowserContext, open: Boards["open"]): Promise<[Boards["open"][number], string]> {
  for (const board of open) {
    const adjacent = (await (await context.request.get(`/v1/investigations/${board.id}/adjacent`)).json()) as {
      investigation: { title: string };
    }[];
    if (adjacent[0]) return [board, adjacent[0].investigation.title];
  }
  throw new Error("No open board has an adjacent one");
}

/** Hop from the board to the closest board adjacent to it (Adjacent, N): another board in the same page. */
async function hop(page: Page): Promise<void> {
  await page.locator(".stream").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("n");
  await page
    .getByRole("dialog", { name: /^Adjacent/ })
    .getByRole("button", { name: "Hop" })
    .first()
    .click();
}

const pane = (page: Page): Locator => page.getByRole("complementary", { name: "Investigation details" });
const strip = (page: Page): Locator => page.locator(".pane-strip");
const detailsWindow = (page: Page): Locator =>
  page.getByRole("button", { name: "Open the details in their own window" });

async function openBoard(page: Page, watcher: Watcher, at: string): Promise<void> {
  await page.goto(at);
  await settle(page, watcher);
}

/** Open the details in their own window, from the strip when the pane is folded, else from the board's ⋯ menu, and
 * wait for them to show there. */
async function detach(page: Page): Promise<Page> {
  const popup = page.waitForEvent("popup");
  if (!(await strip(page).isVisible())) await page.locator(".board-head").getByRole("button", { name: "More" }).click();
  await detailsWindow(page).click();
  const win = await popup;
  await expect(win.getByRole("button", { name: "Put back on the board" })).toBeVisible();
  return win;
}

test("the pane folds into a strip and opens again, by click and by key, and stays as it was left", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const { ws, open } = await boards(context);
  await openBoard(page, watcher, `/app/w/${ws}/i/${open[0]!.id}`);

  await page.getByRole("button", { name: "Hide the details (0)" }).click();
  await expect(strip(page)).toBeVisible();
  await strip(page)
    .getByRole("tab", { name: /^Events/ })
    .click();
  await expect(pane(page).getByRole("tab", { name: /^Events/ })).toHaveAttribute("aria-selected", "true");

  await page.locator(".stream").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("0");
  await expect(strip(page)).toBeVisible();
  await page.reload();
  await settle(page, watcher);
  await expect(strip(page)).toBeVisible();
  await page.keyboard.press("4");
  await expect(pane(page).getByRole("tab", { name: /^Observables/ })).toHaveAttribute("aria-selected", "true");
  watcher.expectNone();
});

test("folded, the strip and the board keep to the window at every width, and its buttons stay in view on a low screen", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const { ws, open } = await boards(context);
  await openBoard(page, watcher, `/app/w/${ws}/i/${open[0]!.id}`);
  await page.getByRole("button", { name: "Hide the details (0)" }).click();

  expect(await atEveryWidth(page, () => layoutProblems(page))).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole("button", { name: "Show the details (0)" })).toBeInViewport();
  await expect(detailsWindow(page)).toBeInViewport();
  watcher.expectNone();
});

test("in a window of its own the pane works with the board, follows it to another board, and comes back", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const { ws, open } = await boards(context);
  const [first, next] = await adjacentPair(context, open);
  await openBoard(page, watcher, `/app/w/${ws}/i/${first.id}`);
  const win = await detach(page);
  await expect(strip(page)).toHaveClass(/detached/);
  await expect(win).toHaveTitle(detailsTitle(first.title));

  // a tab picked on the strip shows in the window; an event ticked in the window is selected on the board
  await strip(page)
    .getByRole("tab", { name: /^Events/ })
    .click();
  await expect(win.getByRole("tab", { name: /^Events/ })).toHaveAttribute("aria-selected", "true");
  await win.getByRole("checkbox", { name: "Select for a TTP report" }).first().check();
  await expect(page.getByText("1 event selected")).toBeVisible();

  // another board, in the same page: the window shows its details (a reload would close it)
  await hop(page);
  await expect(page).not.toHaveURL(new RegExp(first.id));
  await settle(page, watcher);
  await expect(strip(page)).toHaveClass(/detached/);
  await expect(win).toHaveTitle(detailsTitle(next), { timeout: 15_000 * slowdown() });

  // Put back, in the window: it closes, and the pane is on the board at the window's tab
  await win.getByRole("tab", { name: /^Evidence/ }).click();
  const closed = win.waitForEvent("close");
  await win.getByRole("button", { name: "Put back on the board" }).click();
  await closed;
  await expect(pane(page).getByRole("tab", { name: /^Evidence/ })).toHaveAttribute("aria-selected", "true");
  watcher.expectNone();
});

test("closing the details' window brings them back, and leaving the boards closes it", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const { ws, open } = await boards(context);
  await openBoard(page, watcher, `/app/w/${ws}/i/${open[0]!.id}`);
  await page.getByRole("button", { name: "Hide the details (0)" }).click();

  const win = await detach(page);
  await win.close();
  await expect(pane(page).locator(".side-tabs")).toBeVisible({ timeout: 10_000 * slowdown() });

  const again = await detach(page);
  const closed = again.waitForEvent("close");
  await page.getByRole("link", { name: "Plan" }).click();
  await closed;
  watcher.expectNone();
});
