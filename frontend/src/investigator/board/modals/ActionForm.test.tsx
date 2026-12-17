import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, latestToast, mockApi, nth, reply } from "../../../test/render";
import { ActionForm, type ActionPreset } from "./ActionForm";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import actionTypes from "../../../test/fixtures/api/action-types.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import ttpReport from "../../../test/fixtures/api/ttp-report.json";
import type { Band } from "@shared/types";

const inv = recordedBoard.investigation;
const labels = recordedBoard.labels;
const isolate = actionTypes.find((a) => a.target_kind === "host")!;
const block = actionTypes.find((a) => a.target_kind === "ip")!;
const lockout = actionTypes.find((a) => a.target_kind === "user")!;
const retired = { ...nth(actionTypes, 1), id: "act_retired", label: "Retired action", enabled: false };
const host = systems.find((s) => s.kind === "host")!;
const c2 = observables.find((o) => o.type === "ip" && o.ioc === "yes")!;
const RAISE = "Raise request";

function routes(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /action-types": [...actionTypes, retired],
    "GET /investigations/:id/evidence": evidence,
    "GET /investigations/:id/observables": observables,
    "GET /workspaces/:ws/systems": systems,
    "POST /investigations/:id/action-requests": {},
    ...extra,
  });
}

function renderForm(preset?: ActionPreset) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderInBoard(
    <ActionForm invId={inv.id} wsId={inv.workspace_id} preset={preset} onClose={onClose} onSaved={onSaved} />,
  );
  return { onClose, onSaved, dialog: screen.getByRole("dialog") };
}

async function chooseAction(label: string) {
  const select = screen.getByDisplayValue("Choose from the catalog…");
  await screen.findByRole("option", { name: new RegExp(`^${label}`) });
  await userEvent.selectOptions(select, screen.getByRole("option", { name: new RegExp(`^${label}`) }));
}

async function pickSystem(label: string) {
  await userEvent.type(screen.getByPlaceholderText("System, hostname, or IP"), label);
  await userEvent.click(await screen.findByRole("option", { name: new RegExp(`^${label}`) }));
}

function raised(api: ReturnType<typeof routes>) {
  return api.called(`POST /investigations/${inv.id}/action-requests`).map((c) => c.body);
}

describe("Request action", () => {
  it("offers the enabled actions of the catalog, with their platforms", async () => {
    routes();
    renderForm();

    expect(await screen.findByRole("option", { name: `${block.label} (${block.platform})` })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: new RegExp(retired.label) })).not.toBeInTheDocument();
  });

  it("can be raised only once an action and a target are chosen", async () => {
    routes();
    renderForm();
    expect(screen.getByRole("button", { name: RAISE })).toBeDisabled();

    await chooseAction(isolate.label);
    expect(screen.getByRole("button", { name: RAISE })).toBeDisabled();
    await pickSystem(host.label);

    expect(screen.getByRole("button", { name: RAISE })).toBeEnabled();
  });

  it("looks for an account among the board's observables, not the systems", async () => {
    routes();
    renderForm();

    await chooseAction(lockout.label);
    expect(screen.getByRole("tab", { name: "An observable" })).toHaveAttribute("aria-selected", "true");

    await userEvent.selectOptions(screen.getByDisplayValue(new RegExp(`^${lockout.label}`)), isolate.id);
    expect(screen.getByRole("tab", { name: "A system" })).toHaveAttribute("aria-selected", "true");
  });

  it("has a range typed where a system is", async () => {
    routes();
    renderForm();

    await chooseAction(actionTypes.find((a) => a.target_kind === "subnet")!.label);

    expect(screen.getByRole("tab", { name: "A system" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps a target already chosen when the action changes", async () => {
    routes();
    renderForm();
    await chooseAction(isolate.label);
    await pickSystem(host.label);

    await userEvent.selectOptions(screen.getByDisplayValue(new RegExp(`^${isolate.label}`)), lockout.id);

    expect(screen.getByRole("tab", { name: "A system" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: RAISE })).toBeEnabled();
  });

  it("raises a routine request against one of the workspace's systems", async () => {
    const api = routes();
    const { onClose, onSaved } = renderForm();
    await chooseAction(isolate.label);
    await pickSystem(host.label);
    await userEvent.type(
      screen.getByPlaceholderText("e.g. perimeter firewall, all egress; 24 hours"),
      "Until reimaged",
    );
    await userEvent.type(
      screen.getByPlaceholderText("What the evidence shows and what the action will stop"),
      "It runs the loader",
    );

    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Action request raised"));
    expect(raised(api)).toEqual([
      {
        action_type_id: isolate.id,
        target_system_id: host.id,
        scope: "Until reimaged",
        justification: "It runs the loader",
        urgency: "routine",
        evidence_ids: [],
      },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("raises an urgent request, and says the reviewers are paged", async () => {
    const api = routes();
    renderForm();
    await chooseAction(isolate.label);
    await pickSystem(host.label);

    await userEvent.click(screen.getByRole("tab", { name: "Urgent" }));
    await userEvent.click(screen.getByRole("button", { name: "Raise urgent request" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Urgent request raised; the reviewers are paged"));
    expect(raised(api)).toEqual([expect.objectContaining({ urgency: "urgent" })]);
  });

  it("raises a request against a typed host name the server resolves", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await chooseAction(isolate.label);
    await userEvent.type(screen.getByPlaceholderText("System, hostname, or IP"), "WKS-NEW-01");
    await userEvent.click(await screen.findByRole("option", { name: /^Use WKS-NEW-01/ }));

    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(raised(api)).toEqual([expect.objectContaining({ target: "WKS-NEW-01" })]);
    expect(raised(api)[0]).not.toHaveProperty("target_system_id");
  });

  it("raises a request against one of the board's observables", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await chooseAction(block.label);
    await userEvent.click(screen.getByRole("tab", { name: "An observable" }));
    await screen.findByRole("option", { name: `${c2.value} (${c2.label})` });

    await userEvent.selectOptions(screen.getByDisplayValue("Choose one of the board's observables…"), c2.id);
    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(raised(api)).toEqual([expect.objectContaining({ action_type_id: block.id, target_observable_id: c2.id })]);
  });

  it("names the target, and the evidence, from their labels (regression: the labels named nothing)", async () => {
    routes();
    renderForm();
    await userEvent.click(screen.getByRole("tab", { name: "An observable" }));

    expect(screen.getByRole("combobox", { name: "Target" })).toHaveDisplayValue(
      "Choose one of the board's observables…",
    );
    expect(await screen.findByRole("group", { name: "Evidence" })).toBeInTheDocument();
  });

  it("starts from a remediation: its justification and target, and raises it with the remediation", async () => {
    const api = routes();
    const target = { system_id: host.id, label: host.label, band: host.band as Band };
    const { onSaved } = renderForm({
      remediation_id: "rem_isolate",
      justification: "Isolate it",
      target_system: target,
    });
    expect(screen.getByDisplayValue("Isolate it")).toBeInTheDocument();
    expect(screen.getByText(host.label)).toBeInTheDocument();

    await chooseAction(isolate.label);
    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(raised(api)).toEqual([
      expect.objectContaining({
        remediation_id: "rem_isolate",
        target_system_id: host.id,
        justification: "Isolate it",
      }),
    ]);
  });

  it("starts from a TTP report with its evidence ticked, and raises it with the report", async () => {
    const api = routes();
    const ev = nth(evidence, 0);
    const { onSaved } = renderForm({ ttp_report_id: ttpReport.id, evidence_ids: [ev.id], target_observable_id: c2.id });
    expect(await screen.findByRole("checkbox", { name: new RegExp(`^E1 ${ev.caption}`) })).toBeChecked();
    expect(screen.getByRole("tab", { name: "An observable" })).toHaveAttribute("aria-selected", "true");

    await chooseAction(block.label);
    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(raised(api)).toEqual([
      expect.objectContaining({ ttp_report_id: ttpReport.id, evidence_ids: [ev.id], target_observable_id: c2.id }),
    ]);
  });

  it("sends the evidence left ticked", async () => {
    const api = routes();
    const [one, two] = [nth(evidence, 0), nth(evidence, 1)];
    const { onSaved } = renderForm();
    await chooseAction(isolate.label);
    await pickSystem(host.label);

    await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^E1 ${one.caption}`) }));
    await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^E2 ${two.caption}`) }));
    await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^E1 ${one.caption}`) }));
    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(raised(api)).toEqual([expect.objectContaining({ evidence_ids: [two.id] })]);
  });

  it("names who endorses, approves and executes, and the target the action expects", async () => {
    routes();
    const { dialog } = renderForm();
    expect(
      within(dialog).getByText(
        new RegExp(`${labels.intel_cell} endorses, ${labels.management} approves, ${labels.gold} executes`),
      ),
    ).toBeInTheDocument();

    await chooseAction(isolate.label);

    expect(screen.getByText(`This action targets a ${isolate.target_kind}.`)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(`approves, ${isolate.executor_group} executes`))).toBeInTheDocument();
  });

  it("keeps the form open and toasts a refused request", async () => {
    routes({
      "POST /investigations/:id/action-requests": reply(422, {
        detail: [{ loc: ["body", "scope"], msg: "The scope is too broad for an urgent request" }],
      }),
    });
    const { onClose, onSaved } = renderForm();
    await chooseAction(isolate.label);
    await pickSystem(host.label);

    await userEvent.click(screen.getByRole("button", { name: RAISE }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The scope is too broad for an urgent request"));
    expect(screen.getByRole("button", { name: RAISE })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says the action catalog failed to load instead of offering an empty Action select", async () => {
    routes({ "GET /action-types": reply(500, { detail: "Database is down" }) });
    renderForm();

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the action catalog");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.queryByDisplayValue("Choose from the catalog…")).not.toBeInTheDocument();
  });

  it("loads the action catalog again on Try again", async () => {
    const api = routes({ "GET /action-types": failOnce([...actionTypes, retired]) });
    renderForm();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: `${block.label} (${block.platform})` })).toBeInTheDocument();
    expect(api.called("GET /action-types")).toHaveLength(2);
  });

  it("says the evidence failed to load instead of leaving out the checklist", async () => {
    routes({ "GET /investigations/:id/evidence": reply(500, { detail: "Database is down" }) });
    renderForm();

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the evidence");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("loads the evidence again on Try again", async () => {
    const api = routes({ "GET /investigations/:id/evidence": failOnce(evidence) });
    const ev = nth(evidence, 0);
    renderForm();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("checkbox", { name: new RegExp(`^E1 ${ev.caption}`) })).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/evidence`)).toHaveLength(2);
  });

  it("says the board's observables failed to load instead of offering an empty target select", async () => {
    routes({ "GET /investigations/:id/observables": reply(500, { detail: "Database is down" }) });
    renderForm();

    await userEvent.click(screen.getByRole("tab", { name: "An observable" }));
    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the board's observables");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.queryByDisplayValue("Choose one of the board's observables…")).not.toBeInTheDocument();
  });

  it("loads the board's observables again on Try again", async () => {
    const api = routes({ "GET /investigations/:id/observables": failOnce(observables) });
    renderForm();
    await userEvent.click(screen.getByRole("tab", { name: "An observable" }));
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: `${c2.value} (${c2.label})` })).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/observables`)).toHaveLength(2);
  });

  it("closes on Cancel without raising anything", async () => {
    const api = routes();
    const { onClose } = renderForm();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(raised(api)).toEqual([]);
  });
});
