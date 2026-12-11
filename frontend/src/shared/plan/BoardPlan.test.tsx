// What an investigation shows of its team's plan (SPEC 2.21): the line under its header, and its Plan section.
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BoardPlan as Plan, BoardPlanQuestion, BoardPlanRow } from "@shared/types";
import { failOnce, latestToast, mockApi, renderPage, reply } from "../../test/render";
import { answered, LEE, planList, question, reopened, worked } from "../../test/planList";
import { BoardPlan } from "./BoardPlan";
import { BoardPlanLine } from "./BoardPlanLine";
import { useBoardPlan } from "./linkData";
import { hunter, PLAN, source } from "./planTestKit";

const INV = { id: "inv_1", number: 1, title: "Beacon from WKS-OPS-11" };

function served(o: Partial<BoardPlanQuestion> = {}): BoardPlanQuestion {
  return { ...question(), under: { kind: "hypothesis", text: "The actor keeps a way in" }, worked_rows: [], ...o };
}

function some(n: number): BoardPlanQuestion[] {
  return Array.from({ length: n }, (_, i) => served({ id: `pqn_${i + 1}`, text: `Question ${i + 1}?` }));
}

describe("The line under an investigation's header", () => {
  function line(questions: BoardPlanQuestion[], onAll = vi.fn()) {
    mockApi({});
    const { container } = renderPage(<BoardPlanLine questions={questions} planPath="/w/ws_1/plan" onAll={onAll} />, {
      me: hunter,
    });
    return { onAll, box: container.querySelector(".plan-board-line") };
  }

  it("shows nothing for an investigation that serves no question", () => {
    expect(line([]).box).toBeNull();
  });

  it("names its one question, as a link to its page", () => {
    const { box } = line(some(1));

    expect(box).toHaveTextContent("Plan question:Question 1?");
    expect(screen.getByRole("link", { name: "Question 1?" })).toHaveAttribute("href", "/w/ws_1/plan/pqn_1");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("names the first one still to be answered, with the rest behind a count", async () => {
    const [first, ...rest] = some(4);
    const { onAll } = line([{ ...first!, ...answered() }, ...rest]);

    expect(screen.getByRole("link")).toHaveTextContent("Question 2?");
    await userEvent.click(screen.getByRole("button", { name: "and 3 more" }));
    expect(onAll).toHaveBeenCalledTimes(1);
  });

  it("names the reader's own before the others', while it is still to be answered", () => {
    const [first, second, third] = some(3);
    line([first!, { ...second!, owner: LEE, ...answered() }, { ...third!, owner: LEE }]);

    expect(screen.getByRole("link")).toHaveTextContent("Question 3?");
  });

  it("names an answered one when they all are", () => {
    line(some(2).map((q) => ({ ...q, ...answered() })));

    expect(screen.getByRole("link")).toHaveTextContent("Question 1?");
  });
});

/** The section as an area draws it. */
function Drawn({ locked }: { locked?: boolean }): ReactElement {
  const plan = useBoardPlan(source.planKey, INV.id);
  return (
    <BoardPlan inv={INV} plan={plan} source={source} locked={locked}>
      {({ count, action, body }) => (
        <section aria-label="Plan">
          <span data-testid="count">{count}</span>
          {action}
          {body}
        </section>
      )}
    </BoardPlan>
  );
}

function open(plan: unknown, routes: Record<string, unknown> = {}, locked = false) {
  const api = mockApi({
    "GET /investigations/:id/plan": plan,
    [`GET ${PLAN}/list`]: planList(),
    ...routes,
  });
  const { client } = renderPage(<Drawn locked={locked} />, { me: hunter });
  return { ...api, reload: () => act(() => client.invalidateQueries()) };
}

function plan(questions: BoardPlanQuestion[], links = true): Plan {
  return { questions, links };
}

const items = () => within(screen.getByRole("list", { name: "Questions on the plan this investigation serves" }));
const PUT = "PUT /investigations/:id/plan";

describe("An investigation's Plan section", () => {
  it("lists each question with where it stands and what it sits under", async () => {
    open(
      plan([
        served({ text: "First?", investigations: [worked()] }),
        served({ text: "Second?", ...reopened(), under: { kind: "requirement", text: "How did they get in?" } }),
      ]),
    );

    const [first, second] = (await screen.findAllByRole("listitem")) as [HTMLElement, HTMLElement];
    expect(within(first).getByRole("link", { name: "First?" })).toBeInTheDocument();
    expect(within(first).getByText("In progress")).toBeInTheDocument();
    expect(within(first).getByText("Plan hypothesis: The actor keeps a way in")).toBeInTheDocument();
    expect(within(second).getByText("Reopened")).toBeInTheDocument();
    expect(within(second).getByText("Requirement: How did they get in?")).toBeInTheDocument();
    expect(screen.getByTestId("count")).toHaveTextContent("2");
  });

  it("waits while it loads, and says so when it can't", async () => {
    open(failOnce(plan(some(1))));

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText("Could not load the plan's questions")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link a question" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Question 1?" })).toBeInTheDocument();
  });

  it("lists under a question the technical questions it works, each a link to its row", async () => {
    const rows: BoardPlanRow[] = [
      { id: "prw_2", text: "Any archives?", number: 2, answered: false, outcomes: ["found", "todo"] },
      { id: "prw_5", text: "Any uploads?", number: 5, answered: true, outcomes: [] },
      { id: "prw_6", text: "Any mail?", number: 6, answered: false, outcomes: ["todo"] },
      { id: "prw_7", text: "Any logs?", number: 7, answered: false, outcomes: ["cant"] },
    ];
    open(plan([served({ id: "pqn_1", text: "First?", worked_rows: rows }), served({ text: "Second?" })]));

    const list = within(await screen.findByRole("list", { name: "Technical questions worked here:" }));
    expect(list.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Any archives?", `${source.at}/pqn_1#prw_2`],
      ["Any uploads?", `${source.at}/pqn_1#prw_5`],
      ["Any mail?", `${source.at}/pqn_1#prw_6`],
      ["Any logs?", `${source.at}/pqn_1#prw_7`],
    ]);
    // each with its place on the investigation plan, and where it stands
    expect(list.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "2Any archives?In progress",
      "5Any uploads?Answered",
      "6Any mail?Open",
      "7Any logs?Blocked",
    ]);
  });

  it("shows four of a question's technical questions, and of fifty the first three until the rest are asked for", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({
      id: `prw_${i}`,
      text: `Row ${i + 1}?`,
      number: i + 1,
      answered: false,
      outcomes: [],
    }));
    open(
      plan([
        served({ text: "Four?", worked_rows: fifty.slice(0, 4).map((r) => ({ ...r, text: `Four ${r.text}` })) }),
        served({ text: "Fifty?", worked_rows: fifty }),
      ]),
    );

    expect(await screen.findAllByRole("link", { name: /^Four Row/ })).toHaveLength(4);
    expect(screen.getAllByRole("link", { name: /^Row/ })).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "and 47 more" }));
    expect(screen.getAllByRole("link", { name: /^Row/ })).toHaveLength(50);
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.getAllByRole("link", { name: /^Row/ })).toHaveLength(3);
  });

  it("shows a technical question that comes to be worked here as it is", async () => {
    let now = plan([served({ text: "First?" })]);
    const api = open(() => now);
    await screen.findByRole("link", { name: "First?" });

    now = plan([
      served({ worked_rows: [{ id: "prw_1", text: "Any archives?", number: 1, answered: false, outcomes: [] }] }),
    ]);
    await api.reload();

    const list = await screen.findByRole("list", { name: "Technical question worked here:" });
    expect(within(list).getByRole("link", { name: "Any archives?" })).toBeInTheDocument();
  });

  it("asks before it unlinks a question whose technical questions it works", async () => {
    const worked_rows = [{ id: "prw_1", text: "Any archives?", number: 1, answered: false, outcomes: [] }];
    const api = open(plan([served({ id: "pqn_1", text: "First?", worked_rows })]), { [PUT]: plan([]) });
    const unlink = await screen.findByRole("button", { name: "Unlink the question" });

    await userEvent.click(unlink);
    const asks = screen.getByRole("dialog", { name: "Unlink the question?" });
    expect(asks).toHaveTextContent(
      "This investigation works 1 technical question under it. Unlinked, it no longer does, and their results no " +
        "longer cite its cards.",
    );
    await userEvent.click(within(asks).getByRole("button", { name: "Cancel" }));
    expect(api.called("PUT /investigations/inv_1/plan")).toEqual([]);

    await userEvent.click(unlink);
    await userEvent.click(screen.getByRole("button", { name: "Unlink" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called("PUT /investigations/inv_1/plan").map((c) => c.body)).toEqual([{ add: [], remove: ["pqn_1"] }]);
  });

  it("asks for a question when it serves none", async () => {
    open(plan([]));

    expect(
      await screen.findByText("This investigation serves no question on the plan yet. Link the ones it helps answer."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("count")).toBeEmptyDOMElement();
    expect(screen.getByRole("button", { name: "Link a question" })).toBeInTheDocument();
  });

  it("shows up to four", async () => {
    open(plan(some(4)));
    await screen.findByRole("link", { name: "Question 4?" });

    expect(items().getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /^Show all/ })).not.toBeInTheDocument();
  });

  it("shows three of more than four, and all of them on request", async () => {
    open(plan(some(24)));
    await screen.findByRole("link", { name: "Question 1?" });

    expect(items().getAllByRole("listitem")).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Show all 24" }));
    expect(items().getAllByRole("listitem")).toHaveLength(24);
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(items().getAllByRole("listitem")).toHaveLength(3);
  });

  it("unlinks one, the focus staying in the section", async () => {
    let now = plan(some(2));
    const api = open(() => now, {
      [PUT]: () => {
        now = plan(some(1));
        return now;
      },
    });
    const second = (await screen.findByRole("link", { name: "Question 2?" })).closest("li")!;

    await userEvent.click(within(second).getByRole("button", { name: "Unlink the question" }));

    await waitFor(() => expect(screen.queryByRole("link", { name: "Question 2?" })).not.toBeInTheDocument());
    expect(api.called("PUT /investigations/inv_1/plan").map((c) => c.body)).toEqual([{ add: [], remove: ["pqn_2"] }]);
    expect(latestToast()).toHaveTextContent("Question unlinked");
    expect(document.querySelector(".plan-served")).toHaveFocus();
  });

  it("keeps one that couldn't be unlinked, and says why", async () => {
    open(plan(some(1)), { [PUT]: reply(404, { detail: "The question was not found" }) });

    await userEvent.click(await screen.findByRole("button", { name: "Unlink the question" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The question was not found"));
    expect(screen.getByRole("link", { name: "Question 1?" })).toBeInTheDocument();
  });

  it("links others, starting from the ones it serves", async () => {
    const list = planList();
    const [mine, other] = list.questions.filter((q) => q.state === "current" && q.status === "open");
    const api = open(plan([served(mine)]), { [PUT]: plan([]) });

    await userEvent.click(await screen.findByRole("button", { name: "Link a question" }));
    const dialog = within(screen.getByRole("dialog", { name: "Link questions to this investigation" }));
    expect(dialog.getByText("#1 Beacon from WKS-OPS-11")).toBeInTheDocument();
    expect(await dialog.findByRole("checkbox", { name: mine!.text })).toBeChecked();
    await userEvent.click(dialog.getByRole("checkbox", { name: other!.text }));
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called("PUT /investigations/inv_1/plan").map((c) => c.body)).toEqual([{ add: [other!.id], remove: [] }]);
    expect(screen.getByRole("button", { name: "Link a question" })).toHaveFocus();
  });

  it("lets go of a question that has left the plan, which would have every save refused", async () => {
    let list = planList();
    const [mine] = list.questions.filter((q) => q.state === "current");
    const api = open(plan([]), { [`GET ${PLAN}/list`]: () => list });
    await userEvent.click(await screen.findByRole("button", { name: "Link a question" }));
    const dialog = within(screen.getByRole("dialog", { name: "Link questions to this investigation" }));
    await userEvent.click(await dialog.findByRole("checkbox", { name: mine!.text }));
    expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();

    list = { ...list, questions: list.questions.filter((q) => q !== mine) };
    await api.reload();

    await waitFor(() => expect(dialog.queryByRole("checkbox", { name: mine!.text })).not.toBeInTheDocument());
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it.each([
    { what: "the plan says the reader may not", links: false, locked: false },
    { what: "the incident is archived", links: true, locked: true },
  ])("changes nothing when $what", async ({ links, locked }) => {
    open(plan(some(1), links), {}, locked);

    await screen.findByRole("link", { name: "Question 1?" });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows what is linked elsewhere as it is", async () => {
    let now = plan([]);
    const api = open(() => now);
    await screen.findByText(/serves no question on the plan yet/);

    now = plan(some(1));
    await api.reload();

    expect(await screen.findByRole("link", { name: "Question 1?" })).toBeInTheDocument();
  });
});
