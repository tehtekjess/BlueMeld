// The first-run setup (SPEC 7, "First-run setup"), end to end, on a server with no organization of the test's own
// (emptyServer.ts): its sign-in page offers the setup while its start's window is open; the organization and the first
// admin, typed from the keyboard alone, make it; and the admin lands in Admin, signed in, while the setup is gone. Each
// step, and the card once the window has passed, passes axe in both themes and keeps to the window at every supported
// width.
import type { Page } from "@playwright/test";
import { blocking, loadKnown, save, scanThemes, summarize, type A11yViolation } from "./a11y";
import { startEmptyServer, type EmptyServer } from "./emptyServer";
import { test as base, expect, allow, settle } from "./fixtures";
import { atEveryWidth, layoutProblems } from "./widths";

const PASSWORD = "copper kettle harbor";
const ORGANIZATION = "Halcyon Health";
/** A server's start, the steps and the admin's first page need this long in Chromium (the slower engines get more). */
const TEST_MS = 180_000;
/** The window the steps are typed in, put back after the checks at every width. */
const WINDOW = { width: 1440, height: 900 };
/** What `GET /v1/setup` answers once the start's window has passed (backend/bluemeld/firstrun/router.py). */
const WINDOW_PASSED = { open: false, closes_at: null, window_minutes: 15, password_min_chars: 12 };

const test = base.extend<{ server: EmptyServer }>({
  // Playwright passes the fixture's value on through the second argument (its docs call it `use`).
  server: async ({ browserName }, provide) => {
    allow(TEST_MS); // the server's start counts in the test's time
    const server = await startEmptyServer(browserName);
    try {
      await provide(server);
    } finally {
      await server.stop();
    }
  },
});

/** Type into the focused field, then press a key. */
async function typeThen(page: Page, text: string, key: string): Promise<void> {
  await page.keyboard.type(text);
  await page.keyboard.press(key);
}

test("a server with no organization is set up from the keyboard alone, and its admin lands in Admin", async ({
  page,
  server,
  watcher,
}) => {
  expect(server.address).toBe(`${server.baseURL}/`);
  await page.goto(`${server.baseURL}/`);
  await expect(page.getByRole("heading", { name: "Set up BlueMeld" })).toBeVisible();
  await expect(page.getByText(/The setup is open until /)).toBeVisible();

  // Step 1: the focus starts in the organization's name; Tab reaches each field and Next, and the arrow keys pick
  // what it's for.
  await expect(page.getByLabel("Organization name")).toBeFocused();
  await typeThen(page, ORGANIZATION, "Tab");
  await expect(page.getByLabel("Short name")).toHaveValue("halcyon-health");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: /Real incidents/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: /An exercise/ })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Next" })).toBeFocused();
  await page.keyboard.press("Enter");

  // Step 2: the first admin, the focus at the step's title; Enter in the last field creates the organization.
  await expect(page.getByRole("heading", { name: "You, the first administrator" })).toBeFocused();
  for (const [label, text] of [
    ["Your name", "Dana Whitfield"],
    ["Email", "dana@halcyon.example"],
    ["Password", PASSWORD],
    ["Password again", PASSWORD],
  ] as const) {
    await page.keyboard.press("Tab");
    await expect(page.getByLabel(label, { exact: true })).toBeFocused();
    await page.keyboard.type(text);
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "BlueMeld is set up" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText(`${ORGANIZATION} is ready`);

  await page.getByRole("link", { name: /Continue to Admin/ }).click();
  await page.waitForURL(`${server.baseURL}/admin/`);
  await settle(page, watcher);
  const me = (await (await page.request.get(`${server.baseURL}/v1/me`)).json()) as {
    user: { name: string; email: string };
    org: { name: string; coach_mode: string };
    apps: string[];
  };
  expect(me.user).toMatchObject({ name: "Dana Whitfield", email: "dana@halcyon.example" });
  expect(me.org).toMatchObject({ name: ORGANIZATION, coach_mode: "training" });
  expect(me.apps).toEqual(["admin"]);

  // The setup is gone: its routes answer 404, and the sign-in page no longer offers it.
  expect((await page.request.get(`${server.baseURL}/v1/setup`)).status()).toBe(404);
  const config = (await (await page.request.get(`${server.baseURL}/v1/auth/config`)).json()) as { setup: boolean };
  expect(config.setup).toBe(false);
  watcher.expectNone();
});

test("each step of the setup passes axe in both themes and keeps to the window at every width", async ({
  page,
  server,
  browserName,
  watcher,
}, info) => {
  const known = loadKnown();
  const found: A11yViolation[] = [];
  const layout: string[] = [];
  const check = async (): Promise<void> => {
    found.push(...(await scanThemes(page, { user: "setup", browser: browserName }, known)));
    layout.push(...(await atEveryWidth(page, () => layoutProblems(page))));
    await page.setViewportSize(WINDOW);
  };

  // The card once the window has passed: the server's own answer then, without waiting 15 minutes for it.
  await page.route(`${server.baseURL}/v1/setup`, (route) => route.fulfill({ json: WINDOW_PASSED }));
  await page.goto(`${server.baseURL}/`);
  await expect(page.getByRole("status")).toContainText("The setup is closed.");
  await check(); // closed
  await page.unroute(`${server.baseURL}/v1/setup`);
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByLabel("Organization name")).toBeVisible();
  await check(); // the organization, empty
  await page.getByLabel("Organization name").fill(ORGANIZATION);
  await check(); // the organization
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByText("Type your name, as your teams know you.")).toBeVisible();
  await check(); // the first admin, each field's problem showing
  await page.getByLabel("Your name").fill("Dana Whitfield");
  await page.getByLabel("Email").fill("dana@halcyon.example");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Password again").fill(PASSWORD);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("heading", { name: "BlueMeld is set up" })).toBeVisible();
  await check(); // done

  save(info, "setup", found);
  expect(blocking(found), summarize(blocking(found))).toEqual([]);
  expect(layout).toEqual([]);
  watcher.expectNone();
});
