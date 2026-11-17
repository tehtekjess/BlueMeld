// Self-test of the end-to-end harness: if the watcher stops noticing crashes and failed loads,
// the crawl would pass while the app is broken. These tests break a page on purpose.
import { test, expect, signIn, settle, Watcher } from "./fixtures";

test("the watcher notices a crashed page (the old Intel version page bug)", async ({ page, context }) => {
  await signIn(context, "ian");
  const versions = (await (await context.request.get("/v1/versions")).json()) as { id: string }[];
  // Recreate the old API: the version route without the fields the page reads.
  await page.route("**/v1/versions/*", async (route) => {
    if (!/\/v1\/versions\/ver_[^/]+$/.test(route.request().url())) return route.continue();
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    delete body.history;
    delete body.comments;
    await route.fulfill({ response: res, json: body });
  });
  const w = new Watcher(page);
  await page.goto(`/intel/versions/${versions[0]!.id}`);
  await settle(page, w);
  expect(w.problems.map((p) => p.kind)).toContain("crashed page");
  // The rest of the Intel app still works after the crash.
  await page.getByRole("link", { name: "Queue" }).click();
  await expect(page.getByTestId("error-boundary")).toHaveCount(0);
});

test("the watcher notices server errors", async ({ page, context }) => {
  await signIn(context, "ian");
  await page.route("**/v1/intel/overview", (route) => route.fulfill({ status: 500, json: { detail: "boom" } }));
  const w = new Watcher(page);
  await page.goto("/intel/");
  await settle(page, w);
  expect(w.problems.map((p) => p.kind)).toContain("server error");
});
