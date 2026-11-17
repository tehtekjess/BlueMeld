import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, reply } from "../../../test/render";
import { SystemsTab } from "./SystemsTab";
import { closedPerms, fakePanel, recordedBoard, renderInBoard, withPanel } from "../boardTestKit";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import ttpRows from "../../../test/fixtures/api/investigation-ttp-reports.json";
import ttpReport from "../../../test/fixtures/api/ttp-report.json";

const routed = recordedEvents.find((e) => e.source && e.target)!;
const naming = observables.find((o) => o.system)!;
const reportRow = { ...nth(ttpRows, 0), id: ttpReport.id, key: ttpReport.key };
const reportSystem = nth(ttpReport.systems, 0);

function routes(o: { events?: unknown; observables?: unknown; reports?: unknown; report?: unknown } = {}) {
  return mockApi({
    "GET /investigations/:id/events": o.events ?? [routed],
    "GET /investigations/:id/observables": o.observables ?? [naming],
    "GET /investigations/:id/ttp-reports": o.reports ?? [reportRow],
    "GET /ttp-reports/:id": o.report ?? ttpReport,
    "GET /workspaces/:ws/systems": systems,
  });
}

function renderTab(o: Parameters<typeof renderInBoard>[1] = {}) {
  const panel = fakePanel();
  return { ...renderInBoard(withPanel(<SystemsTab />, panel), o), panel };
}

describe("Systems tab", () => {
  it("shows a spinner while the events and observables load", () => {
    routes();
    renderTab();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it.each([
    ["events", { events: reply(500, { detail: "Database is down" }) }],
    ["observables", { observables: reply(500, { detail: "Database is down" }) }],
  ])("shows a load error when the %s fail, and Try again reloads", async (_what, failing) => {
    routes(failing);
    renderTab();
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the systems");
    expect(screen.queryByText("No systems yet")).not.toBeInTheDocument();
    routes();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: new RegExp(`^${routed.target.label}`) })).toBeInTheDocument();
  });

  it.each([
    ["TTP reports", { reports: reply(500, { detail: "Database is down" }) }],
    ["a TTP report", { report: reply(500, { detail: "Database is down" }) }],
  ])("says the systems failed to load, not that there are none, when the %s fail", async (_what, failing) => {
    routes({ events: [], observables: [], ...failing });
    renderTab();

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the systems");
    expect(error).toHaveTextContent("Database is down");
    expect(screen.queryByText("No systems yet")).not.toBeInTheDocument();
  });

  it("loads the TTP reports again on Try again, with their systems", async () => {
    const api = routes({ reports: failOnce([reportRow]) });
    renderTab();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(ttpReport.key)).toBeInTheDocument();
    expect(api.called(`GET /investigations/${recordedBoard.investigation.id}/ttp-reports`)).toHaveLength(2);
  });

  it("loads a failed TTP report again on Try again", async () => {
    const api = routes({ report: failOnce(ttpReport) });
    renderTab();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(ttpReport.key)).toBeInTheDocument();
    expect(api.called(`GET /ttp-reports/${ttpReport.id}`)).toHaveLength(2);
  });

  it("says what a system is and how systems get here when the board touches none", async () => {
    routes({ events: [], observables: [], reports: [] });
    renderTab();

    const empty = (await screen.findByText("No systems yet")).closest<HTMLElement>(".empty")!;
    expect(empty).toHaveTextContent("System: a machine or service on a network");
    expect(empty).toHaveTextContent("The systems your team already knows are on the Environment page.");
    expect(within(empty).getByRole("button", { name: "System" })).toHaveClass("term");
  });

  it("links the team to the Environment page when the board touches no system", async () => {
    routes({ events: [], observables: [], reports: [] });
    renderTab();

    const link = await screen.findByRole("link", { name: "Open the Environment page" });
    await userEvent.click(link);

    expect(link).toHaveAttribute("href", `/w/${recordedBoard.investigation.workspace_id}/environment`);
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("offers no Environment link to a reader outside the team", async () => {
    routes({ events: [], observables: [], reports: [] });
    renderTab({ perms: { ...closedPerms(), team: false, intel: true } });

    await screen.findByText("No systems yet");

    expect(screen.queryByRole("link", { name: "Open the Environment page" })).not.toBeInTheDocument();
  });

  it("explains what a system is in the hint line", async () => {
    routes();
    renderTab();

    await userEvent.click(screen.getByRole("button", { name: "system" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent("A machine or service on a network");
  });

  it("lists the systems the board touches, the busiest first, with how it touches each", async () => {
    routes();
    renderTab();

    await screen.findByText(ttpReport.key);

    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringMatching(new RegExp(`^${routed.source!.label}.*1 event$`)),
      expect.stringMatching(new RegExp(`^${routed.target.label}.*1 event$`)),
      expect.stringMatching(new RegExp(`^${reportSystem.label}.*${ttpReport.key}$`)),
      expect.stringMatching(new RegExp(`^${naming.system!.label}.*1 identifier$`)),
    ]);
  });

  it("opens a system's hub from its row", async () => {
    routes();
    const { panel } = renderTab();

    await userEvent.click(await screen.findByRole("button", { name: new RegExp(`^${naming.system!.label}`) }));

    expect(panel.open).toHaveBeenCalledWith(naming.system!.id);
  });

  it("lets the team add a system", async () => {
    routes();
    const { panel } = renderTab();

    await userEvent.click(screen.getByRole("button", { name: "Add system" }));

    expect(panel.create).toHaveBeenCalledWith();
  });

  it("offers no Add system on a closed board", async () => {
    routes();
    renderTab({ perms: closedPerms() });

    await screen.findByText(ttpReport.key);

    expect(screen.queryByRole("button", { name: "Add system" })).not.toBeInTheDocument();
  });
});

describe("Systems tab while the TTP reports load", () => {
  /** How long to watch for the empty text appearing too early. */
  const WATCH_MS = 300;
  const never = () => new Promise(() => undefined);

  it.each([
    ["the list of TTP reports", { reports: never }],
    ["a TTP report", { report: never }],
  ])("shows a spinner, not 'No systems yet', while %s loads (regression: the empty text showed)", async (_what, o) => {
    routes({ events: [], observables: [], ...o });
    renderTab();

    await expect(screen.findByText("No systems yet", undefined, { timeout: WATCH_MS })).rejects.toThrow();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});
