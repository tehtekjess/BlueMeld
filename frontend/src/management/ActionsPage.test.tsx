import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { ActionsPage } from "./ActionsPage";
import { toasts } from "./managementTestKit";
import requests from "../test/fixtures/api/management-action-requests.json";
import meManagement from "../test/fixtures/api/me-management.json";
import type { ActionRequest, Me } from "@shared/types";

const me = meManagement as unknown as Me;
const all = requests as unknown as ActionRequest[];
const endorsed = all.find((a) => a.status === "endorsed")!;
const executed = all.find((a) => a.status === "executed")!;
// an approved task not yet carried out: the endorsed request after Management approved it
const approved: ActionRequest = {
  ...endorsed,
  id: `${endorsed.id}_approved`,
  status: "approved",
  decided_by_name: "Mara Okafor",
  decided_at: endorsed.raised_at,
};

/** The executor-group row of one request card: [label, value]. */
function executorRow(card: HTMLElement) {
  const dt = within(card)
    .getAllByRole("term")
    .find((t) => /^(Routed to|Executed by|Failed by)$/.test(t.textContent || ""))!;
  return [dt.textContent, dt.nextElementSibling?.textContent];
}

const cardOf = (title: string) => screen.getAllByRole("article").find((a) => a.textContent.includes(title))!;

describe("Management action requests", () => {
  it('says "Routed to" until the task is executed (regression: it said "Executed by" before anything ran)', async () => {
    const api = mockApi({
      "GET /management/action-requests": (call: { query: URLSearchParams }) =>
        call.query.get("status") === "all" ? [approved, ...all] : [endorsed],
      "GET /teams": [],
    });
    renderPage(<ActionsPage />, { me, path: "/actions" });
    await screen.findByText(new RegExp(endorsed.investigation!.title));
    expect(executorRow(nth(screen.getAllByRole("article"), 0))).toEqual(["Routed to", endorsed.executor_group]);
    await userEvent.setup({ delay: null }).click(screen.getByRole("tab", { name: /All requests/ }));
    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(all.length + 1);
    const approvedCard = cards.find((c) => within(c).queryByText("Approved, executing"))!;
    expect(executorRow(approvedCard)).toEqual(["Routed to", approved.executor_group]);
    const executedCard = cards.find((c) => c.textContent.includes(executed.outcome || "~"))!;
    expect(executorRow(executedCard)).toEqual(["Executed by", executed.executor_group]);
    expect(api.unmatched).toEqual([]);
  });

  it("shows a load error instead of an empty list when the requests fail to load", async () => {
    mockApi({ "GET /management/action-requests": reply(500, { detail: "Database unavailable" }), "GET /teams": [] });
    renderPage(<ActionsPage />, { me, path: "/actions" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("No action requests are waiting for approval")).not.toBeInTheDocument();
  });

  it("uses the organization's name for the Intel cell", async () => {
    mockApi({ "GET /management/action-requests": [endorsed], "GET /teams": [] });
    renderPage(<ActionsPage />, { me, path: "/actions" });
    await screen.findByText(new RegExp(endorsed.investigation!.title));
    expect(screen.getByText(/Containment the teams asked for, endorsed by the Fusion cell/)).toBeInTheDocument();
    expect(cardOf(endorsed.investigation!.title)).not.toHaveTextContent("Intel cell");
  });
});

const raised = all.find((a) => a.status === "raised")!;
const failed: ActionRequest = {
  ...executed,
  id: `${executed.id}_failed`,
  status: "failed",
  outcome: "The sensor was offline",
};
const denied: ActionRequest = {
  ...endorsed,
  id: `${endorsed.id}_denied`,
  status: "denied",
  decided_by_name: "Mara Okafor",
  decided_at: endorsed.raised_at,
  decision_note: "Backups must keep running tonight",
};
const evidence = nth(endorsed.evidence ?? [], 0);

/** The page with the requests awaiting approval and all requests, plus any extra routes. */
function openActions(awaiting: ActionRequest[], everything: ActionRequest[], routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /management/action-requests": (call: { query: URLSearchParams }) =>
      call.query.get("status") === "all" ? everything : awaiting,
    "GET /teams": [],
    ...routes,
  });
  renderPage(<ActionsPage />, { me, path: "/actions" });
  return api;
}

async function openDialog(button: "Approve" | "Deny") {
  const user = userEvent.setup({ delay: null });
  await user.click(await screen.findByRole("button", { name: button }));
  return { user, dialog: screen.getByRole("dialog") };
}

const allTab = async () =>
  userEvent.setup({ delay: null }).click(await screen.findByRole("tab", { name: /All requests/ }));

describe("Management approving and denying action requests", () => {
  it("approves a request as requested, with a note for the executor", async () => {
    const api = openActions([endorsed], all, { "POST /action-requests/:id/approve": {} });
    const { user, dialog } = await openDialog("Approve");
    expect(dialog).toHaveTextContent(`Approve: ${endorsed.action_type!.label} on ${endorsed.target}`);
    expect(dialog).toHaveTextContent(endorsed.scope);
    await user.type(within(dialog).getByLabelText("Note for the executor (optional)"), "Pause backups first");
    await user.click(within(dialog).getByRole("button", { name: "Approve as requested" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /action-requests/${endorsed.id}/approve`)[0]?.body).toEqual({
      approved_scope: null,
      note: "Pause backups first",
    });
    expect(within(toasts()).getByText(`Approved; routed to ${endorsed.executor_group}`)).toBeInTheDocument();
  });

  it("approves on the customer's authority, saying who gave it and how", async () => {
    const api = openActions([endorsed], all, { "POST /action-requests/:id/approve": {} });
    const { user, dialog } = await openDialog("Approve");
    expect(within(dialog).getByRole("radio", { name: "My own authority" })).toBeChecked();
    await user.click(within(dialog).getByRole("radio", { name: "The customer's approval" }));
    const approve = within(dialog).getByRole("button", { name: "Approve as requested" });
    expect(approve).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Who at the customer approved it"), "Sam Ortiz, CISO");
    await user.selectOptions(within(dialog).getByLabelText("How it was given"), "email");
    await user.type(within(dialog).getByLabelText("Reference (optional)"), "CHG-4471");
    await user.click(approve);

    await waitFor(() => expect(api.called(`POST /action-requests/${endorsed.id}/approve`)).toHaveLength(1));
    const body = api.called(`POST /action-requests/${endorsed.id}/approve`)[0]!.body as {
      authority: Record<string, string>;
    };
    expect(body.authority).toMatchObject({ kind: "customer", by: "Sam Ortiz, CISO", via: "email", ref: "CHG-4471" });
  });

  it("offers only the customer's approval for an action that needs it", async () => {
    const needsCustomer = { ...endorsed, action_type: { ...endorsed.action_type!, needs_customer_approval: true } };
    openActions([needsCustomer], [needsCustomer]);
    const { dialog } = await openDialog("Approve");

    expect(within(dialog).getByRole("radio", { name: "My own authority" })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: "The customer's approval" })).toBeChecked();
    expect(dialog).toHaveTextContent("This action needs the customer's approval.");
  });

  it("shows urgent requests still with the Intel cell, without a decision", async () => {
    const waiting: ActionRequest = { ...endorsed, id: `${endorsed.id}_raised`, status: "raised", urgency: "urgent" };
    mockApi({
      "GET /management/action-requests": (call: { query: URLSearchParams }) =>
        ({ raised: [waiting], endorsed: [endorsed] })[call.query.get("status") ?? ""] ?? all,
      "GET /teams": [],
    });
    renderPage(<ActionsPage />, { me, path: "/actions" });

    const section = await screen.findByRole("region", { name: /^Urgent, waiting for the / });
    expect(within(section).getAllByRole("article")).toHaveLength(1);
    expect(within(section).queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("approves a narrower scope, and refuses an empty one", async () => {
    const api = openActions([endorsed], all, { "POST /action-requests/:id/approve": {} });
    const { user, dialog } = await openDialog("Approve");
    await user.click(within(dialog).getByRole("radio", { name: "Approve with a narrower scope" }));
    const scope = within(dialog).getByRole("textbox", { name: "Approved scope" });
    expect(scope).toHaveValue(endorsed.scope);
    await user.clear(scope);
    expect(within(dialog).getByRole("button", { name: "Approve narrower scope" })).toBeDisabled();
    await user.type(scope, "  Disable only; rotate tomorrow ");
    await user.click(within(dialog).getByRole("button", { name: "Approve narrower scope" }));
    await waitFor(() => expect(api.called(`POST /action-requests/${endorsed.id}/approve`)).toHaveLength(1));
    expect(api.called(`POST /action-requests/${endorsed.id}/approve`)[0]?.body).toEqual({
      approved_scope: "Disable only; rotate tomorrow",
      note: "",
    });
  });

  it("keeps the approve dialog open and says why when approving fails", async () => {
    openActions([endorsed], all, {
      "POST /action-requests/:id/approve": reply(409, { detail: "This request is no longer awaiting approval" }),
    });
    const { user, dialog } = await openDialog("Approve");
    await user.click(within(dialog).getByRole("button", { name: "Approve as requested" }));
    expect(await within(toasts()).findByText("This request is no longer awaiting approval")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("denies a request with the reason the team sees", async () => {
    const api = openActions([endorsed], all, { "POST /action-requests/:id/deny": {} });
    const { user, dialog } = await openDialog("Deny");
    expect(dialog).toHaveTextContent(`Deny: ${endorsed.action_type!.label} on ${endorsed.target}`);
    const deny = within(dialog).getByRole("button", { name: "Deny" });
    expect(deny).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Reason"), "   ");
    expect(deny).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Reason"), "Backups must keep running ");
    await user.click(deny);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /action-requests/${endorsed.id}/deny`)[0]?.body).toEqual({
      note: "Backups must keep running",
    });
    expect(within(toasts()).getByText("Denied; the team sees your reason")).toBeInTheDocument();
  });

  it("keeps the deny dialog open and says why when denying fails", async () => {
    openActions([endorsed], all, { "POST /action-requests/:id/deny": reply(422, { detail: "A reason is required" }) });
    const { user, dialog } = await openDialog("Deny");
    await user.type(within(dialog).getByLabelText("Reason"), "No");
    await user.click(within(dialog).getByRole("button", { name: "Deny" }));
    expect(await within(toasts()).findByText("A reason is required")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByLabelText("Reason")).toHaveValue("No");
  });

  it("closes a dialog on Cancel without sending anything", async () => {
    const api = openActions([endorsed], all);
    const { user, dialog } = await openDialog("Deny");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`POST /action-requests/${endorsed.id}/deny`)).toEqual([]);
  });
});

describe("Management action request cards", () => {
  it("filters all requests by status, in the organization's words", async () => {
    const user = userEvent.setup({ delay: null });
    openActions([endorsed], all);
    await allTab();
    await screen.findAllByRole("article");
    await user.click(screen.getByRole("button", { name: "With the Fusion cell" }));
    expect(screen.getAllByRole("article")).toHaveLength(all.filter((a) => a.status === "raised").length);
    await user.click(screen.getByRole("button", { name: "Executed" }));
    expect(screen.getAllByRole("article")).toHaveLength(all.filter((a) => a.status === "executed").length);
    await user.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getAllByRole("article")).toHaveLength(all.length);
  });

  it("shows the system a request is aimed at, with its identifiers, and marks it urgent", async () => {
    openActions([raised], []);
    const card = await screen.findByRole("article");
    const sys = raised.target_system!;
    expect(within(card).getByText("URGENT")).toBeInTheDocument();
    expect(within(card).getByText(`our system · ${sys.role}`)).toBeInTheDocument();
    expect(within(card).getByText(sys.identifiers.join(" · "))).toBeInTheDocument();
    expect(within(card).getByText(/With the Fusion cell/)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it.each(["raised", "endorsed", "approved"])("marks an urgent %s request urgent: it is still open", async (status) => {
    openActions([{ ...raised, urgency: "urgent", status }], []);

    const card = await screen.findByRole("article");

    expect(within(card).getByText("URGENT")).toBeInTheDocument();
    expect(card).toHaveClass("urgent");
  });

  it.each(["denied", "declined", "returned", "executed", "failed"])(
    "does not mark an urgent %s request urgent once it is closed (regression: it glowed red for good)",
    async (status) => {
      openActions([{ ...raised, urgency: "urgent", status }], []);

      const card = await screen.findByRole("article");

      expect(within(card).queryByText("URGENT")).not.toBeInTheDocument();
      expect(card).not.toHaveClass("urgent");
    },
  );

  it("lists what was typed as the target when it differs from the system's name", async () => {
    const sys = raised.target_system!;
    openActions([{ ...raised, target: "hr-02.corp.example", target_system: { ...sys, band: "grey", role: "" } }], []);
    const card = await screen.findByRole("article");
    expect(within(card).getByText(["hr-02.corp.example", ...sys.identifiers].join(" · "))).toBeInTheDocument();
    expect(within(card).getByText("outside system")).toBeInTheDocument();
  });

  it("shows the approved scope, the decision and the outcome of an executed request", async () => {
    openActions([], [executed]);
    await allTab();
    const card = await screen.findByRole("article");
    expect(within(card).getByText(executed.approved_scope!)).toBeInTheDocument();
    expect(card).toHaveTextContent(`Approved by ${executed.decided_by_name}`);
    expect(card).toHaveTextContent(`Executed by ${executed.executed_by_name}`);
    expect(card).toHaveTextContent(executed.outcome!);
  });

  it.each([
    { name: "failed", a: failed, text: `Failed by ${executed.executed_by_name}` },
    { name: "denied", a: denied, text: "Denied by Mara Okafor" },
  ])("shows a $name request as such", async ({ a, text }) => {
    openActions([], [a]);
    await allTab();
    const card = await screen.findByRole("article");
    expect(card).toHaveTextContent(text);
    expect(within(card).queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
  });

  it("fills in what a request leaves out", async () => {
    openActions(
      [{ ...endorsed, action_type: null, scope: "", justification: "", raised_by_name: null, endorsed_by_name: null }],
      [],
    );
    const card = await screen.findByRole("article");
    expect(within(card).getByText("Action")).toBeInTheDocument();
    expect(within(card).getByText("not specified")).toBeInTheDocument();
    expect(within(card).getByText("no justification given")).toBeInTheDocument();
    expect(within(card).getByText("—")).toBeInTheDocument();
    expect(card).toHaveTextContent("Endorsed by Fusion cell");
  });

  it("opens the evidence and the history on request", async () => {
    const user = userEvent.setup({ delay: null });
    openActions([endorsed], []);
    const card = await screen.findByRole("article");
    await user.click(within(card).getByRole("button", { name: /Evidence \(1\)/ }));
    expect(within(card).getByText(evidence.caption)).toBeInTheDocument();
    expect(card).toHaveTextContent(/EventID=4769 service=svc-backup/);
    await user.click(within(card).getByRole("button", { name: `History (${endorsed.history.length})` }));
    const history = endorsed.history.map((h): unknown => expect.stringContaining(`${h.action} by ${h.by_name}`));
    expect(
      within(card)
        .getAllByRole("listitem")
        .map((li) => li.textContent)
        .slice(-history.length),
    ).toEqual(history);
  });

  it.each([
    {
      kind: "an image",
      e: { ...evidence, kind: "image" as const, text: null },
      role: "img",
      name: evidence.caption,
      attr: ["src", `/v1/evidence/${evidence.id}/download?inline=true`],
    },
    {
      kind: "a file",
      e: { ...evidence, kind: "file" as const, text: null, filename: "dump.pcap" },
      role: "link",
      name: "Download dump.pcap",
      attr: ["href", `/v1/evidence/${evidence.id}/download`],
    },
  ])("shows $kind as evidence", async ({ e, role, name, attr }) => {
    const user = userEvent.setup({ delay: null });
    openActions([{ ...endorsed, evidence: [e] }], []);
    await user.click(await screen.findByRole("button", { name: /Evidence \(1\)/ }));
    expect(screen.getByRole(role, { name })).toHaveAttribute(attr[0]!, attr[1]);
  });

  it("shows tombstoned evidence without its content", async () => {
    const user = userEvent.setup({ delay: null });
    openActions([{ ...endorsed, evidence: [{ ...evidence, tombstoned: true }] }], []);
    await user.click(await screen.findByRole("button", { name: /Evidence \(1\)/ }));
    expect(screen.getByText("Tombstoned")).toBeInTheDocument();
    expect(screen.queryByText(/EventID=4769/)).not.toBeInTheDocument();
  });

  it.each([
    { tab: /Awaiting approval/, text: "No action requests are waiting for approval" },
    { tab: /All requests/, text: "No action requests yet" },
  ])("says when there is nothing on the $tab tab", async ({ tab, text }) => {
    openActions([], []);
    await userEvent.setup({ delay: null }).click(await screen.findByRole("tab", { name: tab }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("shows a spinner while the requests load", () => {
    openActions([], []);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Management action requests: decided elsewhere", () => {
  it("regression: keeps the Approve dialog, with what was typed, when another manager decides first", async () => {
    const user = userEvent.setup({ delay: null });
    let decided = false;
    const api = mockApi({
      "GET /management/action-requests": (call: { query: URLSearchParams }) => {
        const now = all.map((a) => (a.id === endorsed.id && decided ? { ...approved, id: endorsed.id } : a));
        const status = call.query.get("status") ?? "all";
        return status === "all" ? now : now.filter((a) => status.split(",").includes(a.status));
      },
      "POST /action-requests/:id/approve": reply(409, {
        detail: "This action request is approved, so that step is not open to it",
      }),
      "GET /teams": [],
    });
    const { client } = renderPage(<ActionsPage />, { me, path: "/actions" });
    await user.click((await screen.findAllByRole("button", { name: "Approve" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Note for the executor (optional)"), "Block at the edge");

    decided = true; // another manager approves it; a Management message refreshes the lists
    await client.invalidateQueries({ queryKey: ["mgmt"] });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Note for the executor (optional)")).toHaveValue("Block at the edge");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This request is no longer awaiting approval: it is now approved, executing. Mara Okafor decided it.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Approve as requested" }));
    expect(
      await within(toasts()).findByText("This action request is approved, so that step is not open to it"),
    ).toBeInTheDocument();
    expect(api.called(`POST /action-requests/${endorsed.id}/approve`)).toHaveLength(1);
  });

  it("regression: a status filter with no request left stays shown, and can be cleared", async () => {
    const user = userEvent.setup({ delay: null });
    let denied = true;
    const deniedOne: ActionRequest = { ...endorsed, id: `${endorsed.id}_denied`, status: "denied" };
    mockApi({
      "GET /management/action-requests": (call: { query: URLSearchParams }) =>
        call.query.get("status") === "all" ? [...all, ...(denied ? [deniedOne] : [])] : [endorsed],
      "GET /teams": [],
    });
    const { client } = renderPage(<ActionsPage />, { me, path: "/actions" });
    await user.click(await screen.findByRole("tab", { name: /All requests/ }));
    await user.click(screen.getByRole("button", { name: "Denied" }));

    denied = false; // the only denied request is gone from the list
    await client.invalidateQueries({ queryKey: ["mgmt"] });

    expect(await screen.findByRole("button", { name: "Denied" })).toHaveClass("active");
    await user.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getAllByRole("article").length).toBeGreaterThan(0);
  });
});
