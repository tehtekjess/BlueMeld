// An assumption on a team's plan and the question that tests it (SPEC 2.21): turning it into one, and from it to the
// question in the list below.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanKnown, PlanKnownQuestion, PlanList, PlanQuestion, PlanTop } from "@shared/types";
import recordedTop from "../../test/fixtures/api/workspace-plan.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { held } from "../../test/held";
import { latestToast, mockApi, nth, renderPage, reply } from "../../test/render";
import {
  answered,
  deciderPlanList,
  heaviestPlanList,
  hypothesis,
  planList,
  question,
  UNBROKEN,
} from "../../test/planList";
import { address, AT, decider, hunter, PLAN, source, Whereabouts } from "./planTestKit";
import { TeamPlan } from "./TeamPlan";

const recorded = recordedTop as unknown as PlanTop;
const [sample] = recorded.assumptions;
let made = 0;

/** An assumption on the plan, as `o` says. */
function assumption(o: Partial<PlanKnown> = {}): PlanKnown {
  return {
    ...sample!,
    id: `pkn_made_${++made}`,
    text: "Only one actor is in.",
    source: "",
    ruled_out: null,
    question: null,
    ...o,
  };
}

/** A question as the assumption it tests shows it. */
const asTest = ({ id, text, state, status }: PlanQuestion): PlanKnownQuestion => ({ id, text, state, status });

const h = hypothesis({ text: "The actor keeps a way in", tactic: "persistence" });

interface Open {
  assumptions?: PlanKnown[] | (() => PlanKnown[]);
  list?: PlanList | (() => PlanList);
  decides?: boolean;
  routes?: Record<string, unknown>;
  at?: string;
}

/** The plan's page: its top, then its lists. */
async function open({ assumptions = [assumption()], list, decides = false, routes, at = "" }: Open = {}) {
  const known = typeof assumptions === "function" ? assumptions : () => assumptions;
  const top = () => ({ ...recorded, decides, facts: [recorded.facts[0]], assumptions: known() });
  const lists = { hypotheses: [h], questions: [] };
  const api = mockApi({
    [`GET ${PLAN}`]: top,
    [`GET ${PLAN}/list`]: list ?? (decides ? deciderPlanList(lists) : planList(lists)),
    [`GET ${PLAN}/requirements`]: requirements,
    ...routes,
  });
  renderPage(
    <>
      <TeamPlan source={source} />
      <Whereabouts />
    </>,
    { me: decides ? decider : hunter, url: `/${at}` },
  );
  await screen.findByRole("heading", { name: "Hypotheses and questions" });
  return api;
}

const items = () => within(screen.getByRole("list", { name: "Assumptions" })).getAllByRole("listitem");
const item = (text = "Only one actor is in."): HTMLElement => {
  const found = items().find((li) => within(li).queryByText(text));
  if (!found) throw new Error(`No assumption says "${text}"`);
  return found;
};
const turn = (name: "Turn into a question" | "Suggest a question") => within(item()).getByRole("button", { name });
const words = () => screen.getByRole("textbox", { name: "What the team needs to find out" });
const dialog = () => within(screen.getByRole("dialog"));
const under = () => userEvent.click(dialog().getByRole("radio", { name: h.text }));

describe("Turning an assumption into a question", () => {
  it("opens the question's dialog on the assumption's words, saying what it tests, and adds it", async () => {
    const a = assumption();
    const api = await open({ decides: true, assumptions: [a], routes: { [`POST ${PLAN}/questions`]: question() } });
    expect(item()).toHaveTextContent("Nothing tests it yet");
    expect(turn("Turn into a question")).toHaveAccessibleDescription(a.text);

    await userEvent.click(turn("Turn into a question"));

    expect(screen.getByRole("dialog", { name: "Add a question" })).toBeInTheDocument();
    expect(dialog().getByText("It tests the assumption:").closest("p")).toHaveTextContent(
      `It tests the assumption: ${a.text}`,
    );
    expect(words()).toHaveValue(a.text);
    expect(dialog().getByRole("button", { name: "Add" })).toBeDisabled(); // it sits under nothing yet
    await userEvent.clear(words());
    await userEvent.type(words(), "Is there more than one actor?");
    await under();
    await userEvent.click(dialog().getByRole("button", { name: "Add" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(nth(api.called(`POST ${AT}/questions`), 0).body).toEqual({
      text: "Is there more than one actor?",
      level: "medium",
      hypothesis_id: h.id,
      known_id: a.id,
    });
    expect(latestToast()).toHaveTextContent("Question added");
  });

  it("suggests it, for a hunter", async () => {
    const a = assumption();
    const api = await open({ assumptions: [a], routes: { [`POST ${PLAN}/questions`]: question() } });

    await userEvent.click(turn("Suggest a question"));
    expect(screen.getByRole("dialog", { name: "Suggest a question" })).toBeInTheDocument();
    await under();
    await userEvent.click(dialog().getByRole("button", { name: "Send for approval" }));

    await waitFor(() => expect(api.called(`POST ${AT}/questions`)).toHaveLength(1));
    expect(nth(api.called(`POST ${AT}/questions`), 0).body).toMatchObject({ text: a.text, known_id: a.id });
  });

  it("shows the question in its place once it is added, the focus on the assumption", async () => {
    const q = question({ text: "Is there more than one actor?", hypothesis_id: h.id });
    let a = assumption();
    const add = () => {
      a = { ...a, question: asTest(q) };
      return q;
    };
    await open({ decides: true, assumptions: () => [a], routes: { [`POST ${PLAN}/questions`]: add } });
    await userEvent.click(turn("Turn into a question"));
    await under();
    await userEvent.click(dialog().getByRole("button", { name: "Add" }));

    expect(await within(item()).findByRole("link", { name: q.text })).toBeInTheDocument();
    expect(within(item()).queryByRole("button", { name: /question$/ })).not.toBeInTheDocument();
    await waitFor(() => expect(within(item()).getByText(a.text)).toHaveFocus()); // the button pressed is gone
  });

  it("keeps what was written when it is refused, and says why", async () => {
    const refused = reply(409, { detail: "A question already tests the assumption" });
    await open({ decides: true, routes: { [`POST ${PLAN}/questions`]: refused } });

    await userEvent.click(turn("Turn into a question"));
    await userEvent.type(words(), " Really?");
    await under();
    await userEvent.click(dialog().getByRole("button", { name: "Add" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("A question already tests the assumption"));
    expect(words()).toHaveValue("Only one actor is in. Really?");
  });

  it("gives the focus back when it is let go of", async () => {
    await open();
    turn("Suggest a question").focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(turn("Suggest a question")).toHaveFocus();
  });

  it("waits until what the question can sit under has loaded", async () => {
    const slow = held(planList({ hypotheses: [h] }));
    mockApi({
      [`GET ${PLAN}`]: { ...recorded, assumptions: [assumption()] },
      [`GET ${PLAN}/list`]: slow.handler,
      [`GET ${PLAN}/requirements`]: requirements,
    });
    renderPage(<TeamPlan source={source} />, { me: hunter });

    expect(await screen.findByText("Nothing tests it yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest a question" })).not.toBeInTheDocument();
    slow.release(0);
    expect(await screen.findByRole("button", { name: "Suggest a question" })).toBeInTheDocument();
  });

  it("isn't offered on a fact, nor on an assumption that is ruled out", async () => {
    const out = assumption({ ruled_out: { by: { id: "usr_x", name: "Ian" }, at: new Date().toISOString() } });
    await open({ assumptions: [out] });

    for (const name of ["Facts", "Assumptions"]) {
      const here = within(screen.getByRole("list", { name }));
      expect(here.queryByRole("button", { name: "Suggest a question" })).not.toBeInTheDocument();
      expect(here.queryByText("Nothing tests it yet")).not.toBeInTheDocument();
    }
  });

  it("says where an assumption comes from too", async () => {
    await open({ assumptions: [assumption({ source: "The backup console" })] });

    expect(item()).toHaveTextContent(/The backup console.*Nothing tests it yet.*Suggest a question/);
  });
});

describe("An assumption that a question tests", () => {
  const q = question({ text: "Is there more than one actor?", hypothesis_id: h.id });

  it.each([
    { where: "Open", q },
    { where: "Answered", q: { ...q, ...answered() } },
    { where: "Waiting for approval", q: { ...q, state: "suggested" as const } },
  ])("shows it, and where it stands: $where", async (c) => {
    await open({ assumptions: [assumption({ question: asTest(c.q) })] });

    expect(item()).toHaveTextContent(`Tested by${c.q.text}· ${c.where}`);
    expect(item()).not.toHaveTextContent("Nothing tests it yet");
  });

  it("leads to it in the list, which shows the whole plan as it was arranged", async () => {
    const list = planList({ hypotheses: [h], questions: [{ ...q, ...answered() }] });
    const tested = assumption({ question: asTest(q) });
    await open({ assumptions: [tested], list, at: "?view=priority&open=1" });
    expect(screen.getByText("No question is still open")).toBeInTheDocument();

    await userEvent.click(within(item()).getByRole("link", { name: q.text }));

    // it was filtered out, and is answered, so it is folded away by priority
    const row = await screen.findByText(q.text, { selector: ".plan-q-text" });
    await waitFor(() => expect(row).toHaveFocus());
    expect(address()).toBe(`?view=priority#${q.id}`);
  });

  it("leads to it again, by keyboard, after something else had the focus", async () => {
    const list = heaviestPlanList();
    const asked = nth(list.questions, 200);
    await open({ assumptions: [assumption({ question: asTest(asked) })], list });
    const link = within(item()).getByRole("link", { name: asked.text });
    const row = () => screen.getByText(asked.text, { selector: ".plan-q-text" });
    link.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(row()).toHaveFocus());

    await userEvent.click(screen.getByRole("button", { name: "Fold every tactic" }));
    expect(screen.queryByText(asked.text, { selector: ".plan-q-text" })).not.toBeInTheDocument();
    link.focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(row()).toHaveFocus());
  });

  it("still shows it once it is ruled out", async () => {
    const out = { by: { id: "usr_x", name: "Ian" }, at: new Date().toISOString() };
    await open({ assumptions: [assumption({ ruled_out: out, question: asTest(q) })] });

    expect(item()).toHaveTextContent(/Ruled out/);
    expect(within(item()).getByRole("link", { name: q.text })).toBeInTheDocument();
  });

  it("shows the whole of a long one as its tooltip", async () => {
    const long = `${UNBROKEN} ${"and more ".repeat(60)}`.trim();
    await open({ assumptions: [assumption({ question: { ...asTest(q), text: long } })] });

    expect(within(item()).getByRole("link")).toHaveAttribute("title", long);
  });
});
