import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { mockApi, renderPage, reply } from "../../test/render";
import { ObservableModal } from "./ObservableModal";
import observable from "../../test/fixtures/api/intel-observable.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import ttpSample from "../../test/fixtures/api/investigation-ttp-reports.json";
import obsSample from "../../test/fixtures/api/investigation-observables.json";
import workspaces from "../../test/fixtures/api/workspaces.json";
import type { InvestigationObservable, Me, TTPReportRow } from "@shared/types";

const me = meIntelLead as unknown as Me;
const ttpRows = ttpSample as unknown as TTPReportRow[];
const boardObservables = obsSample as unknown as InvestigationObservable[];

describe("Observable dialog", () => {
  it("names the deciding cell with the organization's label (defect 60)", async () => {
    expect(observable.ioc_by_role).toBe("intel");
    const relabeled: Me = { ...me, org: { ...me.org, labels: { ...me.org.labels, intel_cell: "Threat desk" } } };
    mockApi({ "GET /observables/:id": observable });
    renderPage(<ObservableModal id={observable.id} onClose={vi.fn()} />, { me: relabeled, path: "/" });
    expect(await screen.findByText("decided by the Threat desk")).toBeInTheDocument();
    expect(screen.queryByText(/Intel cell/)).not.toBeInTheDocument();
  });

  it("shows a load error with a retry when the observable fails to load", async () => {
    mockApi({ "GET /observables/:id": reply(500, { detail: "Server error" }) });
    renderPage(<ObservableModal id="obs_x" onClose={vi.fn()} />, { me, path: "/" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the observable");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Observable dialog: where it is seen", () => {
  const report = ttpRows.find((t) => t.status === "intel_review")!;
  const board = observable.investigations[0]!;
  const workspaceName = workspaces[0]!.name;
  /** A host the observable names, and two observables it relates to, from the recorded board. */
  const host = boardObservables.find((o) => o.system)!;
  const [resolved, parent] = boardObservables.filter((o) => o.observable_id !== host.observable_id);
  const related = (o: InvestigationObservable) => ({ id: o.observable_id, type: o.type, value: o.value });
  const seen = {
    ...observable,
    common: true,
    system: { ...host.system!, band: "blue" },
    relations: [
      { id: 1, verb: "resolves_to", direction: "out", other: related(resolved!), evidence_ids: [], note: "" },
      { id: 2, verb: "parent_of", direction: "in", other: related(parent!), evidence_ids: [], note: "" },
    ],
    investigations: [board, { ...board, id: `${board.id}_mentioned`, number: board.number + 1, confirmed: false }],
    ttp_reports: [report],
  };

  function openSeen(o: unknown, onClose = vi.fn(), wsName: string | null = null) {
    const api = mockApi({ "GET /observables/:id": o, "POST /observables/:id/ioc": o });
    renderPage(<ObservableModal id={observable.id} onClose={onClose} workspaceName={wsName} />, { me, path: "/" });
    return api;
  }

  it("shows a spinner while the observable loads", async () => {
    openSeen(() => new Promise(() => undefined));

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("shows the system it names, its relations both ways, the common flag and the workspace", async () => {
    openSeen(seen, vi.fn(), workspaceName);

    expect(await screen.findByText("Names system")).toBeInTheDocument();
    expect(screen.getByText(host.system!.label)).toBeInTheDocument();
    expect(screen.getByText("resolves to")).toBeInTheDocument();
    expect(screen.getByText(resolved!.value)).toBeInTheDocument();
    expect(screen.getByText("is the parent of it")).toBeInTheDocument();
    expect(screen.getByText(parent!.value)).toBeInTheDocument();
    expect(screen.getByText("common")).toBeInTheDocument();
    expect(screen.getByText(`· ${workspaceName}`)).toBeInTheDocument();
    expect(screen.getByText(observable.ioc_note)).toBeInTheDocument();
  });

  it("lists the boards it is tagged or mentioned on and the reports citing it; a link closes the dialog", async () => {
    const onClose = vi.fn();
    openSeen(seen, onClose);

    expect(await screen.findByText(`Investigations (${seen.investigations.length})`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `#${board.number} ${board.title}` })).toHaveAttribute(
      "href",
      `/b/${board.id}`,
    );
    expect(screen.getByText("· tagged")).toBeInTheDocument();
    expect(screen.getByText("· mentioned only")).toBeInTheDocument();
    expect(screen.getByText(`TTP reports (${seen.ttp_reports.length})`)).toBeInTheDocument();
    expect(screen.getByText(report.key)).toBeInTheDocument();
    expect(screen.getByText(report.status.replace("_", " "))).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: report.title }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says when it is on no board and no report cites it, and when the team decided it", async () => {
    openSeen({ ...observable, investigations: [], ttp_reports: [], ioc_by_role: "team", ioc_note: "" });

    expect(await screen.findByText("Not on any investigation.")).toBeInTheDocument();
    expect(screen.getByText("No TTP report cites it.")).toBeInTheDocument();
    expect(screen.getByText("decided by the team")).toBeInTheDocument();
    expect(screen.queryByText("Names system")).not.toBeInTheDocument();
    expect(screen.queryByText("common")).not.toBeInTheDocument();
  });

  it("names no decider while nobody has decided", async () => {
    openSeen({ ...observable, ioc: "unassessed", ioc_by_role: null, ioc_note: "" });

    await screen.findByText("IOC decision");
    expect(screen.queryByText(/^decided by/)).not.toBeInTheDocument();
  });

  it("reloads the observable after an IOC decision", async () => {
    const api = openSeen(observable);

    fireEvent.click(await screen.findByRole("button", { name: "Clear" }));

    await expect.poll(() => api.called(`POST /observables/${observable.id}/ioc`)).toHaveLength(1);
    expect(api.called(`POST /observables/${observable.id}/ioc`)[0]?.body).toEqual({ action: "unassessed" });
    await expect.poll(() => api.called(`GET /observables/${observable.id}`).length).toBeGreaterThan(1);
  });
});
