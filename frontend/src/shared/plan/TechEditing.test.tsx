// Writing the technical questions of an investigation plan (SPEC 2.21): adding one in the line at the grid's foot, and
// editing and removing one in its place. Two people at one technical question are in TechConflicts.test.tsx.
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TechQuestion } from "@shared/types";
import { held } from "../../test/held";
import { investigationPlan, techQuestion, techSource, techStep } from "../../test/investigationPlan";
import { latestToast, nth, reply } from "../../test/render";
import { AT } from "./planTestKit";
import {
  asksToDiscard,
  editor,
  editTech,
  entry,
  entryBox,
  grid,
  openQuestion,
  ROW,
  ROWS,
  ROWS_AT,
  sentOnce,
  techListed,
  techRow,
} from "./techTestKit";

const ZIP = techStep({ id: "pst_zip", what: "ext:zip", looking_for: "Archives", outcome: "found", note: "Three" });
const RAR = techStep({ id: "pst_rar", what: "ext:rar", looking_for: "" });
const EDR = techSource({ id: "psc_edr", name: "EDR", steps: [ZIP, RAR] });
const STORED = techQuestion({
  id: "prw_1",
  text: "Any archives?",
  why: "They pack",
  ttps: [{ id: "T1074", name: null }],
  sources: [EDR],
  version: 4,
});
const OTHER = techQuestion({ id: "prw_2", text: "Any uploads?", sources: [] });
const PLAN_OF_TWO = investigationPlan([STORED, OTHER]);
const SAVED_AT = `${AT}/rows/prw_1`;

/** What saving `STORED` sends when nothing in it is changed. */
const SENT = {
  version: 4,
  text: "Any archives?",
  why: "They pack",
  ttps: ["T1074"],
  sources: [
    {
      id: "psc_edr",
      name: "EDR",
      gap: "",
      steps: [
        { id: "pst_zip", what: "ext:zip", looking_for: "Archives" },
        { id: "pst_rar", what: "ext:rar", looking_for: "" },
      ],
    },
  ],
};

/** The page on two technical questions; saving and adding one answer with it. */
function openTwo(routes: Record<string, unknown> = {}) {
  return openQuestion({ plan: PLAN_OF_TWO, routes: { [`PUT ${ROW}`]: STORED, ...routes } });
}

const box = (name: string): HTMLElement => within(editor()).getByRole("textbox", { name });
const button = (name: string): HTMLElement => within(editor()).getByRole("button", { name });

describe("Adding a technical question", () => {
  it("takes its words alone, with Enter, and starts the next one", async () => {
    const rows: TechQuestion[] = [];
    const api = openQuestion({
      plan: () => investigationPlan(rows),
      routes: { [`POST ${ROWS}`]: () => (rows.push(techQuestion({ text: "Any archives?" })), nth(rows, 0)) },
    });
    await grid();

    await userEvent.click(screen.getByRole("button", { name: "Add a technical question" }));
    await userEvent.keyboard("Any archives?{Enter}");

    await waitFor(() => expect(techListed()).toEqual(["Any archives?"]));
    expect(sentOnce(api, `POST ${ROWS_AT}`)).toEqual({ text: "Any archives?", why: "", ttps: [], sources: [] });
    expect(entryBox("Technical question")).toHaveValue("");
    expect(entryBox("Technical question")).toHaveFocus();
  });

  it("is done from the keyboard across the line: Tab from box to box, the query's line breaks kept", async () => {
    const api = openTwo({ [`POST ${ROWS}`]: STORED });
    await grid();

    entryBox("Technical question").focus();
    await userEvent.keyboard("Any archives?{Tab}t1074, T1560.001{Tab}EDR{Tab}ext:zip{Shift>}{Enter}{/Shift}| count");
    await userEvent.keyboard("{Tab}Archives{Enter}");

    await waitFor(() => expect(entryBox("Technical question")).toHaveValue(""));
    expect(sentOnce(api, `POST ${ROWS_AT}`)).toEqual({
      text: "Any archives?",
      why: "",
      ttps: ["T1074", "T1560.001"],
      sources: [{ name: "EDR", gap: "", steps: [{ what: "ext:zip\n| count", looking_for: "Archives" }] }],
    });
    expect(entryBox("Technical question")).toHaveFocus(); // for the next one
  });

  it("opens it for more sources and queries with Ctrl+Enter", async () => {
    const added = techQuestion({ id: "prw_new", text: "Any uploads out?" });
    let rows = [STORED];
    openQuestion({
      plan: () => investigationPlan(rows),
      routes: { [`POST ${ROWS}`]: () => ((rows = [STORED, added]), added) },
    });
    await grid();

    await userEvent.type(entryBox("Technical question"), "Any uploads out?{Control>}{Enter}{/Control}");

    expect(await screen.findByRole("listitem", { name: "Editing technical question 2" })).toBeInTheDocument();
    expect(box("Technical question 2")).toHaveValue("Any uploads out?");
    expect(box("Technical question 2")).toHaveFocus();
  });

  it.each([
    ["no words", { Source: "EDR" }, "Write the technical question.", "Technical question"],
    [
      "a query with no source",
      { "Technical question": "Any?", "Query or action": "x" },
      "Name the source to look in.",
      "Source",
    ],
    [
      "a source with nothing to run",
      { "Technical question": "Any?", Source: "EDR", "Looking for": "x" },
      /^Write what/,
      "Query or action",
    ],
    ["a TTP that isn't one", { "Technical question": "Any?", TTP: "T1" }, /^Write a TTP .* and not “T1”/, "TTP"],
  ])("is refused with %s, saying what to do and where, and keeps what was typed", async (_, typed, problem, wrong) => {
    const api = openTwo();
    await grid();

    for (const [name, text] of Object.entries(typed)) await userEvent.type(entryBox(name), text);
    await userEvent.keyboard("{Enter}");

    expect(within(entry()).getByText(problem)).toBeInTheDocument();
    for (const [name, text] of Object.entries(typed)) expect(entryBox(name)).toHaveValue(text);
    expect(entryBox(wrong)).toHaveFocus();
    const invalid = within(entry())
      .getAllByRole("textbox")
      .filter((b) => b.getAttribute("aria-invalid") === "true");
    expect(invalid).toEqual([entryBox(wrong)]);
    expect(api.called(`POST ${ROWS_AT}`)).toHaveLength(0);
    await userEvent.keyboard("y");
    expect(within(entry()).queryByText(problem)).not.toBeInTheDocument();
    expect(entryBox(wrong)).not.toBeInvalid();
  });

  it("keeps what was typed when the server refuses it, and says why", async () => {
    openTwo({ [`POST ${ROWS}`]: () => reply(409, { detail: "Keep to 50 technical questions: remove one first" }) });
    await grid();

    await userEvent.type(entryBox("Technical question"), "One more?{Enter}");

    await waitFor(() => expect(latestToast()).toHaveTextContent("Keep to 50 technical questions: remove one first"));
    expect(entryBox("Technical question")).toHaveValue("One more?");
  });

  it("is sent once however often Enter is pressed", async () => {
    const add = held(STORED);
    openTwo({ [`POST ${ROWS}`]: add.handler });
    await grid();

    await userEvent.type(entryBox("Technical question"), "Any?{Enter}{Enter}{Enter}");

    expect(add.calls).toHaveLength(1);
    add.release(0);
    await waitFor(() => expect(entryBox("Technical question")).toHaveValue(""));
  });

  it("keeps what is typed as the plan changes, with the focus", async () => {
    let rows = [STORED];
    const api = openQuestion({ plan: () => investigationPlan(rows) });
    await grid();
    await userEvent.type(entryBox("Query or action"), "ext:7z");
    rows = [STORED, OTHER];

    await api.reload();

    await waitFor(() => expect(techListed()).toEqual(["Any archives?", "Any uploads?"]));
    expect(entryBox("Query or action")).toHaveValue("ext:7z");
    expect(entryBox("Query or action")).toHaveFocus();
  });
});

describe("Editing a technical question", () => {
  it("opens in its place with all of it, and the cursor in its words", async () => {
    openTwo();
    await grid();

    await editTech("Any archives?");

    expect(box("Technical question 1")).toHaveValue("Any archives?");
    expect(box("Technical question 1")).toHaveFocus();
    expect(box("Why it is asked (optional)")).toHaveValue("They pack");
    expect(box("TTPs (optional)")).toHaveValue("T1074");
    expect(box("Source")).toHaveValue("EDR");
    expect(box("What is missing from it (optional)")).toHaveValue("");
    expect(box("Query or action 1 on EDR")).toHaveValue("ext:zip");
    expect(box("Looking for 1 on EDR")).toHaveValue("Archives");
    expect(box("Query or action 2 on EDR")).toHaveValue("ext:rar");
    expect(within(editor()).getByText("Found something")).toBeInTheDocument(); // what would go with the query
    expect(techRow("Any uploads?")).toBeInTheDocument();
    expect(button("Save")).toBeDisabled(); // nothing is changed yet
  });

  it("saves all of it, over the version that was read, and gives the focus back to it", async () => {
    let now = STORED;
    const api = openQuestion({
      plan: () => investigationPlan([now, OTHER]),
      routes: { [`PUT ${ROW}`]: () => (now = { ...STORED, text: "Any archives at all?", version: 5 }) },
    });
    await grid();

    await editTech("Any archives?");
    await userEvent.clear(box("Technical question 1"));
    await userEvent.type(box("Technical question 1"), " Any archives at all? ");
    await userEvent.type(box("TTPs (optional)"), ", t1560.001");
    await userEvent.click(button("Save"));

    await waitFor(() => expect(techListed()).toEqual(["Any archives at all?", "Any uploads?"]));
    expect(sentOnce(api, `PUT ${SAVED_AT}`)).toEqual({
      ...SENT,
      text: "Any archives at all?",
      ttps: ["T1074", "T1560.001"],
    });
    expect(screen.getByText("Any archives at all?", { selector: ".plan-tech-text" })).toHaveFocus();
  });

  it("is done from the keyboard alone: another source and its queries, saved with Ctrl+Enter", async () => {
    const api = openTwo();
    await grid();

    await editTech("Any archives?");
    button("Add a source").focus();
    await userEvent.keyboard("{Enter}");
    expect(within(editor()).getAllByRole("textbox", { name: "Source" })[1]).toHaveFocus();
    await userEvent.keyboard("Proxy{Tab}Kept for 7 days{Tab}{Tab}dest=*{Tab}Uploads{Enter}");
    expect(box("Query or action 2 on Proxy")).toHaveFocus();
    await userEvent.keyboard("src=10.0.0.1{Control>}{Enter}{/Control}");

    await waitFor(() => expect(screen.queryByRole("listitem", { name: /^Editing/ })).not.toBeInTheDocument());
    const sent = sentOnce(api, `PUT ${SAVED_AT}`) as typeof SENT;
    expect(sent.sources).toEqual([
      ...SENT.sources,
      {
        name: "Proxy",
        gap: "Kept for 7 days",
        steps: [
          { what: "dest=*", looking_for: "Uploads" },
          { what: "src=10.0.0.1", looking_for: "" },
        ],
      },
    ]);
  });

  it("starts another query with Enter in what one looks for, when that one is written", async () => {
    openTwo();
    await grid();
    await editTech("Any archives?");

    await userEvent.click(button("Add a query or action on EDR"));
    expect(box("Query or action 3 on EDR")).toHaveFocus();
    await userEvent.type(box("Looking for 3 on EDR"), "x{Enter}");

    expect(within(editor()).queryByRole("textbox", { name: "Query or action 4 on EDR" })).not.toBeInTheDocument();
    expect(box("Looking for 3 on EDR")).toHaveValue("x");
    await userEvent.type(box("Query or action 3 on EDR"), "ext:7z");
    await userEvent.type(box("Looking for 3 on EDR"), "{Enter}");
    expect(box("Query or action 4 on EDR")).toHaveFocus();
  });

  it("takes sources and queries out", async () => {
    const api = openTwo();
    await grid();
    await editTech("Any archives?");

    await userEvent.click(button("Remove query or action 1 on EDR"));
    await userEvent.click(button("Save"));

    await waitFor(() => expect(api.called(`PUT ${SAVED_AT}`)).toHaveLength(1));
    expect((sentOnce(api, `PUT ${SAVED_AT}`) as typeof SENT).sources).toEqual([
      { id: "psc_edr", name: "EDR", gap: "", steps: [{ id: "pst_rar", what: "ext:rar", looking_for: "" }] },
    ]);
  });

  it("keeps a pasted query's line breaks, however long", async () => {
    const query = Array.from({ length: 200 }, (_, i) => `| line ${i}`).join("\n");
    const api = openTwo();
    await grid();
    await editTech("Any archives?");

    fireEvent.change(box("Query or action 2 on EDR"), { target: { value: query } });
    await userEvent.click(button("Save"));

    await waitFor(() => expect(api.called(`PUT ${SAVED_AT}`)).toHaveLength(1));
    const sent = sentOnce(api, `PUT ${SAVED_AT}`) as typeof SENT;
    expect(nth(nth(sent.sources, 0).steps, 1).what).toBe(query);
  });

  it("says what is missing before it can be saved, and keeps all that was typed", async () => {
    const api = openTwo();
    await grid();
    await editTech("Any archives?");

    await userEvent.clear(box("Source"));

    expect(within(editor()).getByText("Name every source.")).toBeInTheDocument();
    expect(button("Save")).toBeDisabled();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(api.called(`PUT ${SAVED_AT}`)).toHaveLength(0);
  });

  it("keeps all that was typed when the server refuses it, and says why", async () => {
    openTwo({ [`PUT ${ROW}`]: () => reply(422, { detail: "Keep why it is asked to 2000 characters" }) });
    await grid();
    await editTech("Any archives?");

    await userEvent.type(box("Why it is asked (optional)"), " files");
    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Keep why it is asked to 2000 characters"));
    expect(box("Why it is asked (optional)")).toHaveValue("They pack files");
    expect(button("Save")).toBeEnabled();
  });

  it("keeps what is being typed as the plan changes under it, with the focus", async () => {
    let rows = [STORED, OTHER];
    const api = openQuestion({ plan: () => investigationPlan(rows) });
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Why it is asked (optional)"), " files");
    rows = [techQuestion({ text: "A new one above?" }), STORED, { ...OTHER, text: "Any uploads anywhere?" }];

    await api.reload();

    await waitFor(() => expect(techListed()).toEqual(["A new one above?", "Any uploads anywhere?"]));
    expect(box("Why it is asked (optional)")).toHaveValue("They pack files");
    expect(box("Why it is asked (optional)")).toHaveFocus();
  });

  it("opens with the queries of one that has many put away, each source's a press away", async () => {
    const steps = Array.from({ length: 13 }, (_, i) => techStep({ what: `query ${i + 1}` }));
    const sources = [techSource({ name: "EDR", steps }), techSource({ name: "Proxy", steps: [] })];
    openQuestion({ plan: investigationPlan([techQuestion({ text: "Many?", sources })]) });
    await grid();

    await editTech("Many?");

    expect(within(editor()).queryByRole("textbox", { name: /^Query or action/ })).not.toBeInTheDocument();
    await userEvent.click(button("13 queries and actions"));
    expect(within(editor()).getAllByRole("textbox", { name: /^Query or action \d+ on EDR$/ })).toHaveLength(13);
    await userEvent.click(button("Add a source")); // a new one shows its query at once
    expect(box("Query or action 1 on source 3")).toBeInTheDocument();
  });

  it("starts with a source to name from a technical question that has none", async () => {
    openTwo();
    await grid();

    await userEvent.click(within(techRow("Any uploads?")).getByRole("button", { name: "Add a source" }));

    expect(box("Source")).toHaveFocus();
    expect(box("Source")).toHaveValue("");
    expect(button("Save")).toBeDisabled();
  });
});

describe("Closing a technical question", () => {
  it.each([
    ["Cancel", () => userEvent.click(button("Cancel"))],
    ["Escape", () => userEvent.keyboard("{Escape}")],
  ])("with %s puts it away at once when nothing was changed", async (_, close) => {
    openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), "x{Backspace}");

    await close();

    expect(techListed()).toEqual(["Any archives?", "Any uploads?"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Any archives?", { selector: ".plan-tech-text" })).toHaveFocus();
  });

  it.each([
    ["Cancel", () => userEvent.click(button("Cancel"))],
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["opening another", () => editTech("Any uploads?")],
    ["going to another page", () => userEvent.click(screen.getByRole("link", { name: "Elsewhere" }))],
  ])("with %s asks first when something was, and goes on when told to keep editing", async (_, close) => {
    openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Anywhere?");

    await close().catch(() => undefined); // the other one doesn't open, so it has no editor to return

    const dialog = within(asksToDiscard());
    await userEvent.click(dialog.getByRole("button", { name: "Keep editing" }));
    expect(box("Technical question 1")).toHaveValue("Any archives? Anywhere?");
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("discards what was typed when told to", async () => {
    const api = openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Anywhere?");

    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Discard" }));

    expect(techListed()).toEqual(["Any archives?", "Any uploads?"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`PUT ${SAVED_AT}`)).toHaveLength(0);
    await userEvent.click(screen.getByRole("link", { name: "Elsewhere" })); // nothing is left to lose
    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("opens the other one once told to discard this one", async () => {
    openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Anywhere?");

    await userEvent.click(within(techRow("Any uploads?")).getByRole("button", { name: "Edit the technical question" }));
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Discard" }));

    expect(box("Technical question 2")).toHaveValue("Any uploads?");
    expect(techListed()).toEqual(["Any archives?"]);
  });

  it("goes to another page at once when nothing is typed, and asks when the line at the foot holds something", async () => {
    openTwo();
    await grid();
    await userEvent.type(entryBox("Source"), "EDR");

    await userEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Keep editing" }));
    expect(entryBox("Source")).toHaveValue("EDR");
    await userEvent.clear(entryBox("Source"));
    await userEvent.click(screen.getByRole("link", { name: "Elsewhere" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("has the browser ask before the tab closes, only while something is typed", async () => {
    openTwo();
    await grid();
    const closing = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(closing()).toBe(false);

    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Anywhere?");

    expect(closing()).toBe(true);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Discard" }));
    expect(closing()).toBe(false);
  });
});

describe("Removing a technical question", () => {
  it("asks, saying what goes with it, and removes it for good", async () => {
    let rows = [STORED, OTHER];
    const api = openQuestion({
      plan: () => investigationPlan(rows),
      routes: { [`DELETE ${ROW}`]: () => ((rows = [OTHER]), { ok: true }) },
    });
    await grid();
    await editTech("Any archives?");

    await userEvent.click(button("Remove this technical question…"));
    const dialog = screen.getByRole("dialog", { name: "Remove this technical question?" });
    expect(dialog).toHaveTextContent("Any archives?");
    expect(dialog).toHaveTextContent("Its sources, queries, results and answer go with it, for the whole team.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove for good" }));

    await waitFor(() => expect(techListed()).toEqual(["Any uploads?"]));
    expect(api.called(`DELETE ${SAVED_AT}`)).toHaveLength(1);
    expect(latestToast()).toHaveTextContent("Technical question removed");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("goes back to editing when it is cancelled, and stays there when it is refused", async () => {
    openTwo({ [`DELETE ${ROW}`]: () => reply(500, { detail: "The server is busy" }) });
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Anywhere?");

    await userEvent.click(button("Remove this technical question…"));
    await userEvent.keyboard("{Escape}");
    expect(box("Technical question 1")).toHaveValue("Any archives? Anywhere?");
    await userEvent.click(button("Remove this technical question…"));
    await userEvent.click(screen.getByRole("button", { name: "Remove for good" }));

    const dialog = screen.getByRole("dialog", { name: "Remove this technical question?" });
    expect(await within(dialog).findByText("The server is busy")).toBeInTheDocument();
    expect(box("Technical question 1")).toHaveValue("Any archives? Anywhere?");
  });
});
