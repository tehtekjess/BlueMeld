import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { IntegrationsPage } from "./IntegrationsPage";
import org from "../test/fixtures/api/admin-organization.json";
import workspaces from "../test/fixtures/api/admin-workspaces.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { ApiClientRow, WebhookRow } from "./data";

const me = meAdmin as unknown as Me;
const client: ApiClientRow = {
  id: "cli_scoring",
  name: "Scoring app",
  scopes: ["reports:read"],
  workspace_ids: [],
  active: true,
  created_at: "2026-09-01T00:00:00Z",
};
const hook: WebhookRow = {
  id: "whk_chat",
  name: "Ops chat",
  url: "https://hooks.slack.example/T/B/X",
  kind: "slack",
  event_types: [],
  urgent_only: false,
  active: true,
  recent: [],
};

function routes(extra: Record<string, unknown> = {}) {
  return {
    "GET /admin/organization": org,
    "GET /admin/workspaces": workspaces,
    "GET /admin/api-clients": [client],
    "GET /admin/webhooks": [hook],
    ...extra,
  };
}

describe("Admin Integrations", () => {
  it("keeps the delete confirmation open and shows the error when the delete fails (defect 50)", async () => {
    mockApi(routes({ "DELETE /admin/webhooks/:id": reply(409, { detail: "The webhook is busy" }) }));
    renderPage(<IntegrationsPage />, { me, path: "/integrations" });
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(`Delete ${hook.name}?`)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The webhook is busy");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the rotate confirmation open and shows the error when rotating fails (defect 50)", async () => {
    mockApi(routes({ "POST /admin/api-clients/:id/rotate": reply(500, { detail: "Rotation failed" }) }));
    renderPage(<IntegrationsPage />, { me, path: "/integrations" });
    await userEvent.click(await screen.findByRole("button", { name: "Rotate secret" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rotate" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Rotation failed");
    expect(screen.queryByText(`Credentials for ${client.name}`)).not.toBeInTheDocument();
  });

  it("describes the bulletins:draft scope with the organization's labels (defect 60)", async () => {
    mockApi(routes());
    const labelled = {
      ...me,
      org: { ...me.org, labels: { ...me.org.labels, bulletins: "Notices", intel_cell: "CTIA cell" } },
    };
    renderPage(<IntegrationsPage />, { me: labelled, path: "/integrations" });
    await userEvent.click(await screen.findByRole("button", { name: "New client" }));
    expect(screen.getByText("Draft notices for the CTIA cell")).toBeInTheDocument();
    expect(screen.queryByText("Draft bulletins for the Intel cell")).not.toBeInTheDocument();
  });

  it("shows load errors instead of endless spinners", async () => {
    mockApi(
      routes({
        "GET /admin/api-clients": reply(500, { detail: "Database unavailable" }),
        "GET /admin/webhooks": reply(500, { detail: "Database unavailable" }),
      }),
    );
    renderPage(<IntegrationsPage />, { me, path: "/integrations" });
    expect(await screen.findByText("Could not load the API clients")).toBeInTheDocument();
    expect(await screen.findByText("Could not load the webhooks")).toBeInTheDocument();
  });
});
