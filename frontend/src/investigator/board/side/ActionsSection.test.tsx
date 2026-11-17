import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, reply } from "../../../test/render";
import { ActionsSection } from "./ActionsSection";
import { closedPerms, fakePanel, readerPerms, renderInBoard, withPanel } from "../boardTestKit";
import recorded from "../../../test/fixtures/api/investigation-action-requests.json";
import type { ActionRequest } from "@shared/types";

const requests = recorded as unknown as ActionRequest[];
const contained = nth(requests, 0);
const returned: ActionRequest = {
  ...nth(requests, 1),
  status: "returned",
  urgency: "routine",
  intel_note: "Add the firewall log that shows the beacon first",
  approved_scope: null,
  outcome: null,
  target_system: null,
};

function routes(list: unknown = requests) {
  return mockApi({
    "GET /investigations/:id/action-requests": list,
    "GET /investigations/:id/remediations": [],
  });
}

function renderSection(o: Parameters<typeof renderInBoard>[1] = {}) {
  const props = { onAction: vi.fn(), onResubmit: vi.fn() };
  const panel = fakePanel();
  return { ...renderInBoard(withPanel(<ActionsSection {...props} />, panel), o), props, panel };
}

describe("Summary tab: action requests", () => {
  it("lists each request with its status, urgency, action, and count", async () => {
    routes();
    renderSection();

    const label = await screen.findByText(contained.action_type?.label ?? "");
    const first = label.closest<HTMLElement>(".ar-item")!;

    expect(first).toHaveTextContent(contained.status);
    expect(within(first).getByText("urgent")).toBeInTheDocument();
    expect(screen.getByText(String(requests.length))).toBeInTheDocument();
  });

  it("shows the narrower approved scope and the outcome", async () => {
    routes();
    renderSection();

    expect(await screen.findByText(`Approved with a narrower scope: ${contained.approved_scope}`)).toBeInTheDocument();
    expect(screen.getByText(contained.outcome ?? "")).toBeInTheDocument();
  });

  it("opens the target system in the system panel", async () => {
    routes();
    const { panel } = renderSection();

    await userEvent.click(await screen.findByRole("button", { name: contained.target_system?.label }));

    expect(panel.open).toHaveBeenCalledWith(contained.target_system?.id);
  });

  it("shows a typed target when the request names no system", async () => {
    routes([returned]);
    renderSection();

    expect(await screen.findByText(returned.target)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: returned.target })).not.toBeInTheDocument();
  });

  it("shows the history on request, and hides it again", async () => {
    routes([contained]);
    renderSection();
    const raisedBy = nth(contained.history, 0).by_name;

    await userEvent.click(await screen.findByRole("button", { name: "History" }));

    expect(screen.getByText(`by ${raisedBy}`)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(contained.history.length);
    await userEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByText(`by ${raisedBy}`)).not.toBeInTheDocument();
  });

  it("shows why the Intel cell returned a request, and the team can resubmit it", async () => {
    routes([returned]);
    const { props } = renderSection();

    expect(await screen.findByText(returned.intel_note ?? "")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add evidence and resubmit" }));

    expect(props.onResubmit).toHaveBeenCalledWith(returned);
  });

  it("shows a reader outside the team the return note without Resubmit", async () => {
    routes([returned]);
    renderSection({ perms: readerPerms() });

    expect(await screen.findByText(returned.intel_note ?? "")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add evidence and resubmit" })).not.toBeInTheDocument();
  });

  it("offers no Resubmit on a closed board: the team resubmits once a lead reopens it", async () => {
    routes([returned]);
    renderSection({ perms: closedPerms() });

    expect(await screen.findByText(returned.intel_note ?? "")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add evidence and resubmit" })).not.toBeInTheDocument();
  });

  it("offers Request action to those who may raise one", async () => {
    routes();
    const { props } = renderSection();

    await userEvent.click(screen.getByRole("button", { name: "Request action" }));

    expect(props.onAction).toHaveBeenCalledWith();
  });

  it("offers no Request action on a closed board, and no remediations to propose", async () => {
    routes();
    renderSection({ perms: closedPerms() });

    await screen.findByText(contained.action_type?.label ?? "");

    expect(screen.queryByRole("button", { name: "Request action" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Propose a remediation" })).not.toBeInTheDocument();
  });

  it("tells a reader there are no action requests", async () => {
    routes([]);
    renderSection({ perms: closedPerms() });

    expect(await screen.findByText("No action requests.")).toBeInTheDocument();
  });

  it("shows the team the remediations instead of an empty message", async () => {
    routes([]);
    renderSection();

    expect(await screen.findByRole("button", { name: "+ Propose a remediation" })).toBeInTheDocument();
    expect(screen.queryByText("No action requests.")).not.toBeInTheDocument();
  });

  it("shows a load error instead of 'No action requests'", async () => {
    routes(reply(500, { detail: "Database is down" }));
    renderSection({ perms: closedPerms() });

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the action requests");
    expect(screen.queryByText("No action requests.")).not.toBeInTheDocument();
  });
});

describe("Summary tab: action requests while they load", () => {
  it("shows a spinner, not 'No action requests', while they load (regression: the empty text showed)", () => {
    mockApi({
      "GET /investigations/:id/action-requests": () => new Promise(() => undefined),
      "GET /investigations/:id/remediations": [],
    });
    renderSection({ perms: closedPerms() });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("No action requests.")).not.toBeInTheDocument();
  });

  it("shows the team a spinner for the requests while they load (regression: the empty text showed)", () => {
    mockApi({
      "GET /investigations/:id/action-requests": () => new Promise(() => undefined),
      "GET /investigations/:id/remediations": [],
    });
    renderSection();

    expect(screen.getAllByText("Loading…").length).toBeGreaterThan(0);
  });
});
