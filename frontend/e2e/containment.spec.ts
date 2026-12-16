// What the map calls contained (SPEC 2.9, 4.5), as people see it: Gold reads what recording an action will show, the
// team's map says the same, and a system something ran on again is compromised again.
import { test, expect, allow, settle } from "./fixtures";
import { as, asMember, closeOpened, newTeam, type Person } from "./plan-kit";

test.afterEach(closeOpened);

interface Request {
  id: string;
}

/** The lead asks for an action on one of the team's systems, and it is endorsed and approved. */
async function approved(
  people: { lead: Person; intel: Person; management: Person },
  board: string,
  request: { action_key: string; target_system_id: string; justification: string },
): Promise<void> {
  const ar = await people.lead.send<Request>("POST", `/investigations/${board}/action-requests`, request);
  await people.intel.send("POST", `/action-requests/${ar.id}/endorse`, {});
  await people.management.send("POST", `/action-requests/${ar.id}/approve`, {});
}

/** Gold records the task as carried out, after reading what the map will show. */
async function carryOut(gold: Person, justification: string, says: string): Promise<void> {
  const task = gold.page.locator("article", { hasText: justification });
  await task.getByRole("button", { name: "Mark executed" }).click();
  const dialog = gold.page.getByRole("dialog");
  await expect(dialog).toContainText(says);
  await dialog.getByRole("button", { name: "Record execution" }).click();
  await expect(dialog).toBeHidden();
}

test("only isolating a system contains it, and activity on it after that shows", async ({ browser }) => {
  allow(180_000);
  const team = await newTeam(browser, "Containment");
  const lead = await asMember(browser, team, "lena");
  const people = { lead, intel: await as(browser, "ian"), management: await as(browser, "mara") };
  const gold = await as(browser, "gus");
  const stamp = Date.now().toString(36);
  const host = await lead.send<{ id: string; label: string }>("POST", `/workspaces/${team.id}/systems`, {
    label: "WKS-PAY-03",
    band: "blue",
  });
  const made = await lead.send<{ investigation: { id: string } }>("POST", `/workspaces/${team.id}/investigations`, {
    title: `Loader on ${host.label}`,
  });
  const board = made.investigation.id;
  const raise = (action_key: string, justification: string): Promise<void> =>
    approved(people, board, { action_key, target_system_id: host.id, justification });
  await raise("lockout_user", `Lock the account ${stamp}`);
  await raise("isolate_host_edr", `Isolate the machine ${stamp}`);
  const badge = lead.page.locator(`.nm-node[data-id="${host.id}"]`);
  await lead.page.goto(`/app/w/${team.id}?view=map`);
  await settle(lead.page, lead.watcher);
  await gold.page.goto("/gold/tasks");
  await settle(gold.page, gold.watcher);

  // a lockout aimed at the machine cuts nothing off
  await carryOut(gold, `Lock the account ${stamp}`, "The map shows no system as contained: this action cuts none off.");
  await expect(badge).toHaveAttribute("aria-label", /^WKS-PAY-03: .*, touched$/);

  // isolating it does; the team's map follows by itself
  await carryOut(gold, `Isolate the machine ${stamp}`, "The map shows WKS-PAY-03 as contained.");
  await expect(badge).toHaveAttribute("aria-label", /^WKS-PAY-03: .*, contained$/);
  await badge.hover();
  await expect(lead.page.locator(".nm-tip.show")).toContainText(/contained since \d{4}-\d{2}-\d{2} \d{2}:\d{2}Z/);

  // and something running on it after that shows
  await lead.send("POST", `/investigations/${board}/events`, {
    kind: "execution",
    occurred_at: new Date(Date.now() + 60_000).toISOString(),
    target: { system_id: host.id },
    description_analyst: "The loader ran again",
  });
  await expect(badge).toHaveAttribute("aria-label", /^WKS-PAY-03: .*, compromised$/);
  await lead.page.mouse.move(0, 0);
  await badge.hover();
  await expect(lead.page.locator(".nm-tip.show")).toContainText(/contained .+, active again \d{4}-/);

  for (const p of [lead, people.intel, people.management, gold]) p.watcher.expectNone();
});

test("a lockout is aimed at an account on the board, not at a system", async ({ browser }) => {
  allow(90_000);
  const team = await newTeam(browser, "Lockout");
  const lead = await asMember(browser, team, "lena");
  const made = await lead.send<{ investigation: { id: string } }>("POST", `/workspaces/${team.id}/investigations`, {
    title: "Stolen account",
  });
  await lead.send("POST", `/investigations/${made.investigation.id}/observables`, {
    type: "user",
    value: "CORP\\r.lopez",
  });
  const page = lead.page;
  await page.goto(`/app/w/${team.id}/i/${made.investigation.id}`);
  await settle(page, lead.watcher);

  await page.keyboard.press("a");
  const form = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Request action" }) });
  await form
    .getByLabel("Action", { exact: true })
    .selectOption({ label: "Lock out or disable a user account (Active Directory)" });
  const account = form.getByRole("combobox", { name: "Target" });
  await account.selectOption({ label: "CORP\\r.lopez (DOMAIN\\user)" });

  await form.getByRole("button", { name: "Raise request" }).click();
  await expect(form).toBeHidden();
  await expect(
    page.getByText(/Action request raised: Lock out or disable a user account on CORP\\r\.lopez/).first(),
  ).toBeVisible();
  lead.watcher.expectNone();
});
