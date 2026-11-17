import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { WorkspacesPage } from "./WorkspacesPage";
import org from "../test/fixtures/api/admin-organization.json";
import workspaces from "../test/fixtures/api/admin-workspaces.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { AdminWorkspace } from "./data";
import { bodyOf, control, dialog, fileInput, findToast, withLabels } from "./adminTestKit";

const me = meAdmin as unknown as Me;
const reported = workspaces.find((w) => w.reports > 0)!;
const fresh = workspaces.find((w) => w.reports === 0)!;
const newButton = `New ${me.org.labels.workspace.toLowerCase()}`;

/** The workspaces page over `rows`, accepting creates and edits. */
function renderWorkspaces(rows: AdminWorkspace[] = workspaces, extra: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({
    "GET /admin/workspaces": rows,
    "GET /admin/organization": org,
    "POST /admin/workspaces": {},
    "PATCH /admin/workspaces/:id": {},
    ...extra,
  });
  renderPage(<WorkspacesPage />, { me: who, path: "/workspaces" });
  return api;
}

/** Open the New dialog and type a name and a team code. */
async function startNew(name: string, code: string) {
  await userEvent.click(await screen.findByRole("button", { name: newButton }));
  await userEvent.type(control("Name", dialog()), name, { delay: null });
  if (code) await userEvent.type(control("Team code", dialog()), code, { delay: null });
}

describe("Admin Workspaces", () => {
  it("lists each workspace with its member count", async () => {
    mockApi({ "GET /admin/workspaces": workspaces, "GET /admin/organization": org });
    renderPage(<WorkspacesPage />, { me, path: "/workspaces" });
    for (const w of workspaces) {
      const row = (await screen.findByText(w.name)).closest("tr")!;
      expect(within(row).getByText(String(w.members))).toBeInTheDocument();
    }
    expect(screen.getByRole("heading", { name: me.org.labels.workspaces })).toBeInTheDocument();
  });

  it("shows a load error instead of an empty list when the list fails to load", async () => {
    mockApi({
      "GET /admin/workspaces": reply(500, { detail: "Database unavailable" }),
      "GET /admin/organization": org,
    });
    renderPage(<WorkspacesPage />, { me, path: "/workspaces" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent(
      `Could not load the ${me.org.labels.workspaces.toLowerCase()}`,
    );
    expect(screen.queryByText(/ yet$/)).not.toBeInTheDocument();
  });

  it("loads the list again from the load error's Try again", async () => {
    let calls = 0;
    mockApi({
      "GET /admin/workspaces": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : workspaces),
      "GET /admin/organization": org,
    });
    renderPage(<WorkspacesPage />, { me, path: "/workspaces" });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(reported.name)).toBeInTheDocument();
  });

  it("shows a spinner while the list loads", async () => {
    renderWorkspaces();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText(reported.name)).toBeInTheDocument();
  });

  it("says there are none yet, in the organization's words", async () => {
    renderWorkspaces([]);
    expect(await screen.findByText(`No ${me.org.labels.workspaces.toLowerCase()} yet`)).toBeInTheDocument();
  });

  it("says 'workspaces' when the organization has no label for them", async () => {
    renderWorkspaces([], {}, withLabels({ workspace: "", workspaces: "" }));
    expect(await screen.findByText("No workspaces yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New workspace" })).toBeInTheDocument();
  });

  it("counts each team's reports and shows its coach mode", async () => {
    const overriding: AdminWorkspace = { ...fresh, coach_mode: "guided" };
    renderWorkspaces([reported, overriding]);
    const row = async (name: string) => (await screen.findByText(name)).closest("tr")!;
    expect(within(await row(reported.name)).getByText(`${reported.reports} reports`)).toBeInTheDocument();
    expect(within(await row(reported.name)).getByText(`Organization default (${org.coach_mode})`)).toBeInTheDocument();
    expect(within(await row(overriding.name)).getByText("no reports yet")).toBeInTheDocument();
    expect(within(await row(overriding.name)).getByText("guided")).toBeInTheDocument();
    expect(within(await row(overriding.name)).getByText(/ignored: organization mode is locked/)).toBeInTheDocument();
  });

  it("does not call an override ignored when the organization's mode is not locked", async () => {
    renderWorkspaces([{ ...fresh, coach_mode: "guided" }], {
      "GET /admin/organization": { ...org, coach_mode_locked: false },
    });
    expect(await screen.findByText("guided")).toBeInTheDocument();
    expect(screen.queryByText(/ignored: organization mode is locked/)).not.toBeInTheDocument();
  });
});

describe("Admin Workspaces team codes", () => {
  it.each([
    ["B", false],
    ["BL", true],
    ["BLUEBLUE10", true],
    ["1BLUE", false],
  ])("treats the team code %s as valid: %s", async (code, valid) => {
    renderWorkspaces();
    await startNew("Cyan team", code);
    expect(within(dialog()).getByRole("button", { name: "Create" })).toHaveProperty("disabled", !valid);
    expect(control("Team code", dialog())).toHaveAttribute("aria-invalid", String(!valid));
  });

  it("stops the code at 10 characters", async () => {
    renderWorkspaces();
    await startNew("Cyan team", "ABCDEFGHIJK");
    expect(control("Team code", dialog())).toHaveValue("ABCDEFGHIJ");
  });

  it("upper-cases the code and drops anything but letters and digits", async () => {
    renderWorkspaces();
    await startNew("Cyan team", "cy-an 3");
    expect(control("Team code", dialog())).toHaveValue("CYAN3");
  });

  it("shows the report keys the code will start, naming Management as the organization does", async () => {
    renderWorkspaces([], {}, withLabels({ management: "Exercise control" }));
    await startNew("Cyan team", "CYAN3");
    expect(within(dialog()).getByText(/e\.g\. CYAN3-T1, so Exercise control can see which team/)).toBeVisible();
  });

  it.each([
    [9, "Fixed: BLUE1 is already on 9 reports."],
    [1, "Fixed: BLUE1 is already on 1 report."],
  ])("fixes the code once the team has %s reports", async (reports, hint) => {
    const ws: AdminWorkspace = { ...reported, code: "BLUE1", reports };
    renderWorkspaces([ws]);
    await userEvent.click(await screen.findByText(ws.name));
    expect(control("Team code", dialog())).toBeDisabled();
    expect(within(dialog()).getByText(hint)).toBeInTheDocument();
  });
});

describe("Admin Workspaces dialog", () => {
  it("creates a workspace, leaving out a blank slug and coach mode", async () => {
    const api = renderWorkspaces();
    await startNew("  Cyan team ", "CYAN3");
    expect(screen.getByRole("heading", { name: newButton })).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.called("POST /admin/workspaces")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/workspaces")[0])).toEqual({ name: "Cyan team", code: "CYAN3" });
    expect(await findToast("Created")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("creates a workspace with its own slug and coach mode", async () => {
    const api = renderWorkspaces();
    await startNew("Cyan team", "CYAN3");
    await userEvent.type(control("Slug", dialog()), "cyan", { delay: null });
    await userEvent.selectOptions(control("Coach mode override", dialog()), "guided");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.called("POST /admin/workspaces")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/workspaces")[0])).toEqual({
      name: "Cyan team",
      slug: "cyan",
      code: "CYAN3",
      coach_mode: "guided",
    });
  });

  it("needs a name before it can create", async () => {
    renderWorkspaces();
    await startNew("   ", "CYAN3");
    expect(within(dialog()).getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("needs a name before it can save an edit", async () => {
    const api = renderWorkspaces();
    await userEvent.click(await screen.findByText(fresh.name));
    await userEvent.clear(control("Name", dialog()));

    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));

    expect(within(dialog()).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(api.called(`PATCH /admin/workspaces/${fresh.id}`)).toHaveLength(0);
  });

  it("keeps the dialog open with the server's reason when creating fails", async () => {
    renderWorkspaces(workspaces, { "POST /admin/workspaces": reply(409, { detail: "The code CYAN3 is taken" }) });
    await startNew("Cyan team", "CYAN3");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    expect(await findToast("The code CYAN3 is taken")).toBeInTheDocument();
    expect(dialog()).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Create" })).toBeEnabled();
  });

  it("saves a reported team's name and coach mode, but never its code", async () => {
    const api = renderWorkspaces();
    await userEvent.click(await screen.findByText(reported.name));
    expect(control("Slug", dialog())).toBeDisabled();
    expect(within(dialog()).getByText("Slugs are fixed once created")).toBeInTheDocument();
    await userEvent.type(control("Name", dialog()), " (north)", { delay: null });
    await userEvent.selectOptions(control("Coach mode override", dialog()), "operational");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/workspaces/${reported.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/workspaces/${reported.id}`)[0])).toEqual({
      name: `${reported.name} (north)`,
      coach_mode: "operational",
    });
    expect(await findToast("Saved")).toBeInTheDocument();
  });

  it("changes the code of a team that has not reported yet", async () => {
    const api = renderWorkspaces();
    await userEvent.click(await screen.findByText(fresh.name));
    const code = control("Team code", dialog());
    await userEvent.clear(code);
    await userEvent.type(code, "TEAL2", { delay: null });
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/workspaces/${fresh.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/workspaces/${fresh.id}`)[0])).toEqual({
      name: fresh.name,
      coach_mode: "",
      code: "TEAL2",
    });
  });

  it("closes on Cancel without saving", async () => {
    const api = renderWorkspaces();
    await userEvent.click(await screen.findByText(fresh.name));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`PATCH /admin/workspaces/${fresh.id}`)).toHaveLength(0);
  });
});

describe("Admin Workspaces CSV import", () => {
  const csv = new File(["name,slug,code\nCyan team,cyan,CYAN3\n"], "teams.csv", { type: "text/csv" });

  it("shows the header row as a file needs it, without spaces (regression: a copied header lost the codes)", async () => {
    renderWorkspaces();

    expect(await screen.findByText("name,slug,code")).toBeVisible();
  });

  it.each([
    [1, "1 workspace created"],
    [3, "3 workspaces created"],
  ])("says how many were created (%s)", async (created, message) => {
    const api = renderWorkspaces(workspaces, { "POST /admin/import/workspaces": { created, skipped: [] } });
    await screen.findByText(nth(workspaces, 0).name);
    await userEvent.upload(fileInput(), csv);
    expect(await findToast(message)).toBeInTheDocument();
    expect((api.called("POST /admin/import/workspaces")[0]?.body as FormData).get("file")).toBe(csv);
  });

  it("lists the rows an import skipped, until dismissed", async () => {
    const line = "line 3: a team already has the slug red; the row was skipped";
    renderWorkspaces(workspaces, { "POST /admin/import/workspaces": { created: 1, skipped: [line] } });
    await screen.findByText(nth(workspaces, 0).name);
    await userEvent.upload(fileInput(), csv);
    expect(await screen.findByText(line)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  it("shows why an import was refused", async () => {
    renderWorkspaces(workspaces, {
      "POST /admin/import/workspaces": reply(422, { detail: "Row 2: the code 9X must start with a letter" }),
    });
    await screen.findByText(nth(workspaces, 0).name);
    await userEvent.upload(fileInput(), csv);
    expect(await findToast("Row 2: the code 9X must start with a letter")).toBeInTheDocument();
  });
});
