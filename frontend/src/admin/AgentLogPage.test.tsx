import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { AgentLogPage } from "./AgentLogPage";
import board from "../test/fixtures/api/investigation.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { AgentLogRow } from "./data";
import { findToast } from "./adminTestKit";

const me = meAdmin as unknown as Me;
// The recorded demo has no agent exchanges (the model policy is off), so these follow the API's shape.
const coached: AgentLogRow = {
  id: 3,
  agent: "coach",
  trigger: "card_posted",
  mode: "training",
  model: "claude-haiku",
  prompt_hash: "9f2c1ab0",
  status: "redacted",
  guard_hits: [
    { rule: "technique_name", detail: "training mode", match: "T1059" },
    { rule: "query_syntax", match: "index=*" },
  ],
  regenerations: 1,
  error: null,
  investigation_id: board.investigation.id,
  workspace_name: null,
  created_at: "2026-10-01T09:30:00Z",
  response: "What did the process tree show just before the beacon?",
};
const failed: AgentLogRow = {
  ...coached,
  id: 2,
  agent: "map",
  trigger: "upload",
  mode: null,
  model: null,
  prompt_hash: "77aa01ef",
  status: "error",
  guard_hits: [],
  regenerations: 0,
  error: "The model endpoint timed out",
  investigation_id: null,
  response: "",
};
const oneHit: AgentLogRow = {
  ...coached,
  id: 1,
  agent: "campaign",
  status: "ok",
  guard_hits: [{ rule: "tlp", match: "TLP:RED" }],
  regenerations: 0,
};

/** The agent log page over `answer` (the rows, an error, or a handler). */
function renderLog(answer: unknown = [coached, failed, oneHit]) {
  const api = mockApi({ "GET /admin/agent-log": answer });
  renderPage(<AgentLogPage />, { me, path: "/agents" });
  return api;
}

/** The table row of an exchange, by its agent. */
async function rowOf(agent: string): Promise<HTMLElement> {
  return (await screen.findByRole("cell", { name: agent })).closest("tr")!;
}

describe("Admin Agent log", () => {
  it("filters by the agents that write to the log (regression: 'Layout assist' never matched, campaign drafts had no filter)", async () => {
    const api = mockApi({ "GET /admin/agent-log": [] });
    renderPage(<AgentLogPage />, { me, path: "/agents" });
    const select = screen.getByRole("combobox", { name: "Agent" });
    expect([...(select as HTMLSelectElement).options].map((o) => [o.value, o.text])).toEqual([
      ["", "All agents"],
      ["coach", "Coach"],
      ["map", "Map agent"],
      ["campaign", "Campaign drafts"],
    ]);
    await userEvent.selectOptions(select, "campaign");
    await waitFor(() =>
      expect(api.called("GET /admin/agent-log").some((c) => c.query.get("agent") === "campaign")).toBe(true),
    );
    expect(await screen.findByText("No agent exchanges yet")).toBeInTheDocument();
  });

  it("shows a load error instead of an endless spinner", async () => {
    mockApi({ "GET /admin/agent-log": reply(500, { detail: "Database unavailable" }) });
    renderPage(<AgentLogPage />, { me, path: "/agents" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the agent log");
  });

  it("loads the log again from the load error's Try again", async () => {
    let calls = 0;
    renderLog(() => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : [coached]));
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await rowOf("coach")).toBeInTheDocument();
  });

  it("shows a spinner while the log loads, and asks for the newest 300 exchanges of every agent", async () => {
    const api = renderLog();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    await rowOf("coach");
    expect(Object.fromEntries(nth(api.called("GET /admin/agent-log"), 0).query)).toEqual({ limit: "300" });
  });

  it("summarises each exchange's mode, model, status, guard hits and investigation", async () => {
    renderLog();
    const coach = await rowOf("coach");
    expect(within(coach).getByText("redacted")).toBeInTheDocument();
    expect(within(coach).getByText("2 hits, 1 regen")).toBeInTheDocument();
    expect(within(coach).getByText(board.investigation.id)).toBeInTheDocument();
    const map = await rowOf("map");
    expect(within(map).getByText("error")).toBeInTheDocument();
    expect(within(map).getAllByText("—")).toHaveLength(4);
    expect(within(await rowOf("campaign")).getByText("1 hit")).toBeInTheDocument();
  });

  it("regression: names the team of an exchange on a team's plan, which has no investigation", async () => {
    renderLog([{ ...coached, trigger: "plan_ask", investigation_id: null, workspace_name: "Blue team 1" }]);
    const plan = await rowOf("coach");
    expect(within(plan).getByText("Plan · Blue team 1")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Where" })).toBeInTheDocument();
  });

  it("opens an exchange to show its prompt hash, guard hits and response, and closes it", async () => {
    renderLog();
    await userEvent.click(await rowOf("coach"));
    expect(screen.getByText(coached.prompt_hash)).toBeInTheDocument();
    expect(screen.getByText("technique_name (training mode): T1059")).toBeInTheDocument();
    expect(screen.getByText("query_syntax: index=*")).toBeInTheDocument();
    expect(screen.getByText(coached.response)).toBeInTheDocument();
    await userEvent.click(await rowOf("coach"));
    expect(screen.queryByText(coached.prompt_hash)).not.toBeInTheDocument();
  });

  it("shows a failed exchange's error, without an empty response", async () => {
    renderLog();
    await userEvent.click(await rowOf("map"));
    expect(screen.getByText(failed.error!)).toBeInTheDocument();
    expect(screen.queryByText("Response")).not.toBeInTheDocument();
    expect(screen.queryByText("Guard hits", { selector: ".section-title" })).not.toBeInTheDocument();
  });

  it("reloads the log from Refresh", async () => {
    const api = renderLog();
    await rowOf("coach");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.called("GET /admin/agent-log")).toHaveLength(2));
  });

  it("keeps the exchanges and says why when a refresh fails", async () => {
    let calls = 0;
    renderLog(() => (++calls === 1 ? [coached] : reply(503, { detail: "The log is being rotated" })));
    await rowOf("coach");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await findToast("The log is being rotated")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "coach" })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });
});

describe("Admin Agent log: the agent picked last", () => {
  it("regression: shows the chosen agent's exchanges when an earlier answer arrives last", async () => {
    let answerAll: (rows: unknown) => void = () => undefined;
    mockApi({
      "GET /admin/agent-log": (call: { query: URLSearchParams }) =>
        call.query.get("agent") === "coach" ? [coached] : new Promise((resolve) => (answerAll = resolve)),
    });
    renderPage(<AgentLogPage />, { me, path: "/agents" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Agent" }), "coach");
    await rowOf("coach");

    answerAll([coached, failed, oneHit]); // the unfiltered request, sent first, answers last
    await new Promise((r) => setTimeout(r, 50));

    expect(screen.getByRole("combobox", { name: "Agent" })).toHaveValue("coach");
    expect(screen.queryByRole("cell", { name: "map" })).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "campaign" })).not.toBeInTheDocument();
  });
});
