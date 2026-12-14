// The first-run setup (SPEC 7, "First-run setup"), end to end, on a server with no organization of the test's own
// (emptyServer.ts): its sign-in page offers the setup; the code from its log, the organization and the first admin,
// typed from the keyboard alone, make it; and the admin lands in Admin, signed in, while the setup is gone. Each step
// passes axe in both themes and keeps to the window at every supported width.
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

  // Step 1: the code as the log shows it, typed in lower case and without its hyphens.
  await expect(page.getByRole("textbox", { name: "Setup code" })).toBeFocused();
  await typeThen(page, server.code.replaceAll("-", "").toLowerCase(), "Enter");

  // Step 2: the focus starts at the step's title; Tab reaches each field and the buttons, and the arrow keys pick
  // what it's for.
  await expect(page.getByRole("heading", { name: "Your organization" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Organization name")).toBeFocused();
  await typeThen(page, ORGANIZATION, "Tab");
  await expect(page.getByLabel("Short name")).toHaveValue("halcyon-health");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: /Real incidents/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: /An exercise/ })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Next" })).toBeFocused();
  await page.keyboard.press("Enter");

  // Step 3: the first admin; Enter in the last field creates the organization.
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

  await page.goto(`${server.baseURL}/`);
  await expect(page.getByRole("heading", { name: "Set up BlueMeld" })).toBeVisible();
  await check(); // the code, empty
  await page.getByRole("textbox", { name: "Setup code" }).fill("2222-2222-2222");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("alert")).toContainText("That setup code is wrong");
  await check(); // a wrong code refused
  await page.getByRole("textbox", { name: "Setup code" }).fill(server.code);
  await page.getByRole("button", { name: "Next" }).click();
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
  // The one refusal the test asked for: the wrong code.
  const unasked = watcher.problems.filter((p) => p.detail !== "POST /v1/setup/code -> 422");
  expect(unasked, unasked.map((p) => `${p.kind} at ${p.url}: ${p.detail}`).join("\n")).toEqual([]);
});
