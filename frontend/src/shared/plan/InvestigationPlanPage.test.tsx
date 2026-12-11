// A question's investigation plan as it is read (SPEC 2.21): its states, what each reader may do, and its answer. Writing
// on it is tested in TechEditing.test.tsx and TechResults.test.tsx.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InvestigationPlan } from "@shared/types";
import { held } from "../../test/held";
import {
  investigationPlan,
  RECORDED,
  techAnswer,
  techQuestion,
  techSource,
  techStep,
} from "../../test/investigationPlan";
import { answered, LEE, question, reopened, requirementIds, underRequirement, worked } from "../../test/planList";
import { failOnce, latestToast, nth, reply } from "../../test/render";
import { AT, PLAN } from "./planTestKit";
import { editor, grid, openQuestion, PQ, ROWS, stepRow, techListed, techRow } from "./techTestKit";

const LONG_WORD = "x".repeat(80);

/** The question, its answer and what may be done with it. */
async function answerPanel(name = "Answer"): Promise<HTMLElement> {
  return screen.findByRole("region", { name });
}

/** Every control on the page but its links, Show more and the glossary's terms. */
function controls(): string[] {
  const found = [...screen.queryAllByRole("button"), ...screen.queryAllByRole("textbox")];
  return found
    .map((el) => el.getAttribute("aria-label") ?? el.textContent)
    .filter((name) => name !== "Investigation plan");
}

function withQuestion(o: Parameters<typeof question>[0], plan: Partial<InvestigationPlan> = {}): InvestigationPlan {
  return investigationPlan([], { question: question({ id: PQ, ...o }), ...plan });
}

describe("A question's investigation plan", () => {
  it("shows the question, what it sits under, and where it stands", async () => {
    const { question: q, hypothesis } = RECORDED.hunter;
    const api = openQuestion();

    await grid();

    expect(screen.getByRole("heading", { level: 1, name: q.text })).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Where this question is" });
    expect(crumbs).toHaveTextContent(`Plan · Blue team 1Collection${hypothesis!.text}`);
    const head = crumbs.parentElement!;
    expect(head).toHaveTextContent("Priority: High");
    expect(head).toHaveTextContent("Status: Reopened");
    expect(head).toHaveTextContent("Owner: You");
    expect(
      within(screen.getByRole("list", { name: "Requirements it would help answer" })).getByText("Requirement 1"),
    ).toBeInTheDocument();
    expect(api.unmatched).toEqual([]);
  });

  it("is in progress while an open investigation works it", async () => {
    openQuestion({ plan: withQuestion({ investigations: [worked({ status: "open" })] }) });

    await grid();

    const head = screen.getByRole("navigation", { name: "Where this question is" }).parentElement!;
    expect(head).toHaveTextContent("Status: In progress");
  });

  it("shows each technical question: its words, why, TTPs, sources, queries, results and answer", async () => {
    openQuestion();

    await grid();

    expect(techListed()).toEqual(RECORDED.hunter.rows.map((t) => t.text));
    expect(
      screen.getByText(
        "4 technical questions · 1 answered · 7 queries and actions: 1 found something, 1 nothing found, 1 done, " +
          "1 couldn't check, 1 running, 2 not started",
      ),
    ).toBeInTheDocument();
    const [shares, archives, reads, zip] = RECORDED.hunter.rows.map((t) => techRow(t.text));
    expect(shares).toHaveTextContent("Why: Staging needs a place the actor's account can write to.");
    expect(shares).toHaveTextContent("Answer: 14 shares. Every user can write to three of them.Lee Park,");
    expect(within(shares!).getByText("Answered")).toBeInTheDocument();
    expect(within(archives!).getByText("T1074.002")).toBeInTheDocument();
    expect(within(archives!).getByText("In progress")).toBeInTheDocument();
    expect(within(archives!).getByText("File-share auditing is off")).toBeInTheDocument();
    expect(within(reads!).getByText("Open")).toBeInTheDocument();
    expect(within(zip!).getAllByRole("list", { name: "Queries and actions on EDR, process events" })).toHaveLength(1);
    const found = within(archives!).getByText("Found something").closest("li")!;
    expect(found).toHaveTextContent("Looking forArchives in folders that users do not normally write to");
    expect(found).toHaveTextContent("3 archives in \\\\FS-01\\Finance\\tmp, written by j.morenoLee Park,");
    for (const label of ["Done", "Running", "Couldn't check", "Nothing found"])
      expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getAllByText("Not started")).toHaveLength(2);
  });

  it("says what a TTP is called, when the server knows", async () => {
    const ttps = [
      { id: "T1566.001", name: "Spearphishing Attachment" },
      { id: "T9999", name: null },
    ];
    openQuestion({ plan: investigationPlan([techQuestion({ ttps })]) });

    await grid();

    expect(screen.getByText("T1566.001")).toHaveAttribute("title", "Spearphishing Attachment");
    expect(screen.getByText("T1566.001").closest("li")).toHaveTextContent("T1566.001: Spearphishing Attachment");
    expect(screen.getByText("T9999").closest("li")).toHaveTextContent(/^T9999$/);
  });

  it("keeps a query's line breaks", async () => {
    const what = 'file_create path:"\\\\FS-02\\*"\n| stats count by folder\n| where count > 200';
    openQuestion({
      plan: investigationPlan([techQuestion({ sources: [techSource({ steps: [techStep({ what })] })] })]),
    });

    await grid();

    expect(document.querySelector(".plan-tech-query")!.textContent).toBe(what);
  });

  it("says who recorded a result only once somebody did", async () => {
    const at = new Date().toISOString();
    const steps = [
      techStep({ what: "taken back", outcome: "todo", by: LEE, at }),
      techStep({ what: "ran", outcome: "done", by: LEE, at }),
    ];
    openQuestion({ plan: investigationPlan([techQuestion({ sources: [techSource({ steps })] })]) });

    await grid();

    expect(stepRow("taken back")).not.toHaveTextContent("Lee Park");
    expect(stepRow("ran")).toHaveTextContent("Lee Park, just now");
  });

  it("shows a technical question with nowhere to look, and a source with nothing to run", async () => {
    const rows = [
      techQuestion({ text: "Nowhere yet?", sources: [] }),
      techQuestion({ text: "Nothing yet?", sources: [techSource({ steps: [] })] }),
    ];
    openQuestion({ plan: investigationPlan(rows) });

    await grid();

    expect(techRow("Nowhere yet?")).toHaveTextContent("No sources yet.");
    expect(techRow("Nothing yet?")).toHaveTextContent("No query or action yet.");
    await userEvent.click(screen.getByRole("button", { name: "Add a query or action on EDR" }));
    expect(within(editor()).getByRole("textbox", { name: "Technical question 2" })).toHaveValue("Nothing yet?");
  });

  it("holds its shape with long words: they are all there", async () => {
    const step = techStep({ what: LONG_WORD, looking_for: LONG_WORD, note: LONG_WORD, outcome: "found", by: LEE });
    const row = techQuestion({
      text: LONG_WORD,
      why: LONG_WORD,
      sources: [techSource({ name: LONG_WORD, gap: LONG_WORD, steps: [step] })],
      ...techAnswer(LONG_WORD),
    });
    openQuestion({ plan: investigationPlan([row], { question: question({ text: LONG_WORD }) }) });

    await grid();

    expect(document.body.textContent.split(LONG_WORD).length - 1).toBeGreaterThanOrEqual(9);
  });

  it("folds a technical question with many queries, and shows them all when asked", async () => {
    const steps = (from: number) =>
      Array.from({ length: 10 }, (_, i) =>
        techStep({ what: `query ${from + i}`, outcome: i === 4 ? "found" : "nothing" }),
      );
    const sources = [techSource({ name: "EDR", steps: steps(1) }), techSource({ name: "Proxy", steps: steps(11) })];
    openQuestion({ plan: investigationPlan([techQuestion({ text: "Many?", sources })]) });
    await grid();

    expect(document.querySelectorAll(".plan-tech-step")).toHaveLength(8);
    expect(techRow("Many?")).not.toHaveTextContent("Proxy");
    // a finding among those put away isn't lost sight of
    expect(techRow("Many?")).toHaveTextContent("Not shown: 1 found something, 11 nothing found");
    await userEvent.click(screen.getByRole("button", { name: "Show all 20 queries and actions" }));

    expect(document.querySelectorAll(".plan-tech-step")).toHaveLength(20);
    expect(techRow("Many?")).not.toHaveTextContent("Not shown");
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(document.querySelectorAll(".plan-tech-step")).toHaveLength(8);
  });

  it("shows fifty technical questions", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => techQuestion({ text: `Question ${i + 1}?` }));
    openQuestion({ plan: investigationPlan(rows) });

    await grid();

    expect(techListed()).toEqual(rows.map((t) => t.text));
    expect(
      screen.getByText("50 technical questions · 0 answered · 50 queries and actions: 50 not started"),
    ).toBeInTheDocument();
  });
});

describe("An investigation plan that isn't there to show", () => {
  it("says that it is loading", async () => {
    const rows = held(RECORDED.hunter);
    openQuestion({ plan: rows.handler });

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    rows.release(0);
    expect(await grid()).toBeInTheDocument();
  });

  it("says why it didn't load, and loads when asked again", async () => {
    openQuestion({ plan: failOnce(RECORDED.hunter) });

    expect(await screen.findByText("Could not load the investigation plan")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await grid()).toBeInTheDocument();
  });

  it("says when the question isn't on the plan, with the way back", async () => {
    openQuestion({ plan: () => reply(404, { detail: "The question was not found" }) });

    expect(await screen.findByText("Question not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the plan" })).toHaveAttribute(
      "href",
      `/w/${AT.split("/")[2]!}/plan#${PQ}`,
    );
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("says when the question still waits for approval", async () => {
    openQuestion({ plan: () => reply(409, { detail: "Approve the suggested question first" }) });

    expect(await screen.findByText("This question waits for approval")).toBeInTheDocument();
    expect(screen.getByText(/once Management or the Fusion cell approves it/)).toBeInTheDocument();
  });

  it("shows what it has when the requirements don't load", async () => {
    openQuestion({ routes: { [`GET ${PLAN}/requirements`]: () => reply(500, { detail: "Server error" }) } });

    expect(await grid()).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Requirements it would help answer" })).not.toBeInTheDocument();
  });
});

describe("An investigation plan with no technical questions", () => {
  it("has the team write the first one", async () => {
    openQuestion({ plan: investigationPlan([]) });

    const section = within(await grid());

    expect(section.getByText("No technical questions yet")).toBeInTheDocument();
    expect(section.getByText(/Write the first one below/)).toBeInTheDocument();
    expect(section.getByRole("textbox", { name: "Technical question" })).toBeInTheDocument();
  });

  it("tells Management who writes them", async () => {
    openQuestion({ plan: investigationPlan([], { works: false, decides: true, orders: true }) });

    const section = within(await grid());

    expect(section.getByText(/The team writes them here/)).toBeInTheDocument();
    expect(section.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("What a reader may do on an investigation plan", () => {
  it("is for Management to read it, answer the question and say who owns it: no control it can't use", async () => {
    openQuestion({ plan: RECORDED.management });

    await grid();

    expect(controls()).toEqual(["Change the owner", "Answer again"]);
  });

  it("is for the team's lead to work on it, and choose who owns the question", async () => {
    openQuestion();

    await grid();

    expect(controls()).not.toContain("Answer again");
    expect(controls()).toEqual(
      expect.arrayContaining(["Change the owner", "Add a technical question", "Record the result", "Edit the answer"]),
    );
  });

  it("is for a hunter to work on it, and not to choose who owns the question", async () => {
    openQuestion({ plan: { ...RECORDED.hunter, orders: false } });

    await grid();

    expect(controls()).not.toContain("Change the owner");
    expect(screen.getAllByRole("button", { name: "Edit the technical question" })).toHaveLength(4);
  });

  it("is for the Intel cell to do all of it", async () => {
    openQuestion({ plan: RECORDED.intel });

    await grid();

    expect(controls()).toEqual(
      expect.arrayContaining(["Change the owner", "Answer again", "Add a technical question", "Record the result"]),
    );
  });

  it.each([
    ["a hunter", { works: true, decides: false }, {}, "Add a technical question"],
    ["the Intel cell, until the question is answered", { works: true, decides: true }, {}, "Write the answer"],
    ["the Intel cell, once it is", { works: true, decides: true }, answered(), "Add a technical question"],
    ["Management", { works: false, decides: true }, {}, "Write the answer"],
  ])("has one primary button for %s", async (_, may, q, primary) => {
    openQuestion({ plan: withQuestion(q, may) });

    await grid();

    const found = Array.from(document.querySelectorAll(".btn-primary")).map((b) => b.textContent);
    expect(found).toEqual([primary]);
  });
});

describe("The question's answer", () => {
  it("is said to be missing, with how far the technical questions have come and who writes it", async () => {
    openQuestion({ plan: withQuestion({ rows: 4, rows_answered: 1 }) });

    expect(await answerPanel()).toHaveTextContent(
      "Not answered yet. 1 of 4 technical questions answered so far. Management or the Fusion cell writes the answer from " +
        "what the team finds.",
    );
  });

  it("is shown with who gave it, and can be said not to answer the question by anyone", async () => {
    const api = openQuestion({
      plan: withQuestion(answered("No, only j.moreno did.")),
      routes: { [`POST ${PLAN}/questions/:pq/reopen`]: {} },
    });

    const panel = await answerPanel();
    expect(panel).toHaveTextContent("No, only j.moreno did.Mara Okafor, 2h ago");
    await userEvent.click(within(panel).getByRole("button", { name: "Not actually answered…" }));
    const dialog = within(screen.getByRole("dialog", { name: "Not actually answered" }));
    await userEvent.type(dialog.getByRole("textbox"), "One mailbox was searched");
    await userEvent.click(dialog.getByRole("button", { name: "Reopen the question" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Question reopened"));
    expect(nth(api.called(`POST ${AT}/questions/${PQ}/reopen`), 0).body).toEqual({ why: "One mailbox was searched" });
  });

  it("is the earlier one while the question is reopened, with why it was", async () => {
    openQuestion({ plan: withQuestion(reopened("Only FS-01 was searched.")) });

    const panel = await answerPanel("Earlier answer");

    expect(within(panel).getByRole("heading", { name: "Earlier answer" })).toBeInTheDocument();
    expect(panel).toHaveTextContent("Not actually answered: Only FS-01 was searched.");
    expect(panel).toHaveTextContent("Management or the Fusion cell writes the answer from what the team finds.");
    expect(panel).not.toHaveTextContent("Not answered yet.");
    expect(within(panel).queryByRole("button")).not.toBeInTheDocument(); // a hunter has nothing to do about it here
  });

  it("is written by someone who decides, through the plan's own dialog", async () => {
    const api = openQuestion({
      plan: withQuestion({}, { works: false, decides: true }),
      routes: { [`POST ${PLAN}/questions/:pq/answer`]: {} },
    });

    await userEvent.click(within(await answerPanel()).getByRole("button", { name: "Write the answer" }));
    const dialog = within(screen.getByRole("dialog", { name: "Write the answer" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Answer" }), "No.");
    await userEvent.click(dialog.getByRole("button", { name: "Save the answer" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Answer saved"));
    expect(nth(api.called(`POST ${AT}/questions/${PQ}/answer`), 0).body).toEqual({ text: "No." });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write the answer" })).toHaveFocus();
  });

  it("has the owner chosen by someone who orders the questions", async () => {
    openQuestion({ routes: { [`GET ${PLAN}/people`]: [LEE, { id: "usr_alice", name: "Alice Hunter" }] } });
    await grid();

    await userEvent.click(screen.getByRole("button", { name: "Change the owner" }));

    const dialog = screen.getByRole("dialog", { name: "Change the owner" });
    expect(await within(dialog).findByRole("option", { name: "Alice Hunter" })).toBeInTheDocument();
  });
});

describe("Where the question is on the plan", () => {
  it("is under a requirement, by its place on the list", async () => {
    openQuestion({ plan: withQuestion(underRequirement(2)) });

    await grid();

    const crumbs = screen.getByRole("navigation", { name: "Where this question is" });
    expect(crumbs).toHaveTextContent(/^Plan · Blue team 1Requirement 2/);
  });

  it("is under a requirement that has closed", async () => {
    const [id] = requirementIds(1);
    openQuestion({ plan: withQuestion({ requirement: { id: id!, text: "Old one?", on_list: false } }) });

    await grid();

    expect(screen.getByRole("navigation", { name: "Where this question is" })).toHaveTextContent(
      "Requirement closedOld one?",
    );
  });

  it("is where the link back goes: to the question on the plan", async () => {
    openQuestion();
    await grid();

    expect(screen.getByRole("link", { name: "Plan · Blue team 1" }).getAttribute("href")).toMatch(
      new RegExp(`^/w/ws_[^/]+/plan#${PQ}$`),
    );
  });
});

describe("The technical question that the address names", () => {
  const target = nth(RECORDED.hunter.rows, 2);

  it("is scrolled to, under what stays at the top, marked, and given the focus", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    openQuestion({ hash: `#${target.id}` });

    await grid();

    const row = techRow(target.text);
    expect(scrolled.mock.contexts.at(-1)).toBe(row);
    expect(scrolled.mock.lastCall).toEqual([{ block: "start" }]);
    expect(row).toHaveClass("addressed");
    expect(within(row).getByText("Linked here")).toBeInTheDocument();
    expect(screen.getAllByText("Linked here")).toHaveLength(1);
    expect(row.querySelector(".plan-tech-text")).toHaveFocus();
  });

  it("isn't scrolled to again, or given the focus again, when the plan changes", async () => {
    let rows = RECORDED.hunter.rows;
    const api = openQuestion({ plan: () => ({ ...RECORDED.hunter, rows }), hash: `#${target.id}` });
    await grid();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    const button = screen.getByRole("button", { name: "Add a technical question" });
    button.focus();
    rows = rows.map((t) => (t.id === target.id ? { ...t, why: "Because" } : t));

    await api.reload();

    await waitFor(() => expect(techRow(target.text)).toHaveTextContent("Why: Because"));
    expect(button).toHaveFocus();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("is none of them when the address names one that isn't here", async () => {
    openQuestion({ hash: "#prw_gone" });

    await grid();

    expect(screen.queryByText("Linked here")).not.toBeInTheDocument();
  });

  it("is none, and the page starts at its top, when the address names none", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    openQuestion();

    await grid();

    expect(scrolled).toHaveBeenCalledOnce();
    expect(scrolled.mock.contexts[0]).toHaveClass("plan-page");
  });
});

describe("A question that leaves the plan while it is open", () => {
  it("says so, and offers nothing more to do, with what it has still there to read", async () => {
    let gone = false;
    const api = openQuestion({
      plan: () => (gone ? reply(404, { detail: "The question was not found" }) : RECORDED.hunter),
    });
    await grid();
    gone = true;

    await api.reload();

    expect(await screen.findByText("This question is no longer on the plan.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "go back to the plan" })).toBeInTheDocument();
    expect(techListed()).toEqual(RECORDED.hunter.rows.map((t) => t.text));
    expect(controls()).toEqual([]);
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("keeps an answer that is being written to it, to be copied", async () => {
    let gone = false;
    const api = openQuestion({
      plan: () => (gone ? reply(404, { detail: "The question was not found" }) : withQuestion({}, { decides: true })),
    });
    await userEvent.click(within(await answerPanel()).getByRole("button", { name: "Write the answer" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Answer" }), "No, only one.");
    gone = true;

    await api.reload();

    expect(await screen.findByText("This question is no longer on the plan.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("No, only one.");
  });

  it("goes on as before after a failure that says nothing of it", async () => {
    let down = false;
    const api = openQuestion({ plan: () => (down ? reply(500, { detail: "Server error" }) : RECORDED.hunter) });
    await grid();
    down = true;

    await api.reload();

    expect(screen.queryByText("This question is no longer on the plan.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a technical question" })).toBeInTheDocument();
    expect(api.called(`GET ${ROWS.replace(":ws", AT.split("/")[2]!).replace(":pq", PQ)}`)).toHaveLength(2);
  });
});
