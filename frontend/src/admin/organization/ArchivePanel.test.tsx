import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../../test/render";
import orgFixture from "../../test/fixtures/api/admin-organization.json";
import type { AdminOrg } from "../data";
import { control, findToast, me } from "../adminTestKit";
import { ArchivePanel } from "./ArchivePanel";

const live = orgFixture as unknown as AdminOrg;
const archived: AdminOrg = { ...live, archived_at: "2026-10-24T09:30:00Z", archived_by_name: "Ada Admin" };
const ARCHIVED = { archived_at: archived.archived_at, archived_by_name: archived.archived_by_name };
const LIVE = { archived_at: null, archived_by_name: null };

function renderPanel(org: AdminOrg, refresh = vi.fn(() => Promise.resolve())) {
  renderPage(<ArchivePanel org={org} />, { me, refresh });
  return refresh;
}

const archiveButton = () => screen.getByRole("button", { name: "Archive incident" });

describe("Archive the incident panel", () => {
  it("keeps Archive incident off until the organization's name is typed exactly", async () => {
    renderPanel(live);

    expect(archiveButton()).toBeDisabled();
    await userEvent.type(control("Type the organization's name to confirm"), live.name.slice(0, -1));
    expect(archiveButton()).toBeDisabled();
    await userEvent.type(control("Type the organization's name to confirm"), live.name.slice(-1));
    expect(archiveButton()).toBeEnabled();
  });

  it("takes the name with spaces typed around it", async () => {
    renderPanel(live);

    await userEvent.type(control("Type the organization's name to confirm"), `  ${live.name} `);

    expect(archiveButton()).toBeEnabled();
  });

  it("archives the incident, then reloads the settings and the signed-in person so every screen follows", async () => {
    const api = mockApi({ "POST /admin/organization/archive": ARCHIVED });
    const refresh = renderPanel(live);
    await userEvent.type(control("Type the organization's name to confirm"), live.name);

    await userEvent.click(archiveButton());

    expect(await findToast("The incident is archived and read-only")).toBeInTheDocument();
    expect(api.called("POST /admin/organization/archive")).toHaveLength(1);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the panel and says why when archiving is refused", async () => {
    mockApi({
      "POST /admin/organization/archive": reply(409, { detail: "The incident is archived, so it is read-only" }),
    });
    const refresh = renderPanel(live);
    await userEvent.type(control("Type the organization's name to confirm"), live.name);

    await userEvent.click(archiveButton());

    expect(await screen.findByText("The incident is archived, so it is read-only")).toBeInTheDocument();
    expect(archiveButton()).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says since when and by whom an archived incident was archived, and unarchives it", async () => {
    const api = mockApi({ "POST /admin/organization/unarchive": LIVE });
    const refresh = renderPanel(archived);

    expect(
      screen.getByText(/^Archived .+ by Ada Admin: the incident's data can't change until it is unarchived/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Unarchive" }));

    expect(await findToast("The incident is live again")).toBeInTheDocument();
    expect(api.called("POST /admin/organization/unarchive")).toHaveLength(1);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("names the command line when the incident was archived from it", () => {
    renderPanel({ ...archived, archived_by_name: null });

    expect(screen.getByText(/^Archived .+ by the command line:/)).toBeInTheDocument();
  });
});
