import { afterEach, describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { FakeEventSource } from "../test/setup";
import { mockApi, renderPage } from "../test/render";
import { AdminApp } from "./AdminApp";
import organization from "../test/fixtures/api/admin-organization.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";

const me = meAdmin as unknown as Me;

function renderAdmin(url = "/") {
  mockApi({ "GET /admin/organization": organization });
  renderPage(<AdminApp />, { me, path: "/*", url });
}

const nav = () => screen.getByRole("navigation", { name: "Main" });

afterEach(() => {
  FakeEventSource.instances.length = 0;
});

describe("Admin area: navigation", () => {
  it("lists the pages in order, with the organization's word for its teams and no counts", () => {
    renderAdmin();

    expect(
      within(nav())
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual([
      "Organization",
      "Pipeline",
      "Users",
      me.org.labels.workspaces,
      "Integrations",
      "Action catalog",
      "Observable types",
      "ATT&CK",
      "Audit",
      "Agent log",
      "Export",
    ]);
  });

  it("sends an unknown path to Organization", async () => {
    renderAdmin("/nowhere");

    await waitFor(() =>
      expect(within(nav()).getByRole("link", { name: "Organization" })).toHaveAttribute("aria-current", "page"),
    );
  });

  it("subscribes to no live topic, so the live indicator shows connected", () => {
    renderAdmin();

    expect(FakeEventSource.instances).toEqual([]);
    expect(screen.getByTitle("Live updates connected")).toBeInTheDocument();
  });
});
