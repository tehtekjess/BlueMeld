import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { mockApi, renderPage } from "../test/render";
import { VersionEditor } from "./VersionEditor";
import report from "../test/fixtures/api/intel-ttp-report-review.json";
import draft from "../test/fixtures/api/intel-version-draft.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { Me } from "@shared/types";

const lead = meIntelLead as unknown as Me;
const analyst = { ...lead, org_roles: ["intel"] };
// A waivable item the check found but nobody has stored yet (reading the draft stores nothing).
const systemsGap = {
  ...draft.check[0],
  code: "v_systems",
  text: "The report names no system; its replay will be a card without movement.",
  waivable: true,
  id: null,
};

function open(me: Me, d: unknown = draft, routes: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /ttp-reports/:id": report, "GET /intel/ttp-reports/:id/version-draft": d, ...routes });
  renderPage(<VersionEditor />, { me, path: "/t/:id/version", url: `/t/${report.id}/version` });
  return api;
}

describe("Version check", () => {
  it("is read-only for an analyst, with a clear message, and only reads the draft (defect 70)", async () => {
    const api = open(analyst, { ...draft, check: [...draft.check, systemsGap] });
    expect(await screen.findByText(/Read-only: only the .* lead prepares versions/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save|Saved/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Forward/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Waive" })).not.toBeInTheDocument();
    for (const box of screen.getAllByRole("textbox")) expect(box).toBeDisabled();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("says Forward as vN when the next stage is Management", async () => {
    open(lead);
    expect(await screen.findByRole("button", { name: `Forward as v${draft.next_number}` })).toBeInTheDocument();
  });

  it("does not promise a version when the next stage is external (defect 34)", async () => {
    open(lead, {
      ...draft,
      next_stage: { key: "judging", label: "Judging", kind: "external", owner_role: null },
      creates_version: false,
    });
    expect(await screen.findByRole("button", { name: "Forward to Judging" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Forward as v/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/The next stage is Judging\. Forwarding sends the report there and creates no version/),
    ).toBeInTheDocument();
  });

  it("after Save lists only the open items, once each, matching the badge (new C)", async () => {
    // reading the draft stores nothing, so every item arrives without an id
    const mgmtGap = { ...draft.check[0], code: "v_management_text", text: "The management text is empty." };
    const before = { ...draft, management_text: "", check: [mgmtGap, ...draft.check], blocking: 3 };
    const tlpGap = draft.check.find((g) => g.code === "v_tlp")!;
    const after = {
      ...draft,
      management_text: "A workstation talked to an outside server.",
      change_note: "Initial report.",
      check: [{ ...tlpGap, id: "gap_tlp" }],
      blocking: 1,
    };
    open(lead, before, { "PUT /intel/ttp-reports/:id/version-draft": after });
    expect(await screen.findByText("3 open")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("What this version adds or corrects"), {
      target: { value: "Initial report." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("1 open")).toBeInTheDocument();
    const panel = screen.getByRole("heading", { name: "Version check" }).closest<HTMLElement>(".panel")!;
    expect(within(panel).getAllByText("Set the TLP marking.")).toHaveLength(1);
    expect(within(panel).queryByText("The management text is empty.")).not.toBeInTheDocument();
    expect(within(panel).queryByText("Write the change note.")).not.toBeInTheDocument();
  });

  it("stores an item seen for the first time before waiving it (defect 70: a read no longer stores the check)", async () => {
    const stored = { ...systemsGap, id: "gap_stored" };
    const api = open(
      lead,
      { ...draft, check: [...draft.check, systemsGap] },
      {
        "PUT /intel/ttp-reports/:id/version-draft": { ...draft, check: [...draft.check, stored] },
        "POST /ttp-reports/:id/gaps/:gap/waive": {},
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Waive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Reason"), { target: { value: "No system in the logs" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive" }));
    await expect.poll(() => api.called(`POST /ttp-reports/${report.id}/gaps/gap_stored/waive`)).toHaveLength(1);
    expect(api.called(`PUT /intel/ttp-reports/${report.id}/version-draft`)).toHaveLength(1);
    expect(api.calls.some((c) => c.path.includes("/gaps/null/"))).toBe(false);
  });
});
