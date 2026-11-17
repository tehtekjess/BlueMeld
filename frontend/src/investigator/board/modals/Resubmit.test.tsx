import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, latestToast, mockApi, nth, reply } from "../../../test/render";
import { Resubmit } from "./Resubmit";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import requests from "../../../test/fixtures/api/investigation-action-requests.json";
import recordedEvidence from "../../../test/fixtures/api/investigation-evidence.json";
import type { ActionRequest, Evidence } from "@shared/types";

const inv = recordedBoard.investigation;
const evidence = recordedEvidence as unknown as Evidence[];
const cited = evidence.find((e) => e.id === nth(nth(requests, 1).evidence_ids, 0))!;
const other = evidence.find((e) => e.id !== cited.id)!;
const gone = { ...nth(evidence, -1), tombstoned: true };
const returned = {
  ...nth(requests, 1),
  status: "returned",
  intel_note: "Add the firewall log that shows the beacon",
} as unknown as ActionRequest;

function renderResubmit(ar: ActionRequest = returned) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderInBoard(<Resubmit ar={ar} invId={inv.id} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

function resubmitted(api: ReturnType<typeof mockApi>) {
  return api.called(`PATCH /action-requests/${returned.id}`).map((c) => c.body);
}

describe("Resubmit an action request", () => {
  it("starts from the request: why it came back, its justification and its evidence", async () => {
    mockApi({ "GET /investigations/:id/evidence": evidence });
    renderResubmit();

    expect(screen.getByText(returned.intel_note ?? "")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue(returned.justification);
    expect(await screen.findByRole("checkbox", { name: cited.caption })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: other.caption })).not.toBeChecked();
  });

  it("says the evidence failed to load instead of offering none", async () => {
    mockApi({ "GET /investigations/:id/evidence": reply(500, { detail: "Database is down" }) });
    renderResubmit();

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the evidence");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("loads the evidence again on Try again, with the request's evidence ticked", async () => {
    const api = mockApi({ "GET /investigations/:id/evidence": failOnce(evidence) });
    renderResubmit();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("checkbox", { name: cited.caption })).toBeChecked();
    expect(api.called(`GET /investigations/${inv.id}/evidence`)).toHaveLength(2);
  });

  it("offers no tombstoned evidence", async () => {
    mockApi({ "GET /investigations/:id/evidence": [cited, gone] });
    renderResubmit();

    await screen.findByRole("checkbox", { name: cited.caption });

    expect(screen.queryByRole("checkbox", { name: gone.caption })).not.toBeInTheDocument();
  });

  it("resubmits with the new justification and evidence", async () => {
    const api = mockApi({ "GET /investigations/:id/evidence": evidence, "PATCH /action-requests/:id": {} });
    const { onClose, onSaved } = renderResubmit();
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.type(screen.getByRole("textbox"), "The firewall log shows the beacon every 60 s");
    await userEvent.click(await screen.findByRole("checkbox", { name: other.caption }));
    await userEvent.click(screen.getByRole("checkbox", { name: cited.caption }));

    await userEvent.click(screen.getByRole("button", { name: "Resubmit" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(resubmitted(api)).toEqual([
      { justification: "The firewall log shows the beacon every 60 s", evidence_ids: [other.id] },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open and toasts a refused resubmission", async () => {
    mockApi({
      "GET /investigations/:id/evidence": evidence,
      "PATCH /action-requests/:id": reply(409, { detail: "Only a returned request can be resubmitted" }),
    });
    const { onClose, onSaved } = renderResubmit();

    await userEvent.click(screen.getByRole("button", { name: "Resubmit" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Only a returned request can be resubmitted"));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows no note when the Intel cell left none", () => {
    mockApi({ "GET /investigations/:id/evidence": [] });
    renderResubmit({ ...returned, intel_note: null });

    expect(screen.queryByText(returned.intel_note ?? "")).not.toBeInTheDocument();
  });

  it("names uncaptioned evidence by file name, or by id", async () => {
    const file = { ...cited, caption: "", filename: "fw.log" };
    const bare = { ...other, caption: "", filename: null };
    mockApi({ "GET /investigations/:id/evidence": [file, bare] });
    renderResubmit();

    expect(await screen.findByRole("checkbox", { name: "fw.log" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: bare.id })).toBeInTheDocument();
  });
});
