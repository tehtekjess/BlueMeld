import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../../test/render";
import { dialog, fileInput, findToast, me, org } from "../adminTestKit";
import { OrganizationPage } from "../OrganizationPage";
import type { KitImportResult } from "./KitPanel";

const KIT = new File(['{"kit_version": 1}'], "kit.json", { type: "application/json" });

const RESULT: KitImportResult = {
  settings: ["coach_mode", "labels"],
  saved: { pipeline: 2, ttp_templates: 40, threat_actors: 3 },
  skipped: [],
  notes: [],
};

/** The organization page, with the kit routes answering `routes`; the browser's download is faked. */
function renderKit(routes: Record<string, unknown> = {}) {
  const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const refresh = vi.fn(() => Promise.resolve());
  const api = mockApi({ "GET /admin/organization": org, ...routes });
  renderPage(<OrganizationPage />, { me, refresh });
  return { api, saved, refresh };
}

/** Choose the kit file, and confirm the import in the dialog that asks. */
async function importKit() {
  await screen.findByRole("button", { name: "Import kit" });
  await userEvent.upload(fileInput(), KIT);
  await userEvent.click(within(dialog()).getByRole("button", { name: "Import kit" }));
}

describe("Admin Organization page: Firm kit", () => {
  it("downloads the kit and says the export is audited", async () => {
    const { api, saved } = renderKit({ "GET /admin/kit": { kit_version: 1 } });
    await userEvent.click(await screen.findByRole("button", { name: "Export kit" }));
    expect(await findToast("Kit downloaded; the export is recorded in the audit log")).toBeInTheDocument();
    expect(api.called("GET /admin/kit")).toHaveLength(1);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("asks before importing, says what the kit replaces, and imports nothing on Cancel", async () => {
    const { api } = renderKit({ "POST /admin/kit": RESULT });
    await screen.findByRole("button", { name: "Import kit" });
    await userEvent.upload(fileInput(), KIT);
    expect(within(dialog()).getByText(/kit\.json replaces this organization's settings, pipeline/)).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called("POST /admin/kit")).toHaveLength(0);
  });

  it("imports a kit, says what it saved, and reloads the settings and the signed-in user", async () => {
    const { api, refresh } = renderKit({ "POST /admin/kit": RESULT });
    await importKit();
    expect(
      await screen.findByText("Imported the kit: 2 settings, 2 pipeline stages, 40 TTP templates, 3 threat actors."),
    ).toBeInTheDocument();
    expect(api.called("POST /admin/kit")).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /admin/organization").length).toBeGreaterThan(1));
    expect(refresh).toHaveBeenCalled();
  });

  it("lists what the kit left out, with the reasons and notes, until dismissed", async () => {
    const result: KitImportResult = {
      ...RESULT,
      skipped: [
        { part: "pipeline", item: "legal", reason: "An external stage needs a service account" },
        { part: "requirements", item: "Is data leaving?", reason: "The list already asks this" },
        { part: "requirements", item: "Is data leaving?", reason: "The list already asks this" },
      ],
      notes: ["The kit was made with ATT&CK 16.0; this organization has ATT&CK bundled"],
    };
    renderKit({ "POST /admin/kit": result });
    await importKit();
    expect(
      await screen.findByText("pipeline stages, legal: An external stage needs a service account"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("requirements, Is data leaving?: The list already asks this")).toHaveLength(2);
    expect(screen.getByText(/this organization has ATT&CK bundled/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Imported the kit/)).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the server's reason when the import is refused", async () => {
    renderKit({
      "POST /admin/kit": reply(409, { detail: "A kit sets up a new incident; this one already has boards" }),
    });
    await importKit();
    expect(
      await within(dialog()).findByText("A kit sets up a new incident; this one already has boards"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Imported the kit/)).not.toBeInTheDocument();
  });
});
