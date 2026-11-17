import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, renderPage, reply } from "../test/render";
import { UsersPage } from "./UsersPage";
import org from "../test/fixtures/api/admin-organization.json";
import users from "../test/fixtures/api/admin-users.json";
import workspaces from "../test/fixtures/api/admin-workspaces.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { AdminUser } from "./data";
import { bodyOf, control, dialog, fileInput, findToast } from "./adminTestKit";

const me = meAdmin as unknown as Me;
const other = users.find((u) => u.id !== me.user.id && u.email !== me.user.email)!;
const taken = users.find((u) => u.id !== other.id)!;
const self = users.find((u) => u.id === me.user.id)!;
const [ws1, ws2] = [nth(workspaces, 0), nth(workspaces, 1)];
const inWs2 = users.find((u) => u.roles.some((r) => r.workspace_id === ws2.id))!;

/** The users page over `list`, accepting creates, edits and imports; `refresh` reloads the signed-in user. */
function renderUsers(list: unknown[] = users, extra: Record<string, unknown> = {}, refresh?: () => Promise<void>) {
  const api = mockApi({
    "GET /admin/users": list,
    "GET /admin/workspaces": workspaces,
    "GET /admin/organization": org,
    "POST /admin/users": {},
    "PATCH /admin/users/:id": {},
    ...extra,
  });
  renderPage(<UsersPage />, { me, path: "/users", refresh });
  return api;
}

/** Open the dialog for the user with this email. */
async function edit(email: string) {
  await userEvent.click(await screen.findByText(email));
  return dialog();
}

/** The role select for a workspace in the open dialog. */
function workspaceRole(name: string): HTMLElement {
  return within(dialog()).getByText(name).parentElement!.querySelector("select")!;
}

describe("Admin Users", () => {
  it("keeps the dialog open and says the email is in use when the server refuses it (defect 9)", async () => {
    const api = mockApi({
      "GET /admin/users": users,
      "GET /admin/workspaces": workspaces,
      "GET /admin/organization": org,
      "PATCH /admin/users/:id": reply(409, { detail: "That email is already in use" }),
    });
    renderPage(<UsersPage />, { me, path: "/users" });
    await userEvent.click(await screen.findByText(other.email));
    const email = screen.getByDisplayValue(other.email);
    await userEvent.clear(email);
    await userEvent.type(email, taken.email, { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("That email is already in use")).toBeInTheDocument();
    const body = api.called(`PATCH /admin/users/${other.id}`)[0]?.body as { email: string } | undefined;
    expect(body?.email).toBe(taken.email);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("explains that a blank roles cell keeps a user's roles (defect 10)", async () => {
    mockApi({ "GET /admin/users": users, "GET /admin/workspaces": workspaces, "GET /admin/organization": org });
    renderPage(<UsersPage />, { me, path: "/users" });
    expect(
      await screen.findByText(/a blank one\s+leaves them unchanged\. The import never removes your own admin role\./),
    ).toBeInTheDocument();
  });

  it("shows a load error instead of 'No users match' when the list fails to load", async () => {
    mockApi({
      "GET /admin/users": reply(500, { detail: "Database unavailable" }),
      "GET /admin/workspaces": workspaces,
      "GET /admin/organization": org,
    });
    renderPage(<UsersPage />, { me, path: "/users" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the users");
    expect(screen.queryByText("No users match")).not.toBeInTheDocument();
  });

  it("loads the users again from the load error's Try again", async () => {
    let calls = 0;
    mockApi({
      "GET /admin/users": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : users),
      "GET /admin/workspaces": workspaces,
      "GET /admin/organization": org,
    });
    renderPage(<UsersPage />, { me, path: "/users" });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(other.email)).toBeInTheDocument();
  });

  it("shows a spinner while the users load", async () => {
    renderUsers();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText(`${users.length} of ${users.length}`)).toBeInTheDocument();
  });

  it("names each workspace role with its workspace", async () => {
    renderUsers();
    const row = (await screen.findByText(inWs2.email)).closest("tr")!;
    expect(within(row).getByText(new RegExp(`· ${ws2.name}$`))).toBeInTheDocument();
  });

  it("describes users without roles, a password or a sign-in, and inactive ones", async () => {
    const sso: AdminUser = { ...other, id: `${other.id}_sso`, email: "sso@demo.test", sso: true };
    const bare: AdminUser = {
      ...other,
      id: `${other.id}_bare`,
      email: "bare@demo.test",
      roles: [{ role: "lead", workspace_id: "ws_gone" }],
      has_password: false,
      active: false,
      last_login_at: null,
    };
    const none: AdminUser = { ...other, id: `${other.id}_none`, email: "none@demo.test", roles: [] };
    renderUsers([sso, bare, none]);
    const row = async (email: string) => (await screen.findByText(email)).closest("tr")!;
    expect(within(await row(sso.email)).getByText("SSO")).toBeInTheDocument();
    expect(within(await row(bare.email)).getByText("No password")).toBeInTheDocument();
    expect(within(await row(bare.email)).getByText("never signed in")).toBeInTheDocument();
    expect(within(await row(bare.email)).getByText("Inactive")).toBeInTheDocument();
    expect(within(await row(bare.email)).getByText("Lead · ?")).toBeInTheDocument();
    expect(within(await row(none.email)).getByText("No roles")).toBeInTheDocument();
  });
});

describe("Admin Users search", () => {
  it.each([
    ["name", other.display_name.toUpperCase(), other.email],
    ["email", other.email, other.email],
    ["workspace", ws2.name, inWs2.email],
  ])("finds a user by %s", async (_what, text, email) => {
    renderUsers();
    await userEvent.type(await screen.findByPlaceholderText("Search name, email, role, workspace"), text, {
      delay: null,
    });
    expect(screen.getByText(email)).toBeInTheDocument();
    expect(screen.queryByText(self.email)).not.toBeInTheDocument();
  });

  it("finds users by role", async () => {
    renderUsers();
    await userEvent.type(await screen.findByPlaceholderText("Search name, email, role, workspace"), "admin", {
      delay: null,
    });
    expect(screen.getByText(`1 of ${users.length}`)).toBeInTheDocument();
    expect(screen.getByText(self.email)).toBeInTheDocument();
  });

  it("says No users match when nothing matches", async () => {
    renderUsers();
    await userEvent.type(await screen.findByPlaceholderText("Search name, email, role, workspace"), "nobody-here", {
      delay: null,
    });
    expect(screen.getByText("No users match")).toBeInTheDocument();
    expect(screen.getByText(`0 of ${users.length}`)).toBeInTheDocument();
  });
});

describe("Admin Users dialog", () => {
  it("creates a user with a password, clearance, executor groups and roles", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderUsers([other]);
    await user.click(await screen.findByRole("button", { name: "New user" }));
    expect(within(dialog()).getByText("Leave blank for SSO-only accounts")).toBeInTheDocument();
    await user.type(control("Display name", dialog()), "  Dana Cruz ");
    await user.type(control("Email", dialog()), "dana@demo.test");
    await user.type(control("Password", dialog()), "correct horse");
    await user.selectOptions(control("TLP clearance", dialog()), "RED");
    await user.type(control("Executor groups", dialog()), "gold; netops ,");
    await user.click(within(dialog()).getByRole("checkbox", { name: "Management" }));
    await user.selectOptions(workspaceRole(ws1.name), "lead");
    await user.click(within(dialog()).getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(api.called("POST /admin/users")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/users")[0])).toEqual({
      display_name: "Dana Cruz",
      email: "dana@demo.test",
      password: "correct horse",
      tlp_clearance: "RED",
      executor_groups: ["gold", "netops"],
      roles: [{ role: "management" }, { role: "lead", workspace_id: ws1.id }],
    });
    expect(await findToast("User created")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("requires a name and an email, and sends nothing without them", async () => {
    const api = renderUsers();
    await userEvent.click(await screen.findByRole("button", { name: "New user" }));
    await userEvent.type(control("Display name", dialog()), "Dana Cruz", { delay: null });
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create user" }));
    expect(await findToast("Name and email are required")).toBeInTheDocument();
    expect(api.called("POST /admin/users")).toHaveLength(0);
    expect(dialog()).toBeInTheDocument();
  });

  it("offers the organization's TLP levels, starting a new user at AMBER", async () => {
    renderUsers();
    await userEvent.click(await screen.findByRole("button", { name: "New user" }));
    const select = await waitFor(() => {
      const el = control("TLP clearance", dialog()) as HTMLSelectElement;
      expect(el.options).toHaveLength(org.options.tlp.length);
      return el;
    });
    expect(select).toHaveValue("AMBER");
    expect([...select.options].map((o) => o.text)).toEqual(org.options.tlp.map((t) => `TLP:${t}`));
  });

  it("keeps the password when it is left blank, and sends whether the user is active", async () => {
    const api = renderUsers();
    await edit(other.email);
    expect(
      within(dialog()).getByText("Leave blank to keep the current password. A new one signs them out everywhere."),
    ).toBeInTheDocument();
    await userEvent.selectOptions(control("TLP clearance", dialog()), "GREEN");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/users/${other.id}`)).toHaveLength(1));
    const body = bodyOf(api.called(`PATCH /admin/users/${other.id}`)[0]);
    expect(body).not.toHaveProperty("password");
    expect(body).toMatchObject({ tlp_clearance: "GREEN", active: true });
    expect(await findToast("User updated")).toBeInTheDocument();
  });

  it("deactivates a user, saying it signs them out", async () => {
    const api = renderUsers();
    await edit(other.email);
    expect(
      within(dialog()).getByText("Inactive users are signed out at once and cannot sign in; their history stays."),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /Active/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/users/${other.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/users/${other.id}`)[0]).active).toBe(false);
  });

  it("removes a workspace role when it is set to No access", async () => {
    const api = renderUsers();
    await edit(inWs2.email);
    await userEvent.selectOptions(workspaceRole(ws2.name), "");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/users/${inWs2.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/users/${inWs2.id}`)[0]).roles).toEqual([]);
  });

  it("won't let the admin remove their own admin role or deactivate themselves", async () => {
    renderUsers();
    await edit(self.email);
    expect(within(dialog()).getByRole("checkbox", { name: "Admin" })).toBeDisabled();
    expect(within(dialog()).getByRole("checkbox", { name: "Admin" })).toBeChecked();
    expect(within(dialog()).getByRole("checkbox", { name: /Active/ })).toBeDisabled();
    expect(within(dialog()).getByText("You cannot deactivate yourself")).toBeInTheDocument();
    expect(
      within(dialog()).getByText("Leave blank to keep the current password. A new one signs you out everywhere else."),
    ).toBeInTheDocument();
  });

  it("reloads the signed-in user after the admin edits their own account, so the area switcher updates (regression: it kept the old roles until a reload)", async () => {
    const refresh = vi.fn(() => Promise.resolve());
    renderUsers(users, {}, refresh);
    await edit(self.email);
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: "Gold" }));

    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));

    expect(await findToast("User updated")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not reload the signed-in user after editing someone else", async () => {
    const refresh = vi.fn(() => Promise.resolve());
    renderUsers(users, {}, refresh);
    await edit(other.email);

    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));

    expect(await findToast("User updated")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refuses to save the admin's own account without the admin role", async () => {
    const api = renderUsers([{ ...self, roles: [] }]);
    await edit(self.email);
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    expect(await findToast("You cannot remove your own admin role")).toBeInTheDocument();
    expect(api.called(`PATCH /admin/users/${self.id}`)).toHaveLength(0);
  });

  it("shows a lead who is also an investigator in a workspace as its lead", async () => {
    const both: AdminUser = {
      ...other,
      roles: [
        { role: "lead", workspace_id: ws1.id },
        { role: "investigator", workspace_id: ws1.id },
      ],
    };
    renderUsers([both]);
    await edit(both.email);
    expect(workspaceRole(ws1.name)).toHaveValue("lead");
    expect(workspaceRole(ws2.name)).toHaveValue("");
  });

  it("tells an SSO user's admin that a password is optional", async () => {
    const sso: AdminUser = { ...other, sso: true };
    renderUsers([sso]);
    await edit(sso.email);
    expect(within(dialog()).getByText("Reset password")).toBeInTheDocument();
    expect(within(dialog()).getByText("Signs in with SSO; a password is optional")).toBeInTheDocument();
  });

  it("shows the password rule beside the password field, with the server's least length", async () => {
    const options = { ...org.options, password_min_chars: 14 };
    renderUsers(users, { "GET /admin/organization": { ...org, options } });
    await userEvent.click(await screen.findByRole("button", { name: "New user" }));
    expect(await within(dialog()).findByText("At least 14 characters, and not a common password.")).toBeInTheDocument();
    expect(within(dialog()).getByText("Leave blank for SSO-only accounts")).toBeInTheDocument();
  });

  it("keeps the dialog open and says why when the server refuses the password", async () => {
    const user = userEvent.setup({ delay: null });
    const refused = "A password needs at least 12 characters";
    const api = renderUsers([other], { "POST /admin/users": reply(422, { detail: refused }) });
    await user.click(await screen.findByRole("button", { name: "New user" }));
    await user.type(control("Display name", dialog()), "Dana Cruz");
    await user.type(control("Email", dialog()), "dana@demo.test");
    await user.type(control("Password", dialog()), "short");
    await user.click(within(dialog()).getByRole("button", { name: "Create user" }));
    expect(await findToast(refused)).toBeInTheDocument();
    expect(api.called("POST /admin/users")).toHaveLength(1);
    expect(dialog()).toBeInTheDocument();
  });

  it("says there are no workspaces to grant", async () => {
    renderUsers(users, { "GET /admin/workspaces": [] });
    await userEvent.click(await screen.findByRole("button", { name: "New user" }));
    expect(await within(dialog()).findByText("No workspaces yet.")).toBeInTheDocument();
  });

  it("shows the workspaces' load error instead of saying there are none to grant", async () => {
    renderUsers(users, { "GET /admin/workspaces": reply(500, { detail: "Database unavailable" }) });

    await userEvent.click(await screen.findByRole("button", { name: "New user" }));

    const error = await within(dialog()).findByTestId("load-error");
    expect(error).toHaveTextContent(`Could not load the ${me.org.labels.workspaces.toLowerCase()}`);
    expect(error).toHaveTextContent("Database unavailable");
    expect(within(dialog()).queryByText("No workspaces yet.")).not.toBeInTheDocument();
  });

  it("loads the workspaces to grant again from the load error's Try again", async () => {
    const api = renderUsers(users, { "GET /admin/workspaces": failOnce(workspaces) });
    await userEvent.click(await screen.findByRole("button", { name: "New user" }));
    const error = await within(dialog()).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog()).findByText(ws1.name)).toBeInTheDocument();
    expect(api.called("GET /admin/workspaces")).toHaveLength(2);
  });

  it("closes on Cancel without saving", async () => {
    const api = renderUsers();
    await edit(other.email);
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`PATCH /admin/users/${other.id}`)).toHaveLength(0);
  });
});

describe("Admin Users CSV import", () => {
  const csv = new File(["email,display_name\ndana@demo.test,Dana Cruz\n"], "users.csv", { type: "text/csv" });

  it("shows the header row as a file needs it, without spaces (regression: a copied header lost the roles)", async () => {
    renderUsers();

    await userEvent.click(await screen.findByText("CSV format"));

    expect(screen.getByText("email,display_name,password,roles,tlp_clearance,executor_groups")).toBeVisible();
  });

  it("uploads the file and lists what was created, updated and refused", async () => {
    const api = renderUsers(users, {
      "POST /admin/import/users": { created: 2, updated: 1, errors: ["Row 4: unknown workspace blue-9"] },
    });
    await screen.findByText(other.email);
    await userEvent.upload(fileInput(), csv);
    expect(await screen.findByText(/Imported: 2 created, 1 updated\./)).toBeInTheDocument();
    expect(screen.getByText("Row 4: unknown workspace blue-9")).toBeInTheDocument();
    expect((api.called("POST /admin/import/users")[0]?.body as FormData).get("file")).toBe(csv);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Imported:/)).not.toBeInTheDocument();
  });

  it("reloads the workspaces after an import, whose roles change their member counts (regression KD-35)", async () => {
    const api = renderUsers(users, { "POST /admin/import/users": { created: 1, updated: 0, errors: [] } });
    await screen.findByText(other.email);
    const loads = api.called("GET /admin/workspaces").length;

    await userEvent.upload(fileInput(), csv);

    await waitFor(() => expect(api.called("GET /admin/workspaces").length).toBeGreaterThan(loads));
  });

  it("reloads the signed-in user after an import, which may have changed their own row (regression: the area switcher kept the old roles)", async () => {
    const refresh = vi.fn(() => Promise.resolve());
    renderUsers(users, { "POST /admin/import/users": { created: 0, updated: 1, errors: [] } }, refresh);
    await screen.findByText(other.email);

    await userEvent.upload(fileInput(), csv);

    expect(await screen.findByText(/Imported: 0 created, 1 updated\./)).toBeInTheDocument();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("shows why an import was refused", async () => {
    renderUsers(users, { "POST /admin/import/users": reply(422, { detail: "The CSV has no email column" }) });
    await screen.findByText(other.email);
    await userEvent.upload(fileInput(), csv);
    expect(await findToast("The CSV has no email column")).toBeInTheDocument();
    expect(screen.queryByText(/Imported:/)).not.toBeInTheDocument();
  });
});

describe("Admin Users: profile pictures", () => {
  /** The users page as an admin who sees `other`'s picture; `refresh` reloads the signed-in user. */
  function renderWithPicture(extra: Record<string, unknown> = {}, refresh = vi.fn(() => Promise.resolve())) {
    const api = mockApi({
      "GET /admin/users": users,
      "GET /admin/workspaces": workspaces,
      "GET /admin/organization": org,
      "DELETE /admin/users/:id/picture": { ok: true },
      ...extra,
    });
    renderPage(<UsersPage />, { me: { ...me, pictures: { [other.id]: "a1b2c3" } }, path: "/users", refresh });
    return { api, refresh };
  }

  it("shows a person's picture in the list", async () => {
    renderWithPicture();
    const row = (await screen.findByText(other.email)).closest("tr")!;
    expect(within(row).getByRole("img", { name: other.display_name })).toHaveAttribute(
      "src",
      `/v1/users/${other.id}/picture?v=a1b2c3`,
    );
  });

  it("removes a picture at once from the dialog, apart from Save, and reloads the signed-in user", async () => {
    const { api, refresh } = renderWithPicture();
    await edit(other.email);

    await userEvent.click(within(dialog()).getByRole("button", { name: "Remove picture" }));

    expect(await findToast("Picture removed")).toBeInTheDocument();
    expect(api.called(`DELETE /admin/users/${other.id}/picture`)).toHaveLength(1);
    expect(api.called(`PATCH /admin/users/${other.id}`)).toHaveLength(0);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says why a removal failed", async () => {
    renderWithPicture({ "DELETE /admin/users/:id/picture": reply(404, { detail: "The user was not found" }) });
    await edit(other.email);

    await userEvent.click(within(dialog()).getByRole("button", { name: "Remove picture" }));

    expect(await findToast("The user was not found")).toBeInTheDocument();
  });

  it("offers no removal for someone without a picture", async () => {
    renderWithPicture();
    await edit(taken.email);
    expect(within(dialog()).queryByRole("button", { name: "Remove picture" })).not.toBeInTheDocument();
  });
});
