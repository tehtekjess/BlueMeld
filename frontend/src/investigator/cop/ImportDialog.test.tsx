import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { mockApi, nth, renderPage } from "../../test/render";
import recorded from "../../test/fixtures/api/workspace-cop-diff.json";
import type { CopDiff } from "../data";
import { ImportDialog } from "./ImportDialog";

/** What the dialog posts to …/import. */
interface ImportBody {
  cop_system_ids?: string[];
  all?: unknown;
  mark_only?: boolean;
}

/** The recorded diff (every system already imported), with two rows turned into new machines in
 * different subnets and one into a changed row. */
function diff() {
  const d = structuredClone(recorded) as CopDiff;
  const subnets = [...new Set(d.systems.map((s) => s.subnet))];
  const a = d.systems.find((s) => s.subnet === subnets[0])!;
  const b = d.systems.find((s) => s.subnet === subnets[1])!;
  const c = d.systems.find((s) => s !== a && s !== b)!;
  for (const r of [a, b]) Object.assign(r, { status: "new", changes: [], system_id: undefined, matches_system: null });
  Object.assign(c, {
    status: "changed",
    changes: [
      { field: "role", release: "New role", last_import: "Old role", local: "Old role", locally_edited: false },
    ],
  });
  d.counts = { new: 2, changed: 1, same: d.systems.length - 3 };
  return { d, a, b, c, subnets };
}

function setup(d: CopDiff) {
  const imported = vi.fn(() => ({ created: 0, linked: 0, updated: 0, kept_local: 0 }));
  const api = mockApi({
    "GET /workspaces/:ws/cop/releases/:rid/diff": d,
    "POST /workspaces/:ws/cop/releases/:rid/import": imported,
  });
  const onClose = vi.fn();
  renderPage(<ImportDialog wsId="ws_1" releaseId={d.release.id} onClose={onClose} />);
  return { api, onClose };
}

describe("COP import dialog", () => {
  it("imports only the ticked rows the filters show", async () => {
    const { d, a, b, c } = diff();
    const { api } = setup(d);
    await screen.findByText(a.label);
    fireEvent.change(screen.getByRole("combobox", { name: "Subnet" }), { target: { value: a.subnet } });
    expect(screen.queryByText(b.label)).not.toBeInTheDocument();
    const picked = [a, c].filter((r) => r.subnet === a.subnet).map((r) => r.cop_system_id);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Import ${picked.length} system`) }));
    await waitFor(() =>
      expect(api.called("POST /workspaces/ws_1/cop/releases/" + d.release.id + "/import")).toHaveLength(1),
    );
    const body = nth(api.called("POST /workspaces/ws_1/cop/releases/" + d.release.id + "/import"), 0)
      .body as ImportBody;
    expect(body.all).toBeUndefined();
    expect([...body.cop_system_ids!].sort()).toEqual(picked.sort());
    expect(body.cop_system_ids).not.toContain(b.cop_system_id);
  });

  it("Mark as imported records the release and imports nothing (regression: it imported everything)", async () => {
    const { d } = diff();
    const { api, onClose } = setup(d);
    await screen.findByText("New to your map");
    for (const box of screen.getAllByRole("checkbox")) if ((box as HTMLInputElement).checked) fireEvent.click(box);
    const mark = screen.getByRole("button", { name: "Mark as imported" });
    expect(mark).toHaveAttribute("title", "Record the release as imported without importing any system");
    fireEvent.click(mark);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = nth(api.called("POST /workspaces/ws_1/cop/releases/" + d.release.id + "/import"), 0)
      .body as ImportBody;
    expect(body).toEqual({ mark_only: true });
  });

  it("offers Mark as imported when nothing is new", async () => {
    const { api } = setup(structuredClone(recorded) as CopDiff);
    expect(await screen.findByRole("button", { name: "Mark as imported" })).toHaveAttribute(
      "title",
      "Nothing is new or changed: record the release as imported",
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark as imported" }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(1));
    expect(api.calls.find((c) => c.method === "POST")!.body).toEqual({ mark_only: true });
  });
});
