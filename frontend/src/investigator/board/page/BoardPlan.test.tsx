// The board and the questions on its team's plan (SPEC 2.21): the line under its header, the Summary tab's Plan section,
// and closing it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BoardPlan, PlanList } from "@shared/types";
import { emitLive, latestToast, nth, reply } from "../../../test/render";
import { emptyPlanList, LEE } from "../../../test/planList";
import recordedPlan from "../../../test/fixtures/api/investigation-plan.json";
import recordedList from "../../../test/fixtures/api/workspace-plan-list.json";
import { archivedBoard } from "../boardTestKit";
import { boardLoaded, closedBoard, inv, mergedBoard, mockBoard, openBoard } from "./pageTestKit";

const plan = recordedPlan as unknown as BoardPlan;
const list = recordedList as unknown as PlanList;
const served = plan.questions;
const first = nth(served, 0);
/** The first of Lee's own that is still to be answered. */
const own = served.find((q) => q.owner?.id === LEE.id && q.status !== "answered")!;
const other = list.questions.find((q) => q.state === "current" && !served.some((x) => x.id === q.id))!;
const PLAN = "GET /investigations/:id/plan";
const PLAN_AT = `GET /investigations/${inv.id}/plan`;
const CLOSE = "POST /investigations/:id/close";

const line = () => document.querySelector<HTMLElement>(".plan-board-line");
const section = () => document.getElementById("board-plan")!;

beforeEach(() => localStorage.clear());

describe("The board's line about the plan", () => {
  it("names a question it serves, and the rest in the Summary tab", async () => {
    localStorage.setItem("bluemeld.board.tab", "events");
    mockBoard();
    openBoard();
    await boardLoaded();

    await screen.findByText("Plan questions:");
    const link = within(line()!).getByRole("link", { name: own.text });
    expect(link).toHaveAttribute("href", `/w/${inv.workspace_id}/plan/${own.id}`);
    const shown: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      shown.push(this.id);
    });
    await userEvent.click(within(line()!).getByRole("button", { name: `and ${served.length - 1} more` }));
    await waitFor(() => expect(shown).toEqual(["board-plan"]));

    expect(screen.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
    expect(await within(section()).findByRole("link", { name: first.text })).toBeInTheDocument();
  });

  it("isn't there for a board that serves no question, nor when it can't be known", async () => {
    mockBoard({ extra: { [PLAN]: reply(500, { detail: "Database unavailable" }) } });
    openBoard();
    await boardLoaded();

    expect(await within(section()).findByText("Could not load the plan's questions")).toBeInTheDocument();
    expect(line()).toBeNull();
  });

  it("loads nothing else of the board again when its links change, or the plan does", async () => {
    const api = mockBoard();
    openBoard();
    await boardLoaded();
    await screen.findByText("Plan questions:");
    const reads = () =>
      ["", "/events", "/cards"].map((part) => api.called(`GET /investigations/${inv.id}${part}`).length);
    const before = reads();

    await waitFor(() => emitLive(`inv:${inv.id}`, "plan"));
    emitLive(`ws:${inv.workspace_id}`, "plan");
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(reads()).toEqual(before);
  });
});

describe("The Summary tab's Plan section", () => {
  it("lists the questions, and unlinks one or links another", async () => {
    mockBoard();
    openBoard();
    await boardLoaded();

    const box = within(section());
    expect(await box.findByRole("link", { name: first.text })).toBeInTheDocument();
    expect(box.getAllByRole("button", { name: "Unlink the question" }).length).toBeGreaterThan(0);
    await userEvent.click(box.getByRole("button", { name: "Link a question" }));
    const dialog = within(screen.getByRole("dialog", { name: "Link questions to this investigation" }));
    expect(dialog.getByText(`#${inv.number} ${inv.title}`)).toBeInTheDocument();
    expect(await dialog.findByRole("checkbox", { name: first.text })).toBeChecked();
    expect(dialog.getByRole("checkbox", { name: other.text })).not.toBeChecked();
  });

  it.each([
    { what: "a merged board", board: mergedBoard("inv_survivor"), answer: { questions: [], links: false } },
    { what: "an archived incident's", board: archivedBoard(), answer: plan },
  ])("changes nothing on $what", async ({ board, answer }) => {
    mockBoard({ board, extra: { [PLAN]: answer } });
    openBoard();
    await boardLoaded();

    await waitFor(() => expect(within(section()).queryByText("Loading…")).not.toBeInTheDocument());
    expect(within(section()).queryByRole("button", { name: /Link a question|Unlink/ })).not.toBeInTheDocument();
  });

  it("links a closed board's questions still", async () => {
    mockBoard({ board: closedBoard() });
    openBoard();
    await boardLoaded();

    expect(await within(section()).findByRole("button", { name: "Link a question" })).toBeInTheDocument();
  });
});

describe("Closing a board, and the questions it served", () => {
  const dialog = () => within(screen.getByRole("dialog", { name: "Close this board?" }));
  const asks = "Which questions on the plan did it serve? (optional)";
  const reason = () => dialog().getByPlaceholderText("Why (optional, recorded on the board)");
  const press = () =>
    fireEvent.click(within(document.querySelector<HTMLElement>(".modal-foot")!).getByRole("button", { name: "Close" }));

  async function openClosing(extra: Record<string, unknown> = {}) {
    const api = mockBoard({ extra: { [CLOSE]: {}, ...extra } });
    const { client } = openBoard();
    await boardLoaded();
    const head = within(document.querySelector<HTMLElement>(".board-head")!);
    fireEvent.click(head.getByRole("button", { name: "More" }));
    fireEvent.click(head.getByRole("button", { name: "Close" }));
    return {
      api,
      reload: () => act(() => client.invalidateQueries()),
      closes: () => api.called(`POST /investigations/${inv.id}/close`).map((c) => c.body),
    };
  }

  it("asks which it served, the ones linked ticked, and leaves the links when it is passed over", async () => {
    const { closes } = await openClosing();

    expect(await dialog().findByRole("group", { name: asks })).toBeInTheDocument();
    for (const q of served) expect(dialog().getByRole("checkbox", { name: q.text })).toBeChecked();
    expect(dialog().getByRole("checkbox", { name: other.text })).not.toBeChecked();
    expect(dialog().getByText("This links it to them, and answers none of them.")).toBeInTheDocument();
    fireEvent.change(reason(), { target: { value: "False alarm" } });
    press();

    await waitFor(() => expect(closes()).toEqual([{ reason: "False alarm" }]));
  });

  it("sends what was ticked and unticked", async () => {
    const { closes, api } = await openClosing();
    await dialog().findByRole("group", { name: asks });
    const loads = api.called(PLAN_AT).length;

    await userEvent.click(dialog().getByRole("checkbox", { name: first.text }));
    await userEvent.click(dialog().getByRole("checkbox", { name: other.text }));
    press();

    await waitFor(() =>
      expect(closes()).toEqual([{ reason: "", plan_questions: { add: [other.id], remove: [first.id] } }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(PLAN_AT).length).toBeGreaterThan(loads); // what the board shows of the plan is loaded again
  });

  it("keeps what was ticked when the closing is refused, and says why", async () => {
    await openClosing({ [CLOSE]: reply(404, { detail: "The question was not found" }) });
    await dialog().findByRole("group", { name: asks });

    await userEvent.click(dialog().getByRole("checkbox", { name: other.text }));
    press();

    expect(await dialog().findByRole("alert")).toHaveTextContent("The question was not found");
    expect(dialog().getByRole("checkbox", { name: other.text })).toBeChecked();
  });

  it("can be closed once a question that was ticked has left the plan", async () => {
    let now = list;
    const { closes, reload } = await openClosing({ "GET /workspaces/:ws/plan/list": () => now });
    await dialog().findByRole("group", { name: asks });
    await userEvent.click(dialog().getByRole("checkbox", { name: other.text }));

    now = { ...list, questions: list.questions.filter((q) => q !== other) };
    await reload();
    await waitFor(() => expect(dialog().queryByRole("checkbox", { name: other.text })).not.toBeInTheDocument());
    press();

    await waitFor(() => expect(closes()).toEqual([{ reason: "" }]));
  });

  it("can be closed when the questions can't be loaded", async () => {
    const { closes } = await openClosing({ "GET /workspaces/:ws/plan/list": reply(500, { detail: "Down" }) });

    expect(
      await dialog().findByText(/The questions on the plan could not be loaded/, undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    press();

    await waitFor(() => expect(closes()).toEqual([{ reason: "" }]));
  });

  it("asks nothing while the plan has no question", async () => {
    await openClosing({
      [PLAN]: { questions: [], links: true },
      "GET /workspaces/:ws/plan/list": emptyPlanList(),
    });

    await waitFor(() => expect(dialog().queryByText("Loading…")).not.toBeInTheDocument());
    expect(dialog().queryByText(asks)).not.toBeInTheDocument();
    expect(reason()).toBeInTheDocument();
    expect(latestToast()).toBeNull();
  });
});
