import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, latestToast, mockApi, reply } from "../../../test/render";
import { Remediations } from "./Remediations";
import { readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";

const inv = recordedBoard.investigation;
const host = systems.find((s) => s.kind === "host")!;
const c2 = observables.find((o) => o.type === "ip" && o.ioc === "yes")!;

// the demo proposes no remediations: rows like the API's, on recorded systems and values
const onSystem = {
  id: "rem_isolate",
  text: "Isolate the workstation",
  target: host.label,
  target_system_id: host.id,
  target_system: { id: host.id, label: host.label, band: host.band },
};
const onTyped = {
  id: "rem_block",
  text: "Block the C2 address",
  target: c2.value,
  target_system_id: null,
  target_system: null,
};
const untargeted = {
  id: "rem_brief",
  text: "Brief finance on invoice lures",
  target: "",
  target_system_id: null,
  target_system: null,
};

function routes(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/remediations": [onSystem, onTyped, untargeted],
    "GET /workspaces/:ws/systems": systems,
    "POST /investigations/:id/remediations": { id: "rem_new", text: "" },
    "DELETE /remediations/:id": {},
    ...extra,
  });
}

async function findRow(text: string): Promise<HTMLElement> {
  return (await screen.findByText(text)).closest("li") as HTMLElement;
}

async function propose(text: string) {
  await userEvent.click(screen.getByRole("button", { name: "+ Propose a remediation" }));
  await userEvent.type(screen.getByPlaceholderText("Proposed remediation (context for the reports)"), text);
}

function posted(api: ReturnType<typeof routes>) {
  return api.called(`POST /investigations/${inv.id}/remediations`).map((c) => c.body);
}

describe("Remediations", () => {
  it.each([
    ["a system", onSystem, host.label],
    ["a typed value", onTyped, c2.value],
  ])("names the target of a remediation on %s", async (_kind, r, name) => {
    routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);

    expect(within(await findRow(r.text)).getByText(`· ${name}`)).toBeInTheDocument();
  });

  it("says the remediations failed to load, and still offers to propose one", async () => {
    routes({ "GET /investigations/:id/remediations": reply(500, { detail: "Database is down" }) });
    renderInBoard(<Remediations onRequest={vi.fn()} />);

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the proposed remediations");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.getByRole("button", { name: "+ Propose a remediation" })).toBeInTheDocument();
  });

  it("loads the remediations again on Try again", async () => {
    const api = routes({ "GET /investigations/:id/remediations": failOnce([onSystem, onTyped, untargeted]) });
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(onSystem.text)).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/remediations`)).toHaveLength(2);
  });

  it("names no target when the remediation has none", async () => {
    routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);

    expect(await findRow(untargeted.text)).not.toHaveTextContent("·");
  });

  it("proposes a remediation without a target", async () => {
    const api = routes();
    const { ctx } = renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Reset j.moreno's password");

    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(posted(api)).toEqual([{ text: "Reset j.moreno's password", target: "", target_system_id: null }]),
    );
    expect(ctx.changed).toHaveBeenCalled();
    expect(screen.getByPlaceholderText("Proposed remediation (context for the reports)")).toHaveValue("");
  });

  it("proposes a remediation on one of the workspace's systems", async () => {
    const api = routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Reimage it");
    await userEvent.type(screen.getByRole("combobox"), host.label);
    await userEvent.click(await screen.findByRole("option", { name: new RegExp(`^${host.label}`) }));

    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(posted(api)).toEqual([{ text: "Reimage it", target: host.label, target_system_id: host.id }]),
    );
  });

  it("proposes a remediation on a typed host name the server resolves", async () => {
    const api = routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Reimage it");
    await userEvent.type(screen.getByRole("combobox"), "WKS-NEW-01");
    await userEvent.click(await screen.findByRole("option", { name: /^Use WKS-NEW-01/ }));

    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(posted(api)).toEqual([{ text: "Reimage it", target: "WKS-NEW-01", target_system_id: null }]),
    );
  });

  it("adds on Enter", async () => {
    const api = routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Rotate the VPN keys{Enter}");

    await waitFor(() =>
      expect(posted(api)).toEqual([{ text: "Rotate the VPN keys", target: "", target_system_id: null }]),
    );
  });

  it("adds once when Enter is pressed twice, or Enter then Add (regression: nothing waited for the add)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = routes({
      "POST /investigations/:id/remediations": async () => (await held, { id: "rem_new", text: "" }),
    });
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Rotate the VPN keys");
    const box = screen.getByPlaceholderText("Proposed remediation (context for the reports)");

    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    release();

    await waitFor(() => expect(box).toHaveValue(""));
    expect(posted(api)).toHaveLength(1);
  });

  it("keeps what was typed while the add was under way (regression W2-FA class: the box was emptied)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = routes({
      "POST /investigations/:id/remediations": async () => (await held, { id: "rem_new", text: "" }),
    });
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Rotate the VPN keys");
    const box = screen.getByPlaceholderText("Proposed remediation (context for the reports)");

    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.change(box, { target: { value: "Block 203.0.113.44 at the edge" } }); // the next one, typed meanwhile
    await act(() => {
      release();
      return Promise.resolve();
    });

    await waitFor(() => expect(posted(api)).toHaveLength(1));
    expect(box).toHaveValue("Block 203.0.113.44 at the edge");
  });

  it("does not add a blank remediation", async () => {
    const api = routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);

    await propose("   {Enter}");

    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    expect(posted(api)).toEqual([]);
  });

  it("keeps the text and toasts a refused proposal", async () => {
    routes({ "POST /investigations/:id/remediations": reply(409, { detail: "The board was merged" }) });
    const { ctx } = renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("Reimage it");

    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board was merged"));
    expect(screen.getByPlaceholderText("Proposed remediation (context for the reports)")).toHaveValue("Reimage it");
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("closes the form", async () => {
    routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    await propose("never mind");

    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByPlaceholderText("Proposed remediation (context for the reports)")).not.toBeInTheDocument();
  });

  it("removes a remediation", async () => {
    const api = routes();
    const { ctx } = renderInBoard(<Remediations onRequest={vi.fn()} />);
    const item = await findRow(onTyped.text);

    await userEvent.click(within(item).getByRole("button", { name: "Remove remediation" }));

    await waitFor(() => expect(api.called(`DELETE /remediations/${onTyped.id}`)).toHaveLength(1));
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("removes once on a double click (regression: the second click got 'not found')", async () => {
    const api = routes({ "DELETE /remediations/:id": () => new Promise(() => undefined) });
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    const remove = within(await findRow(onTyped.text)).getByRole("button", { name: "Remove remediation" });

    await userEvent.dblClick(remove);

    expect(api.called(`DELETE /remediations/${onTyped.id}`)).toHaveLength(1);
    expect(remove).toBeDisabled();
  });

  it("toasts a refused removal", async () => {
    routes({ "DELETE /remediations/:id": reply(403, { detail: "Only the team removes remediations" }) });
    renderInBoard(<Remediations onRequest={vi.fn()} />);
    const item = await findRow(onSystem.text);

    await userEvent.click(within(item).getByRole("button", { name: "Remove remediation" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Only the team removes remediations"));
  });

  it.each([
    ["its system", onSystem, { system_id: host.id, label: host.label, band: host.band }],
    ["its typed target as a host", onTyped, { type: "host", value: c2.value }],
    ["no target", untargeted, null],
  ])("raises an action request from a remediation, with %s", async (_what, r, target) => {
    routes();
    const onRequest = vi.fn();
    renderInBoard(<Remediations onRequest={onRequest} />);
    const item = await findRow(r.text);

    await userEvent.click(within(item).getByRole("button", { name: "Request action" }));

    expect(onRequest).toHaveBeenCalledWith({ remediation_id: r.id, justification: r.text, target_system: target });
  });

  it("offers no Request action to those who may not raise one", async () => {
    routes();
    renderInBoard(<Remediations onRequest={vi.fn()} />, { perms: readerPerms() });

    await screen.findByText(onSystem.text);

    expect(screen.queryByRole("button", { name: "Request action" })).not.toBeInTheDocument();
  });
});
