// Layout that only real CSS shows: the component tests run without the stylesheets.
import type { Locator, Page } from "@playwright/test";
import { test, expect, signIn, settle } from "./fixtures";

/** A search box sized like one line of text, not stretched by the column it sits in. */
const ONE_LINE_MAX_PX = 48;

async function boxHeight(box: Locator): Promise<number> {
  const rect = await box.boundingBox();
  if (!rect) throw new Error("the search box is not on screen");
  return rect.height;
}

/** The dialog with `title`, once it is open. */
async function dialog(page: Page, title: string | RegExp): Promise<Locator> {
  const d = page.getByRole("dialog", { name: title });
  await expect(d).toBeVisible();
  return d;
}

test("a picker's search box stays one line tall in a dialog (regression: an empty band under it)", async ({
  page,
  context,
  watcher,
}) => {
  await signIn(context, "lee");
  const me = (await (await context.request.get("/v1/me")).json()) as { workspaces: { id: string }[] };
  const ws = me.workspaces[0]!.id;
  const systems = (await (await context.request.get(`/v1/workspaces/${ws}/systems`)).json()) as { id: string }[];
  const boards = (await (await context.request.get(`/v1/workspaces/${ws}/investigations`)).json()) as {
    id: string;
    raw_status: string;
  }[];

  // a system's Merge into…: the system picker
  await page.goto(`/app/w/${ws}?view=map&system=${systems[0]!.id}`);
  await settle(page, watcher);
  await page.getByRole("button", { name: "Merge into…" }).click();
  const merge = await dialog(page, /^Merge .+ into…$/);
  expect(await boxHeight(merge.locator(".search-box"))).toBeLessThanOrEqual(ONE_LINE_MAX_PX);
  await page.keyboard.press("Escape");

  // a board's Link: the board search sits straight in the dialog body
  await page.goto(`/app/w/${ws}/i/${boards.find((b) => b.raw_status === "open")!.id}`);
  await settle(page, watcher);
  await page
    .getByRole("complementary", { name: "Investigation details" })
    .getByRole("button", { name: "Link", exact: true })
    .click();
  const link = await dialog(page, "Link another investigation");
  expect(await boxHeight(link.locator(".search-box"))).toBeLessThanOrEqual(ONE_LINE_MAX_PX);
  watcher.expectNone();
});
