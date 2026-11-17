import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, renderPage, reply } from "../../test/render";
import { ClientModal } from "./ClientModal";
import { ClientsPanel } from "./ClientsPanel";
import org from "../../test/fixtures/api/admin-organization.json";
import workspaces from "../../test/fixtures/api/admin-workspaces.json";
import type { ApiClientRow } from "../data";
import { bodyOf, control, dialog, findToast, me, withLabels } from "../adminTestKit";
import type { Me } from "@shared/types";

const ws = nth(workspaces, 0);
const client: ApiClientRow = {
  id: "cli_scoring",
  name: "Scoring app",
  scopes: ["reports:read", "reports:review"],
  workspace_ids: [],
  active: true,
  created_at: "2026-09-01T00:00:00Z",
};
const intake: ApiClientRow = {
  ...client,
  id: "cli_intake",
  name: "SIEM intake",
  scopes: [],
  workspace_ids: [ws.id],
  active: false,
};
const credentials = { client_id: "cli_new", client_secret: "s3cr3t-shown-once" };

/** The API clients panel over `clients`, accepting creates, edits and rotations. */
function renderClients(clients: ApiClientRow[] = [client], extra: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({
    "GET /admin/api-clients": clients,
    "GET /admin/workspaces": workspaces,
    "GET /admin/organization": org,
    "POST /admin/api-clients": credentials,
    "PATCH /admin/api-clients/:id": {},
    "POST /admin/api-clients/:id/rotate": { client_id: client.id, client_secret: "r0tated-secret" },
    ...extra,
  });
  renderPage(<ClientsPanel />, { me: who, path: "/integrations" });
  return api;
}

/** Open the New client dialog and type a name. */
async function startNew(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: "New client" }));
  if (name) await userEvent.type(control("Name", dialog()), name, { delay: null });
}

/** The table row of a client. */
async function row(name: string) {
  return (await screen.findByText(name)).closest("tr")!;
}

describe("Admin API clients list", () => {
  it("says there are no service accounts yet, and how they get tokens", async () => {
    renderClients([]);
    expect(await screen.findByText("No service accounts")).toBeInTheDocument();
    expect(screen.getByText(/Tokens come from POST \/v1\/oauth\/token/)).toBeInTheDocument();
  });

  it("shows a spinner while the clients load", async () => {
    renderClients();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText(client.name)).toBeInTheDocument();
  });

  it("loads the clients again from the load error's Try again", async () => {
    let calls = 0;
    renderClients([], {
      "GET /admin/api-clients": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : [client]),
    });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the API clients");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(client.name)).toBeInTheDocument();
  });

  it("shows each client's scopes, workspaces and status", async () => {
    renderClients([client, intake]);
    const scoring = await row(client.name);
    expect(within(scoring).getByText("reports:review")).toBeInTheDocument();
    expect(within(scoring).getByText("All")).toBeInTheDocument();
    expect(within(scoring).getByText("Active")).toBeInTheDocument();
    const siem = await row(intake.name);
    expect(within(siem).getByText("none")).toBeInTheDocument();
    expect(within(siem).getByText(ws.name)).toBeInTheDocument();
    expect(within(siem).getByText("Inactive")).toBeInTheDocument();
  });

  it("shows the id of a workspace it does not know", async () => {
    renderClients([{ ...intake, workspace_ids: ["ws_gone"] }]);
    expect(within(await row(intake.name)).getByText("ws_gone")).toBeInTheDocument();
  });

  it("copies a client's id", async () => {
    const user = userEvent.setup({ delay: null });
    renderClients();
    await user.click(within(await row(client.name)).getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toBe(client.id);
  });

  it("says when the browser refuses to copy", async () => {
    const user = userEvent.setup({ delay: null });
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Write permission denied"));
    renderClients();
    await user.click(within(await row(client.name)).getByRole("button", { name: "Copy" }));
    expect(await findToast("Copy failed; select the text and copy it by hand")).toBeInTheDocument();
  });

  it.each([
    { c: client, button: "Deactivate", active: false, message: "Client deactivated; its tokens stop working" },
    { c: intake, button: "Activate", active: true, message: "Client activated" },
  ])("$button sends active: $active and says so", async ({ c, button, active, message }) => {
    const api = renderClients([c]);
    await userEvent.click(within(await row(c.name)).getByRole("button", { name: button }));
    expect(await findToast(message)).toBeInTheDocument();
    expect(bodyOf(api.called(`PATCH /admin/api-clients/${c.id}`)[0])).toEqual({ active });
  });

  it("sends one request when Deactivate is clicked twice (regression: no busy guard)", async () => {
    const api = renderClients([client], { "PATCH /admin/api-clients/:id": () => new Promise(() => undefined) });
    const deactivate = within(await row(client.name)).getByRole("button", { name: "Deactivate" });

    fireEvent.click(deactivate);
    fireEvent.click(deactivate);

    expect(api.called(`PATCH /admin/api-clients/${client.id}`)).toHaveLength(1);
  });

  it("stays busy until the list shows the change, so a second click cannot switch it again (regression)", async () => {
    let listed = 0;
    const api = renderClients([client], {
      "GET /admin/api-clients": () => (++listed === 1 ? [client] : new Promise(() => undefined)),
    });
    const deactivate = within(await row(client.name)).getByRole("button", { name: "Deactivate" });
    fireEvent.click(deactivate);
    await findToast("Client deactivated; its tokens stop working");

    fireEvent.click(deactivate);

    expect(api.called(`PATCH /admin/api-clients/${client.id}`)).toHaveLength(1);
    expect(deactivate).toBeDisabled();
  });

  it("says why a client could not be switched off", async () => {
    renderClients([client], { "PATCH /admin/api-clients/:id": reply(403, { detail: "Admins only" }) });
    await userEvent.click(within(await row(client.name)).getByRole("button", { name: "Deactivate" }));
    expect(await findToast("Admins only")).toBeInTheDocument();
  });
});

describe("Admin API client credentials", () => {
  it("creates a client and shows its secret once", async () => {
    const api = renderClients();
    await startNew("  Fusion app ");
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /reports:read/ }));
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /links:write/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    await waitFor(() => expect(api.called("POST /admin/api-clients")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/api-clients")[0])).toEqual({
      name: "Fusion app",
      scopes: ["reports:read", "links:write"],
      workspace_ids: [],
    });
    expect(await screen.findByRole("heading", { name: "Credentials for Fusion app" })).toBeInTheDocument();
    expect(within(dialog()).getByText(credentials.client_secret)).toBeInTheDocument();
    expect(within(dialog()).getByText(/This is the only time the secret is shown/)).toBeInTheDocument();
    expect(within(dialog()).getByText(new RegExp(`-d client_id=${credentials.client_id}`))).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "I have stored it" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(credentials.client_secret)).not.toBeInTheDocument();
  });

  it("limits a new client to the workspaces picked", async () => {
    const api = renderClients();
    await startNew("Blue intake");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: ws.name }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    await waitFor(() => expect(api.called("POST /admin/api-clients")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/api-clients")[0]).workspace_ids).toEqual([ws.id]);
  });

  it("refuses a limit to no workspaces", async () => {
    const api = renderClients();
    await startNew("Blue intake");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    expect(await findToast("Pick at least one workspace, or allow all")).toBeInTheDocument();
    expect(api.called("POST /admin/api-clients")).toHaveLength(0);
  });

  it("requires a name", async () => {
    const api = renderClients();
    await startNew("");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    expect(await findToast("A name is required")).toBeInTheDocument();
    expect(api.called("POST /admin/api-clients")).toHaveLength(0);
  });

  it("keeps the dialog open with the server's reason when creating fails", async () => {
    renderClients([client], { "POST /admin/api-clients": reply(422, { detail: "Unknown scope feed:write" }) });
    await startNew("Feed reader");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    expect(await findToast("Unknown scope feed:write")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New API client" })).toBeInTheDocument();
    expect(screen.queryByText(/Credentials for/)).not.toBeInTheDocument();
  });

  it("edits a client's scopes and opens it to all workspaces", async () => {
    const api = renderClients([intake]);
    await userEvent.click(within(await row(intake.name)).getByRole("button", { name: "Edit" }));
    expect(within(dialog()).getByRole("radio", { name: /Only these/ })).toBeChecked();
    expect(within(dialog()).getByRole("checkbox", { name: ws.name })).toBeChecked();
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /investigations:create/ }));
    await userEvent.click(within(dialog()).getByRole("radio", { name: /All workspaces/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/api-clients/${intake.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/api-clients/${intake.id}`)[0])).toEqual({
      name: intake.name,
      scopes: ["investigations:create"],
      workspace_ids: [],
    });
    expect(await findToast("Client updated")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("drops a scope that is unticked", async () => {
    const api = renderClients();
    await userEvent.click(within(await row(client.name)).getByRole("button", { name: "Edit" }));
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /reports:review/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/api-clients/${client.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/api-clients/${client.id}`)[0]).scopes).toEqual(["reports:read"]);
  });

  it("rotates a client's secret and shows the new one once", async () => {
    const api = renderClients();
    await userEvent.click(within(await row(client.name)).getByRole("button", { name: "Rotate secret" }));
    expect(within(dialog()).getByText(`Rotate the secret for ${client.name}?`)).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rotate" }));
    expect(await screen.findByRole("heading", { name: `Credentials for ${client.name}` })).toBeInTheDocument();
    expect(screen.getByText("r0tated-secret")).toBeInTheDocument();
    expect(api.called(`POST /admin/api-clients/${client.id}/rotate`)).toHaveLength(1);
  });

  it("lists every scope the server offers, even when the organization fails to load", async () => {
    renderClients([client], { "GET /admin/organization": reply(500, { detail: "Database unavailable" }) });
    await startNew("");
    expect(within(dialog()).getAllByRole("checkbox")).toHaveLength(org.options.scopes.length);
  });

  it("offers actions:execute, for a service account that records the outcome of approved requests", async () => {
    renderClients([client], { "GET /admin/organization": reply(500, { detail: "Database unavailable" }) });
    await startNew("");
    const box = within(dialog()).getByRole("checkbox", { name: /actions:execute/ });
    expect(box.closest("label")).toHaveTextContent("Record approved action requests as executed or failed");
  });

  it("describes the bulletins:draft scope with the default names when the organization has none", async () => {
    renderClients([client], {}, withLabels({ bulletins: "", intel_cell: "" }));
    await startNew("");
    expect(within(dialog()).getByText("Draft bulletins for the Intel cell")).toBeInTheDocument();
  });
});

describe("Admin API client workspaces to pick from", () => {
  /** The dialog editing `c` on its own, with the workspaces answered by `answer`. */
  function renderClientModal(c: ApiClientRow, answer: unknown) {
    const api = mockApi({ "GET /admin/workspaces": answer, "GET /admin/organization": org });
    renderPage(<ClientModal client={c} onClose={vi.fn()} onCreated={vi.fn()} />, { me, path: "/integrations" });
    return api;
  }

  it("shows the workspaces' load error instead of an empty list to pick from", async () => {
    renderClientModal(intake, reply(500, { detail: "Database unavailable" }));

    const error = await within(dialog()).findByTestId("load-error");

    expect(error).toHaveTextContent(`Could not load the ${me.org.labels.workspaces.toLowerCase()}`);
    expect(error).toHaveTextContent("Database unavailable");
    expect(within(dialog()).getByRole("radio", { name: /Only these/ })).toBeChecked();
  });

  it("loads the workspaces again from the load error's Try again, the client's own ticked", async () => {
    const api = renderClientModal(intake, failOnce(workspaces));
    const error = await within(dialog()).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog()).findByRole("checkbox", { name: ws.name })).toBeChecked();
    expect(api.called("GET /admin/workspaces")).toHaveLength(2);
  });
});
