import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi } from "../../../test/render";
import { readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import ttpRows from "../../../test/fixtures/api/investigation-ttp-reports.json";
import type { BoardHeader, Card, TTPReportRow, TTPStatus } from "@shared/types";
import { NextSteps } from "./NextSteps";

const rows = ttpRows as unknown as TTPReportRow[];
const recordedCards = cards as unknown as Card[];

/** The recorded board, with the strip on, and the changes given. */
function boardWith(o: Partial<BoardHeader> = {}, inv: Partial<BoardHeader["investigation"]> = {}): BoardHeader {
  return {
    ...recordedBoard,
    settings: { ...recordedBoard.settings, next_steps: true },
    ...o,
    investigation: { ...recordedBoard.investigation, ...inv },
  };
}

/** What is on the board: the recorded board's by default. */
interface Work {
  cards?: unknown;
  events?: unknown;
  evidence?: unknown;
  observables?: unknown;
  reports?: unknown;
}

const NOTHING: Work = { cards: [], events: [], evidence: [], observables: [], reports: [] };

function report(status: TTPStatus): TTPReportRow {
  const base = rows[0];
  if (!base) throw new Error("The recorded board has no TTP report");
  return {
    ...base,
    id: "ttp_next",
    key: "BLUE1-T9",
    status,
    blocking_gaps: 0,
    completeness: { required_met: 6, required_total: 9, recommended_met: 0, recommended_total: 2, percent: 66 },
  };
}

function renderStrip(o: { board?: BoardHeader; work?: Work; perms?: BoardHeader["permissions"] } = {}) {
  const w = o.work ?? {};
  const b = o.board ?? boardWith();
  const api = mockApi({
    "GET /investigations/:id/events": w.events ?? events,
    "GET /investigations/:id/evidence": w.evidence ?? evidence,
    "GET /investigations/:id/observables": w.observables ?? observables,
    "GET /investigations/:id/ttp-reports": w.reports ?? ttpRows,
  });
  const onModal = vi.fn();
  const onHypothesis = vi.fn();
  const shown = (w.cards ?? cards) as Card[];
  const out = renderInBoard(<NextSteps b={b} cards={shown} onModal={onModal} onHypothesis={onHypothesis} />, {
    board: b,
    perms: o.perms ?? b.permissions,
  });
  return { ...out, api, onModal, onHypothesis };
}

const strip = (): Promise<HTMLElement> => screen.findByRole("region", { name: "What's next" });

async function currentStep(): Promise<string> {
  const step = (await strip()).querySelector('[aria-current="step"]');
  return step?.textContent ?? "";
}

describe("What's next: the step and its action for each board state", () => {
  it("starts an empty board at Collect, with Add findings and a nudge to set the hypothesis", async () => {
    const { onModal, onHypothesis } = renderStrip({ board: boardWith({ hypothesis: null }), work: NOTHING });

    expect(await currentStep()).toBe("Collect (next)");
    await userEvent.click(screen.getByRole("button", { name: "Add findings" }));
    await userEvent.click(screen.getByRole("button", { name: "Set your hypothesis" }));

    expect(onModal).toHaveBeenCalledWith({ t: "findings" });
    expect(onHypothesis).toHaveBeenCalledOnce();
  });

  it("reminds the team of the values on its cards that aren't tagged", async () => {
    const chip = { type: "ip", subtype: null, start: 0, end: 8, source: "auto", observable_id: null, ioc: null };
    const untagged = recordedCards.slice(0, 1).map((c) => ({
      ...c,
      chips: [
        { ...chip, value: "10.9.8.7", confirmed: false },
        { ...chip, value: "10.9.8.6", confirmed: false },
      ],
    }));
    renderStrip({ work: { ...NOTHING, evidence, cards: untagged } });

    expect(await currentStep()).toBe("Tag (next)");
    expect(screen.getByText("2 values on your cards aren't tagged. Select one in a card to tag it.")).toBeVisible();
  });

  it("offers Make events, through the card chooser, and Add an event once values are tagged", async () => {
    const { onModal, ctx } = renderStrip({ work: { ...NOTHING, evidence, observables } });

    expect(await currentStep()).toBe("Timeline (next)");
    await userEvent.click(screen.getByRole("button", { name: "Make events" }));
    await userEvent.click(screen.getByRole("button", { name: "Add an event" }));

    expect(onModal).toHaveBeenCalledWith({ t: "chooseCard" });
    expect(ctx.openEvent).toHaveBeenCalledOnce();
  });

  it("offers Report a technique once there are events", async () => {
    const { ctx } = renderStrip({ work: { ...NOTHING, evidence, observables, events } });

    expect(await currentStep()).toBe("Report (next)");
    await userEvent.click(screen.getByRole("button", { name: "Report a technique" }));

    expect(ctx.reportAsTtp).toHaveBeenCalledOnce();
  });

  it("opens a draft with the things left on it", async () => {
    const { ctx } = renderStrip({ work: { ...NOTHING, evidence, observables, events, reports: [report("draft")] } });

    expect(await currentStep()).toBe("Submit (next)");
    await userEvent.click(screen.getByRole("button", { name: "Finish BLUE1-T9: 3 things left" }));

    expect(ctx.openTtp).toHaveBeenCalledWith("ttp_next");
  });

  it("asks the team to answer a returned report, naming the Intel cell as the organization does", async () => {
    const b = boardWith({ labels: { ...recordedBoard.labels, intel_cell: "Fusion cell" } });
    const { ctx } = renderStrip({ board: b, work: { reports: [report("returned")] } });

    await userEvent.click(
      await screen.findByRole("button", { name: "Answer the Fusion cell's questions on BLUE1-T9" }),
    );

    expect(screen.getByText("The Fusion cell returned BLUE1-T9 with questions.")).toBeVisible();
    expect(ctx.openTtp).toHaveBeenCalledWith("ttp_next");
  });

  it("says every step is done on the recorded board, with no action to take", async () => {
    renderStrip();

    expect(await screen.findByText(/Every step is done/)).toBeVisible();
    expect(within(await strip()).queryAllByRole("button")).toHaveLength(1); // the toggle
    expect(
      within(await strip())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Collect (done)", "Tag (done)", "Timeline (done)", "Report (done)", "Submit (done)"]);
  });

  it("asks for the summary for Management, by the organization's name, once a report is with them", async () => {
    const b = boardWith(
      { labels: { ...recordedBoard.labels, management: "Incident Command" } },
      { management_summary: "" },
    );
    const { ctx } = renderStrip({ board: b });

    await userEvent.click(await screen.findByRole("button", { name: "Write the summary for Incident Command" }));

    expect(ctx.setTab).toHaveBeenCalledWith("summary");
  });
});

describe("What's next: who sees it", () => {
  // A hidden strip loads nothing, so it can't appear later either.
  it("is hidden when the organization turns it off", () => {
    const { api } = renderStrip({ board: boardWith({ settings: { ...recordedBoard.settings, next_steps: false } }) });

    expect(screen.queryByRole("region", { name: "What's next" })).not.toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });

  it("is hidden from a reader outside the team", () => {
    const { api } = renderStrip({ perms: readerPerms(), board: boardWith({ permissions: readerPerms() }) });

    expect(screen.queryByRole("region", { name: "What's next" })).not.toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });

  it("is hidden on a closed board", () => {
    const { api } = renderStrip({ board: boardWith({}, { raw_status: "closed" }) });

    expect(screen.queryByRole("region", { name: "What's next" })).not.toBeInTheDocument();
    expect(api.calls).toEqual([]);
  });

  it("shows on a draft board", async () => {
    renderStrip({ board: boardWith({}, { raw_status: "draft" }) });

    expect(await strip()).toBeVisible();
  });
});

describe("What's next: collapsing and the keyboard", () => {
  it("collapses to one line saying where the board is, and remembers it", async () => {
    renderStrip({ work: { ...NOTHING, evidence, observables } });
    const toggle = await screen.findByRole("button", { name: /What's next/ });

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("What's next: Timeline (step 3 of 5)");
    expect(screen.queryByRole("button", { name: "Make events" })).not.toBeInTheDocument();
    expect(localStorage.getItem("bluemeld.board.nextSteps")).toBe("collapsed");
  });

  it("opens collapsed when this browser collapsed it, and opens again on a click", async () => {
    localStorage.setItem("bluemeld.board.nextSteps", "collapsed");
    renderStrip({ work: NOTHING });
    const toggle = await screen.findByRole("button", { name: /What's next/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Add findings" })).toBeVisible();
    expect(localStorage.getItem("bluemeld.board.nextSteps")).toBe("open");
  });

  it("works from the keyboard: Tab reaches the toggle and the action, Enter and Space use them", async () => {
    const { onModal } = renderStrip({ work: NOTHING, board: boardWith() });
    const toggle = await screen.findByRole("button", { name: /What's next/ });

    await userEvent.tab();
    expect(toggle).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "evidence" })).toHaveFocus(); // the reason's glossary term
    expect(screen.getByRole("tooltip")).toHaveTextContent("A file or text kept exactly as it arrived");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Add findings" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    expect(onModal).toHaveBeenCalledWith({ t: "findings" });
  });
});
