import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { ExportPage } from "./ExportPage";
import { findToast, me, org } from "./adminTestKit";
import type { AdminOrg } from "./data";

const exportPath = `/organizations/${me.org.id}/export`;
const closeoutPath = `/organizations/${me.org.id}/close-out`;

/** The export page; the browser's download (clicking the file link) is faked. */
function renderExport(answer: unknown = {}, closeout: unknown = {}, settings: AdminOrg = org) {
  const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const api = mockApi({
    [`GET ${exportPath}`]: answer,
    [`GET ${closeoutPath}`]: closeout,
    "GET /admin/organization": settings,
  });
  renderPage(<ExportPage />, { me, path: "/export" });
  return { api, saved };
}

describe("Admin organization export", () => {
  it("downloads the export with its evidence by default, and says it is audited", async () => {
    const { api, saved } = renderExport();
    expect(screen.getByRole("checkbox", { name: /Include files/ })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Download export" }));
    expect(await findToast("Export downloaded; the export is recorded in the audit log")).toBeInTheDocument();
    expect(api.called(`GET ${exportPath}`)[0]?.query.get("include_evidence")).toBe("true");
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("leaves the evidence out when the switch is off", async () => {
    const { api } = renderExport();
    await userEvent.click(screen.getByRole("checkbox", { name: /Include files/ }));
    await userEvent.click(screen.getByRole("button", { name: "Download export" }));
    await waitFor(() => expect(api.called(`GET ${exportPath}`)).toHaveLength(1));
    expect(api.called(`GET ${exportPath}`)[0]?.query.get("include_evidence")).toBe("false");
  });

  it("warns that the export holds TLP:RED material", () => {
    renderExport();
    expect(screen.getByText(/The export contains everything, including TLP:RED material/)).toBeInTheDocument();
  });

  it("says why the export failed, and saves nothing", async () => {
    const { saved } = renderExport(reply(403, { detail: "Only an admin can export the organization" }));
    await userEvent.click(screen.getByRole("button", { name: "Download export" }));
    expect(await findToast("Only an admin can export the organization")).toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Download export" })).toBeEnabled();
  });
});

describe("Admin close-out package", () => {
  it("downloads the package with every marking by default, and says it is audited", async () => {
    const { api, saved } = renderExport();
    expect(screen.getByRole("combobox", { name: "Reports up to" })).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Download close-out package" }));
    expect(await findToast("Close-out package downloaded; it is recorded in the audit log")).toBeInTheDocument();
    expect(api.called(`GET ${closeoutPath}`)[0]?.query.has("max_tlp")).toBe(false);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("leaves out the reports marked above the chosen marking", async () => {
    const { api } = renderExport();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Reports up to" }), "AMBER+STRICT");
    await userEvent.click(screen.getByRole("button", { name: "Download close-out package" }));
    await waitFor(() => expect(api.called(`GET ${closeoutPath}`)).toHaveLength(1));
    expect(api.called(`GET ${closeoutPath}`)[0]?.query.get("max_tlp")).toBe("AMBER+STRICT");
  });

  it("says to handle the whole package at the most restricted marking of any version", async () => {
    renderExport();
    expect(
      await screen.findByText(/Handle the whole package as TLP:RED, the most restricted marking of any version/),
    ).toBeInTheDocument();
  });

  it("says when no version carries a marking yet", async () => {
    renderExport({}, {}, { ...org, close_out_marking: null });
    expect(await screen.findByText(/No version carries a TLP marking yet/)).toBeInTheDocument();
  });

  it("offers the markings the organization knows", async () => {
    renderExport({}, {}, { ...org, options: { ...org.options, tlp: ["CLEAR", "RED"] } });
    const select = screen.getByRole("combobox", { name: "Reports up to" });
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(3));
    expect(within(select).getByRole("option", { name: "TLP:RED" })).toBeInTheDocument();
  });

  it("says to archive the incident first while it is live", async () => {
    renderExport();
    expect(await screen.findByText(/The incident is still live.*archive it first/)).toBeInTheDocument();
  });

  it("says when and by whom the incident was archived, so the package will be final", async () => {
    renderExport({}, {}, { ...org, archived_at: "2026-10-24T18:00:00Z", archived_by_name: "Admin" });
    expect(await screen.findByText(/^Archived .* by Admin: the package will be final\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/archive it first/)).not.toBeInTheDocument();
  });

  it("says why the package failed, and saves nothing", async () => {
    const detail = "The standalone replay player is not built; run the frontend build";
    const { saved } = renderExport({}, reply(503, { detail }));
    await userEvent.click(screen.getByRole("button", { name: "Download close-out package" }));
    expect(await findToast(detail)).toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Download close-out package" })).toBeEnabled();
  });
});
