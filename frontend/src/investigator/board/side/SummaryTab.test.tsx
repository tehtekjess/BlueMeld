import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { held } from "../../../test/held";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { SummaryTab } from "./SummaryTab";
import { closedPerms, readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import hypotheses from "../../../test/fixtures/api/investigation-hypotheses.json";
import actionRequests from "../../../test/fixtures/api/investigation-action-requests.json";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import type { BoardHeader, Card } from "@shared/types";

const inv = recordedBoard.investigation;
const coachOn: BoardHeader = { ...recordedBoard, coach: { ...recordedBoard.coach, enabled: true, paused: false } };
const unwritten: BoardHeader = { ...recordedBoard, investigation: { ...inv, assessment: "", summary: "" } };

function routes(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/hypotheses": hypotheses,
    "GET /investigations/:id/assistance-requests": [],
    "GET /investigations/:id/action-requests": actionRequests,
    "GET /investigations/:id/remediations": [],
    "PATCH /investigations/:id": recordedBoard,
    ...extra,
  });
}

function renderTab(o: Parameters<typeof renderInBoard>[1] = {}) {
  const props = {
    onHypothesis: vi.fn(),
    onLink: vi.fn(),
    onAction: vi.fn(),
    onResubmit: vi.fn(),
    onGold: vi.fn(),
    onCheck: vi.fn(),
    cards: { data: cards as unknown as Card[], isError: false, isLoading: false, error: null, refetch: vi.fn() },
  };
  return { ...renderInBoard(<SummaryTab {...props} />, o), props };
}

describe("Summary tab: the investigation's own texts", () => {
  it("saves the team's edit of the summary to the investigation when the field loses focus", async () => {
    const api = routes();
    const { ctx } = renderTab();
    const box = screen.getByRole("textbox", { name: "summary" });

    await userEvent.clear(box);
    await userEvent.type(box, "Phishing on WKS-FIN-07");
    await userEvent.tab();

    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
        { summary: "Phishing on WKS-FIN-07" },
      ]),
    );
    expect(ctx.changed).toHaveBeenCalled();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("saves the management summary and the assessment to their own fields", async () => {
    const api = routes();
    renderTab();

    await userEvent.type(screen.getByRole("textbox", { name: "management summary" }), " Contained.");
    await userEvent.type(screen.getByRole("textbox", { name: "assessment" }), " Confirmed.");
    await userEvent.tab();

    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
        { management_summary: `${inv.management_summary} Contained.` },
        { assessment: `${inv.assessment} Confirmed.` },
      ]),
    );
  });

  it("toasts a refused save and does not claim it saved", async () => {
    routes({ "PATCH /investigations/:id": reply(409, { detail: "The board is closed" }) });
    renderTab();

    await userEvent.type(screen.getByRole("textbox", { name: "summary" }), "!");
    await userEvent.tab();

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });

  it("shows readers of a closed board the texts, with no fields to edit", async () => {
    routes();
    renderTab({ perms: closedPerms() });

    expect(await screen.findByText(inv.summary)).toBeInTheDocument();
    expect(screen.getByText(inv.management_summary)).toBeInTheDocument();
    expect(screen.getByText(inv.assessment)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows readers what belongs in a text that is not written yet", () => {
    routes();
    renderTab({ board: unwritten, perms: closedPerms() });

    expect(
      screen.getByText("Two to five sentences: what was observed, on what, when, and what it appears to be."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("What the adversary is doing and why you believe it; what would change your mind."),
    ).toBeInTheDocument();
  });

  it("names the management summary after the organization's label", () => {
    routes();
    renderTab({ board: { ...recordedBoard, labels: { ...recordedBoard.labels, management: "Leadership" } } });

    expect(screen.getByText("Summary for Leadership")).toBeInTheDocument();
    expect(screen.getByText(/^Leadership sees this on the live board\./)).toBeInTheDocument();
  });

  it("explains each summary and the assessment in its title, in the organization's labels", async () => {
    routes();
    renderTab();

    await userEvent.click(screen.getByRole("button", { name: "Summary for Management" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "the technical summary stays with the team and the Fusion cell",
    );
    await userEvent.click(screen.getByRole("button", { name: "Technical summary" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("for the team, the Fusion cell and the coach");
    await userEvent.click(screen.getByRole("button", { name: "Assessment" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent("Your judgement of what the adversary is doing");
  });

  it("explains in its title that Plan is the questions on the team's plan that the investigation works", async () => {
    routes();
    renderTab();

    await userEvent.click(screen.getByRole("button", { name: "Plan" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "On an investigation's Summary, Plan lists the questions it works",
    );
  });

  it("calls the team's summary the technical summary, and says who reads each summary", () => {
    routes();
    renderTab();

    expect(screen.getByText("Technical summary")).toBeInTheDocument();
    expect(
      screen.getByText("For the team, Intel and the coach. Hosts and indicators are fine here."),
    ).toBeInTheDocument();
    expect(screen.getByText(/sees this on the live board\. Plain language, no indicator values\./)).toBeInTheDocument();
  });
});

describe("Summary tab: the assessment's confidence", () => {
  it("names the levels as the assessment's confidence (regression: an unlabelled Low/Medium/High)", () => {
    routes();
    renderTab();

    expect(screen.getByRole("tablist", { name: "Confidence" })).toHaveTextContent("LowMediumHigh");
    expect(screen.getByText("How sure the team is of this assessment.")).toBeInTheDocument();
  });

  it("sets a new level", async () => {
    const api = routes();
    renderTab();

    await userEvent.click(screen.getByRole("tab", { name: "Low" }));

    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
        { assessment_confidence: "low" },
      ]),
    );
  });

  it("clears the level when the current one is picked again", async () => {
    const api = routes();
    renderTab();
    const current = screen.getByRole("tab", { selected: true });
    expect(current).toHaveTextContent(new RegExp(inv.assessment_confidence ?? "", "i"));

    await userEvent.click(current);

    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
        { assessment_confidence: null },
      ]),
    );
  });

  it("shows the level picked while it saves, and saves quick picks one at a time (regression W2-FA-8)", async () => {
    const patch = held(recordedBoard);
    const api = routes({ "PATCH /investigations/:id": patch.handler });
    renderTab();

    await userEvent.click(screen.getByRole("tab", { name: "Low" }));
    await userEvent.click(screen.getByRole("tab", { name: "High" }));

    expect(screen.getByRole("tab", { name: "High" })).toHaveAttribute("aria-selected", "true");
    expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
      { assessment_confidence: "low" },
    ]);
    patch.release(0);
    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}`).map((c) => c.body)).toEqual([
        { assessment_confidence: "low" },
        { assessment_confidence: "high" },
      ]),
    );
    patch.release(1);
  });

  it("toasts a refused change", async () => {
    routes({ "PATCH /investigations/:id": reply(403, { detail: "Only the team sets the confidence" }) });
    renderTab();

    await userEvent.click(screen.getByRole("tab", { name: "Medium" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Only the team sets the confidence"));
  });

  it("shows readers the level as a badge", () => {
    routes();
    renderTab({ perms: closedPerms() });

    expect(screen.getByText(`${inv.assessment_confidence} confidence`)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Low" })).not.toBeInTheDocument();
  });

  it("shows readers no badge when no level is set", () => {
    routes();
    renderTab({
      board: { ...recordedBoard, investigation: { ...inv, assessment_confidence: null } },
      perms: closedPerms(),
    });

    expect(screen.queryByText(/ confidence$/)).not.toBeInTheDocument();
  });
});

describe("Summary tab: Rewrite for management", () => {
  it("asks the coach for a plain-language version and says where it will appear", async () => {
    const api = routes({ "POST /investigations/:id/coach/rewrite": {} });
    renderTab({ board: coachOn });

    await userEvent.click(screen.getByRole("button", { name: "Rewrite for management" }));

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent(
        "The coach is drafting a plain-language version; it will appear as a card",
      ),
    );
    expect(api.called(`POST /investigations/${inv.id}/coach/rewrite`).map((c) => c.body)).toEqual([
      { target: "management_summary" },
    ]);
  });

  it("asks once on a double click (regression: each click queued another draft)", async () => {
    const api = routes({ "POST /investigations/:id/coach/rewrite": () => new Promise(() => undefined) });
    renderTab({ board: coachOn });

    await userEvent.dblClick(screen.getByRole("button", { name: "Rewrite for management" }));

    expect(api.called(`POST /investigations/${inv.id}/coach/rewrite`)).toHaveLength(1);
  });

  it("toasts the coach's refusal", async () => {
    routes({ "POST /investigations/:id/coach/rewrite": reply(409, { detail: "The coach is paused" }) });
    renderTab({ board: coachOn });

    await userEvent.click(screen.getByRole("button", { name: "Rewrite for management" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach is paused"));
  });

  it.each([
    ["the coach is off", recordedBoard],
    ["the coach is paused", { ...coachOn, coach: { ...coachOn.coach, paused: true } }],
  ])("is not offered when %s", (_why, board) => {
    routes();
    renderTab({ board });

    expect(screen.queryByRole("button", { name: "Rewrite for management" })).not.toBeInTheDocument();
  });

  it("is not offered on a closed board", () => {
    routes();
    renderTab({ board: coachOn, perms: closedPerms() });

    expect(screen.queryByRole("button", { name: "Rewrite for management" })).not.toBeInTheDocument();
  });
});

describe("Summary tab: sections by role", () => {
  it("shows the questions to Gold to the team", async () => {
    routes();
    renderTab();

    expect(await screen.findByText(`Questions to ${recordedBoard.labels.gold}`)).toBeInTheDocument();
  });

  it("shows the questions to Gold to the Intel cell, without Ask", async () => {
    routes();
    renderTab({ perms: readerPerms() });

    expect(await screen.findByText(`Questions to ${recordedBoard.labels.gold}`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask" })).not.toBeInTheDocument();
  });

  it("hides the questions to Gold from a reader outside the team and the Intel cell", () => {
    const api = routes();
    renderTab({ perms: readerPerms({ intel: false }) });

    expect(screen.queryByText(`Questions to ${recordedBoard.labels.gold}`)).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/assistance-requests`)).toEqual([]);
  });

  it("lists the hypotheses, the action requests and the links in one tab", async () => {
    routes();
    renderTab();

    expect(await screen.findByText(nth(hypotheses, -1).text)).toBeInTheDocument();
    expect(await screen.findByText(nth(actionRequests, 0).action_type.label)).toBeInTheDocument();
    const links = screen.getByText("Links").closest("section")!;
    expect(within(links).getByText(/link the ones that belong together/)).toBeInTheDocument();
  });
});
