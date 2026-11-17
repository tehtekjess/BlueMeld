import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { mockApi, nth, reply } from "../../../test/render";
import { EvidenceTab } from "./EvidenceTab";
import { closedPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import type { Evidence } from "@shared/types";

const evidence = cards
  .filter((c) => c.evidence)
  .map((c) => ({ ...(c.evidence as unknown as Evidence), referenced_by: [] }));

describe("Evidence tab", () => {
  it("offers the evidence type while the board is open", async () => {
    mockApi({ "GET /investigations/:id/evidence": evidence });
    renderInBoard(<EvidenceTab onUpload={vi.fn()} onFindings={vi.fn()} />);
    expect(await screen.findAllByRole("combobox", { name: "Evidence type" })).toHaveLength(evidence.length);
  });

  it("is read-only on a closed board: no evidence type or caption to change (defect 65)", async () => {
    mockApi({ "GET /investigations/:id/evidence": evidence });
    renderInBoard(<EvidenceTab onUpload={vi.fn()} onFindings={vi.fn()} />, { perms: closedPerms() });
    await screen.findAllByRole("button", { name: "Download" });
    expect(screen.queryByRole("combobox", { name: "Evidence type" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Caption" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload" })).not.toBeInTheDocument();
    // a lead can still tombstone (a legal matter, not board content)
    expect(screen.getAllByRole("button", { name: "Tombstone" }).length).toBe(evidence.length);
  });

  it("keeps a refused tombstone in its dialog with the reason (Confirm contract)", async () => {
    mockApi({
      "GET /investigations/:id/evidence": evidence,
      "POST /evidence/:id/tombstone": reply(409, { detail: "Legal hold is in effect; evidence cannot be tombstoned" }),
    });
    renderInBoard(<EvidenceTab onUpload={vi.fn()} onFindings={vi.fn()} />);
    fireEvent.click(nth(await screen.findAllByRole("button", { name: "Tombstone" }), 0));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "wrong file" } });
    fireEvent.click(within(dialog).getByText("Tombstone", { selector: "button" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Legal hold is in effect");
    await waitFor(() =>
      expect(screen.queryAllByText("Legal hold is in effect; evidence cannot be tombstoned")).toHaveLength(1),
    ); // not toasted as well
  });

  it("shows a load error instead of 'No evidence yet' (defect 53)", async () => {
    mockApi({ "GET /investigations/:id/evidence": reply(500, { detail: "Database is down" }) });
    renderInBoard(<EvidenceTab onUpload={vi.fn()} onFindings={vi.fn()} />);
    expect(await screen.findByText("Could not load the evidence")).toBeInTheDocument();
    expect(recordedBoard.permissions.can_post).toBe(true);
  });
});
