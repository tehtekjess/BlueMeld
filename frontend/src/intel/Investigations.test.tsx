import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { failOnce, mockApi, nth, renderPage, reply } from "../test/render";
import boardsSample from "../test/fixtures/api/intel-investigations.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import type { Investigation, Me } from "@shared/types";
import { Investigations } from "./Investigations";
import { analyst, lead, lookups, never } from "./intelTestKit";

const boards = boardsSample as unknown as Investigation[];
const LIST = "GET /intel/investigations";
const withHypothesis = boards.find((b) => b.hypothesis)!;
const withActions = boards.find((b) => b.pending_action_requests === 1)!;
const withReports = boards.find((b) => (b.ttp_counts?.total ?? 0) > 1)!;
const withoutReports = boards.find((b) => !b.ttp_counts?.total)!;

function open(list: unknown = boards, me: Me = lead) {
  const api = mockApi({ ...lookups, [LIST]: list });
  renderPage(<Investigations />, { me, path: "/investigations" });
  return api;
}

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The table row of the board titled `title`. */
const rowOf = (title: string) => within(screen.getByRole("link", { name: new RegExp(escapeRx(title)) }).closest("tr")!);

describe("Intel investigations", () => {
  it("lists every team's boards, each opening the board reader", async () => {
    open();

    const link = await screen.findByRole("link", { name: `#${withHypothesis.number} ${withHypothesis.title}` });
    expect(link).toHaveAttribute("href", `/b/${withHypothesis.id}`);
    expect(screen.getAllByRole("row")).toHaveLength(boards.length + 1);
    expect(rowOf(withHypothesis.title).getByText(withHypothesis.hypothesis!)).toBeInTheDocument();
    expect(rowOf(withHypothesis.title).getByText(withHypothesis.workspace_name!)).toBeInTheDocument();
    expect(rowOf(withHypothesis.title).getByText(withHypothesis.status.label)).toBeInTheDocument();
  });

  it("titles the workspace column and the subtitle with the organization's labels", async () => {
    open();

    expect(await screen.findByRole("columnheader", { name: lead.org.labels.workspace })).toBeInTheDocument();
    expect(
      screen.getByText(`Every team's boards across ${lead.org.labels.workspaces.toLowerCase()}, read-only`, {
        exact: false,
      }),
    ).toBeInTheDocument();
  });

  it("falls back to the default labels", async () => {
    open(boards, analyst);

    expect(await screen.findByRole("columnheader", { name: "Workspace" })).toBeInTheDocument();
    expect(screen.getByText(/^Every team's boards across workspaces, read-only/)).toBeInTheDocument();
  });

  it.each([
    [1, "1 action"],
    [2, "2 actions"],
  ])("marks %i pending action request(s)", async (n, text) => {
    open([{ ...withActions, pending_action_requests: n }]);

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("shows no pending actions badge when there are none", async () => {
    open([{ ...withActions, pending_action_requests: 0 }]);

    await screen.findByRole("link", { name: new RegExp(escapeRx(withActions.title)) });
    expect(screen.queryByText(/\d+ actions?$/)).not.toBeInTheDocument();
  });

  it("counts a board's TTP reports by state and lists their techniques", async () => {
    const counts = withReports.ttp_counts!;

    open([{ ...withReports, ttp_counts: { ...counts, returned: 1, draft: 2 } }]);

    const row = within(
      (await screen.findByRole("link", { name: new RegExp(escapeRx(withReports.title)) })).closest("tr")!,
    );
    expect(row.getByText(String(counts.total))).toBeInTheDocument();
    expect(row.getByText(`${counts.under_review} in review`)).toBeInTheDocument();
    expect(row.getByText(`${counts.accepted} accepted`)).toBeInTheDocument();
    expect(row.getByText("1 returned")).toBeInTheDocument();
    expect(row.getByText("2 draft")).toBeInTheDocument();
    expect(row.getByText(counts.techniques.join(" · "))).toBeInTheDocument();
  });

  it("says none for a board without TTP reports, and counts no observables or events it has not got", async () => {
    open([{ ...withoutReports, observable_count: undefined, event_count: undefined }]);

    const row = within(
      (await screen.findByRole("link", { name: new RegExp(escapeRx(withoutReports.title)) })).closest("tr")!,
    );
    expect(row.getByText("none")).toBeInTheDocument();
    expect(row.getAllByText("0")).toHaveLength(2);
    expect(row.queryByText(/in review|accepted|returned|draft/)).not.toBeInTheDocument();
  });

  it("asks for open boards first", async () => {
    const api = open();

    await screen.findByRole("link", { name: new RegExp(escapeRx(withHypothesis.title)) });
    expect(nth(api.called(LIST), 0).query.get("status")).toBe("open,draft");
  });

  it("asks for the status, workspace and title the filters name", async () => {
    const api = open();
    await screen.findByRole("link", { name: new RegExp(escapeRx(withHypothesis.title)) });

    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "closed" } });
    fireEvent.change(await screen.findByRole("combobox", { name: "Workspace" }), {
      target: { value: nth(workspaces, 1).id },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Search titles" }), { target: { value: "  beacon " } });

    await expect.poll(() => api.called(LIST).at(-1)?.query.get("q")).toBe("beacon");
    const last = nth(api.called(LIST), -1).query;
    expect(last.get("status")).toBe("closed");
    expect(last.get("workspace_id")).toBe(nth(workspaces, 1).id);
  });

  it("asks for any status without a status filter", async () => {
    const api = open();
    await screen.findByRole("link", { name: new RegExp(escapeRx(withHypothesis.title)) });

    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "" } });

    await expect.poll(() => api.called(LIST)).toHaveLength(2);
    expect(nth(api.called(LIST), 1).query.has("status")).toBe(false);
  });

  it("shows a spinner while the boards load", async () => {
    open(never);

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("says no investigations match an empty result", async () => {
    open([]);

    expect(await screen.findByText("No investigations match")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows a load error with a retry when the boards fail to load", async () => {
    const api = open(reply(500, { detail: "Server error" }));

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the investigations");
    expect(error).toHaveTextContent("Server error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called(LIST)).toHaveLength(2);
  });

  it("shows a load error in place of the workspace filter when the workspaces fail to load", async () => {
    mockApi({ ...lookups, "GET /workspaces": reply(500, { detail: "Server error" }), [LIST]: boards });
    renderPage(<Investigations />, { me: lead, path: "/investigations" });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent(`Could not load the ${lead.org.labels.workspaces.toLowerCase()}`);
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByRole("combobox", { name: "Workspace" })).not.toBeInTheDocument();
  });

  it("loads the workspace filter again on Try again", async () => {
    const api = mockApi({ ...lookups, "GET /workspaces": failOnce(workspaces), [LIST]: boards });
    renderPage(<Investigations />, { me: lead, path: "/investigations" });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    const filter = await screen.findByRole("combobox", { name: "Workspace" });
    expect(within(filter).getByRole("option", { name: nth(workspaces, 1).name })).toBeInTheDocument();
    expect(api.called("GET /workspaces")).toHaveLength(2);
  });
});
