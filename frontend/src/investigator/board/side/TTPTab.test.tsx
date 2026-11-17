import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, reply } from "../../../test/render";
import { TTPTab } from "./TTPTab";
import { closedPerms, readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import rows from "../../../test/fixtures/api/investigation-ttp-reports.json";
import type { ApiCall } from "../../../test/render";

const withdrawn = {
  ...rows[0],
  id: "ttp_withdrawn",
  key: "BLUE1-T98",
  title: "Duplicate of the beacon report",
  status: "withdrawn",
  status_label: { code: "withdrawn", label: "Withdrawn", stage: null },
};

describe("TTP reports tab", () => {
  it("keeps withdrawn reports in a collapsed group a lead can open (defect 69)", async () => {
    mockApi({
      "GET /investigations/:id/ttp-reports": (c: ApiCall) =>
        c.query.get("include_withdrawn") === "true" ? [...rows, withdrawn] : rows,
    });
    const { ctx } = renderInBoard(<TTPTab />);
    const group = await screen.findByRole("button", { name: "Withdrawn (1)" });
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(withdrawn.title)).not.toBeInTheDocument();
    for (const r of rows) expect(screen.getByText(r.key)).toBeInTheDocument();
    fireEvent.click(group);
    fireEvent.click(screen.getByText(withdrawn.title));
    expect(ctx.openTtp).toHaveBeenCalledWith("ttp_withdrawn");
  });

  it("shows no withdrawn group when there is none", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": rows });
    renderInBoard(<TTPTab />);
    await screen.findByText(nth(rows, 0).key);
    expect(screen.queryByRole("button", { name: /^Withdrawn/ })).not.toBeInTheDocument();
  });

  it("says the withdrawn reports failed to load, below the reports, instead of hiding them", async () => {
    mockApi({
      "GET /investigations/:id/ttp-reports": (c: ApiCall) =>
        c.query.get("include_withdrawn") === "true" ? reply(500, { detail: "Database is down" }) : rows,
    });
    renderInBoard(<TTPTab />);

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the withdrawn TTP reports");
    expect(error).toHaveTextContent("Database is down");
    for (const r of rows) expect(screen.getByText(r.key)).toBeInTheDocument();
  });

  it("loads the withdrawn reports again on Try again", async () => {
    const withWithdrawn = failOnce([...rows, withdrawn]);
    const api = mockApi({
      "GET /investigations/:id/ttp-reports": (c: ApiCall, params: Record<string, string>) =>
        c.query.get("include_withdrawn") === "true" ? withWithdrawn(c, params) : rows,
    });
    renderInBoard(<TTPTab />);
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "Withdrawn (1)" })).toBeInTheDocument();
    const calls = api.called(`GET /investigations/${recordedBoard.investigation.id}/ttp-reports`);
    expect(calls.filter((c) => c.query.get("include_withdrawn") === "true")).toHaveLength(2);
  });

  it("shows a load error instead of 'No TTP reports yet' (defect 53)", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": reply(500, { detail: "Database is down" }) });
    renderInBoard(<TTPTab />);
    expect(await screen.findByText("Could not load the TTP reports")).toBeInTheDocument();
    expect(screen.queryByText("No TTP reports yet")).not.toBeInTheDocument();
  });
});

const noReports = {
  ...recordedBoard,
  ttp_counts: { ...recordedBoard.ttp_counts, total: 0, accepted: 0, under_review: 0, draft: 0, returned: 0 },
};
const gappyDraft = { ...nth(rows, 0), id: "ttp_gappy", key: "BLUE1-T97", status: "draft", blocking_gaps: 2 };

describe("TTP reports tab: states and counts", () => {
  it("shows a spinner while the reports load", () => {
    mockApi({ "GET /investigations/:id/ttp-reports": rows });
    renderInBoard(<TTPTab />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("explains what a TTP report is and how to report a technique when there are none", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": [] });
    renderInBoard(<TTPTab />, { board: noReports });

    const empty = (await screen.findByText("No TTP reports yet")).closest<HTMLElement>(".empty")!;
    expect(empty).toHaveTextContent("TTP report: a report of one technique the attacker used, once");
    expect(empty).toHaveTextContent("then Report a technique. The report fills itself from what you selected.");
    expect(document.querySelector(".pane-toolbar")).toHaveTextContent("One report per technique occurrence.");
    expect(screen.getByRole("button", { name: "technique" })).toHaveClass("term");
  });

  it("offers Report a technique to the team when there are no reports", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": [] });
    const { ctx } = renderInBoard(<TTPTab />, { board: noReports });

    await userEvent.click(await screen.findByRole("button", { name: "Report a technique ⇧T" }));

    expect(ctx.reportAsTtp).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["on a closed board", closedPerms()],
    ["to a reader outside the team", readerPerms()],
    ["to a team that may not report TTPs", { ...recordedBoard.permissions, can_report_ttp: false }],
  ])("offers no Report a technique %s", async (_who, perms) => {
    mockApi({ "GET /investigations/:id/ttp-reports": [] });
    renderInBoard(<TTPTab />, { board: noReports, perms });

    await screen.findByText("No TTP reports yet");

    expect(screen.queryByRole("button", { name: /Report a technique/ })).not.toBeInTheDocument();
  });

  it("counts the reports by state", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": rows });
    renderInBoard(<TTPTab />);

    const c = recordedBoard.ttp_counts;
    expect(
      await screen.findByText(`${c.total} reports · ${c.under_review} in review · ${c.accepted} accepted`),
    ).toBeInTheDocument();
  });

  it("counts the blocking gaps of a report that is the team's to fill", async () => {
    mockApi({
      "GET /investigations/:id/ttp-reports": [
        gappyDraft,
        { ...gappyDraft, id: "ttp_done", key: "BLUE1-T96", status: "accepted" },
      ],
    });
    renderInBoard(<TTPTab />);

    expect(await screen.findAllByText("2 gaps")).toHaveLength(1);
  });

  it("lets the team start a TTP report", () => {
    mockApi({ "GET /investigations/:id/ttp-reports": rows });
    const { ctx } = renderInBoard(<TTPTab />);

    fireEvent.click(screen.getByRole("button", { name: /^New TTP report/ }));

    expect(ctx.reportAsTtp).toHaveBeenCalledTimes(1);
  });

  it("offers no New TTP report on a closed board", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": rows });
    renderInBoard(<TTPTab />, { perms: closedPerms() });

    await screen.findByText(nth(rows, 0).key);

    expect(screen.queryByRole("button", { name: /^New TTP report/ })).not.toBeInTheDocument();
  });

  it("marks the report open in the drawer", async () => {
    mockApi({ "GET /investigations/:id/ttp-reports": rows });
    renderInBoard(<TTPTab />, { ttpId: nth(rows, 1).id });

    const open = (await screen.findByText(nth(rows, 1).key)).closest("button");

    expect(open).toHaveClass("active");
  });
});
