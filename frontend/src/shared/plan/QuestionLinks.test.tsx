// The way from a question on the plan to its investigation plan, and back to where one was (SPEC 2.21).
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { investigationPlan, techQuestion } from "../../test/investigationPlan";
import { answered, heaviestPlanList, hypothesis, LEE, planList, question, underRequirement } from "../../test/planList";
import { mockApi, nth, renderPage } from "../../test/render";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { InvestigationPlanPage } from "./InvestigationPlanPage";
import { PlanLists } from "./PlanLists";
import { asked, byPriority, hunter, loaded, openLists, PLAN, questionsListed, source } from "./planTestKit";

const h = hypothesis({ text: "The actor keeps a way in", tactic: "persistence" });
const FIRST = question({
  id: "pqn_1",
  hypothesis_id: h.id,
  text: "Which tasks?",
  rows: 4,
  rows_answered: 1,
  owner: LEE,
});
const LOOSE = question({ id: "pqn_2", text: "Every host?", ...underRequirement(1), rows: 1, rows_answered: 0 });
const NONE = question({ id: "pqn_3", hypothesis_id: h.id, text: "Which services?", ...answered() });
const SUGGESTED = question({ id: "pqn_4", hypothesis_id: h.id, text: "Which drivers?", state: "suggested" });
const ROW = techQuestion({ id: "prw_1" });
const LIST_OF_ALL = planList({ hypotheses: [h], questions: [FIRST, LOOSE, NONE, SUGGESTED] });

const linkOf = (text: string): HTMLElement | null => within(asked(text)).queryByRole("link", { name: text });

function Question() {
  const { pq = "" } = useParams();
  return <InvestigationPlanPage source={source} pqId={pq} />;
}

/** The address the page is at, with what its link back keeps, and the browser's Back. */
function Address() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="address">{`${pathname}${search}${hash}`}</p>
      <button onClick={() => void navigate(-1)}>Back</button>
    </>
  );
}

const addressNow = (): string => screen.getByTestId("address").textContent;

/** The plan's lists and its questions' investigation plans, as an area routes them. */
function openBoth(url: string, list: unknown = LIST_OF_ALL) {
  const at = source.at.replace(source.team.id, ":ws");
  mockApi({
    [`GET ${PLAN}/list`]: list,
    [`GET ${PLAN}/requirements`]: requirements,
    [`GET ${PLAN}/questions/:pq/rows`]: investigationPlan([ROW], { question: FIRST }),
  });
  renderPage(
    <>
      <Address />
      <Routes>
        <Route path={at} element={<PlanLists source={source} />} />
        <Route path={`${at}/:pq`} element={<Question />} />
      </Routes>
    </>,
    { me: hunter, path: "/*", url },
  );
}

describe("A question's words on the plan", () => {
  it.each(["by tactic", "by priority"])("lead to its investigation plan, %s", async (view) => {
    openLists({ list: LIST_OF_ALL });
    await loaded();
    if (view === "by priority") {
      await byPriority();
      await userEvent.click(screen.getByRole("button", { name: "1 answered question" }));
    }

    expect(linkOf("Which tasks?")).toHaveAttribute("href", `${source.at}/pqn_1`);
    expect(linkOf("Every host?")).toHaveAttribute("href", `${source.at}/pqn_2`);
    expect(linkOf("Which services?")).toHaveAttribute("href", `${source.at}/pqn_3`);
  });

  it("lead nowhere while it is only suggested", async () => {
    openLists({ list: LIST_OF_ALL });
    await loaded();

    expect(linkOf("Which drivers?")).toBeNull();
    expect(asked("Which drivers?")).toBeInTheDocument();
  });

  it("are followed by how far its investigation plan has come, when it has one", async () => {
    openLists({ list: LIST_OF_ALL });
    await loaded();

    expect(asked("Which tasks?")).toHaveTextContent("1 of 4 technical questions answered");
    expect(asked("Every host?")).toHaveTextContent("0 of 1 technical question answered");
    expect(asked("Which services?")).not.toHaveTextContent("technical question");
  });
});

describe("Going to a question's investigation plan and back", () => {
  it("comes back to the question, as the plan was arranged, with the focus on it", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    openBoth(`${source.at}?view=priority&mine=1`);
    await loaded();

    await userEvent.click(linkOf("Which tasks?")!);
    expect(await screen.findByRole("heading", { level: 1, name: "Which tasks?" })).toBeInTheDocument();
    expect(addressNow()).toBe(`${source.at}/pqn_1`);
    await userEvent.click(screen.getByRole("link", { name: /^Plan · / }));

    await loaded();
    expect(addressNow()).toBe(`${source.at}?view=priority&mine=1#pqn_1`);
    expect(linkOf("Which tasks?")).toHaveFocus();
    expect(scrolled.mock.contexts.at(-1)).toBe(linkOf("Which tasks?"));
    expect(scrolled.mock.lastCall).toEqual([{ block: "center" }]);
  });

  it("comes back to the question when its address was opened from elsewhere", async () => {
    openBoth(`${source.at}/pqn_1`);

    await userEvent.click(await screen.findByRole("link", { name: /^Plan · / }));

    await loaded();
    expect(addressNow()).toBe(`${source.at}#pqn_1`);
  });

  it("opens the group that holds the question, on a plan long enough to open folded", async () => {
    const list = heaviestPlanList();
    const one = nth(
      list.questions.filter((q) => q.state === "current" && q.hypothesis_id !== null),
      20,
    );
    openBoth(`${source.at}#${one.id}`, list);

    await loaded();

    const shown = questionsListed();
    expect(shown).toContain(one.text);
    expect(shown.length).toBeLessThan(list.questions.length);
    await waitFor(() => expect(linkOf(one.text)).toHaveFocus());
  });

  it("opens the group of those asked under a requirement", async () => {
    const list = heaviestPlanList();
    const one = list.questions.find((q) => q.state === "current" && q.requirement !== null)!;
    openBoth(`${source.at}#${one.id}`, list);

    await loaded();

    await waitFor(() => expect(linkOf(one.text)).toHaveFocus());
  });

  it("comes back to a technical question, in view, when its address is followed again", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    openBoth(`${source.at}/pqn_1#${ROW.id}`);
    await screen.findByText("Linked here");
    await userEvent.click(screen.getByRole("link", { name: /^Plan · / }));
    await loaded();
    scrolled.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "Back" })); // it is drawn at once, from what was loaded

    expect(await screen.findByText("Linked here")).toBeInTheDocument();
    expect(scrolled.mock.contexts.at(-1)).toBe(document.getElementById(ROW.id));
  });

  it("opens the plan as usual when the question has left it", async () => {
    openBoth(`${source.at}#pqn_gone`);

    await loaded();

    expect(questionsListed()).toHaveLength(4);
    expect(document.body).toHaveFocus();
  });
});
