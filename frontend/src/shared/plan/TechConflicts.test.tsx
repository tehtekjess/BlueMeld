// Two people at one technical question (SPEC 2.21): whoever saves second keeps all that they typed, and sees what
// changed.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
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
  grid,
  openQuestion,
  recordOn,
  ROW,
  ROWS,
  ROWS_AT,
  sentOnce,
  STEP,
  stepRow,
  techListed,
  techRow,
} from "./techTestKit";

const ZIP = techStep({ id: "pst_zip", what: "ext:zip", looking_for: "Archives" });
const EDR = techSource({ id: "psc_edr", name: "EDR", steps: [ZIP] });
const STORED = techQuestion({ id: "prw_1", text: "Any archives?", why: "They pack", sources: [EDR], version: 4 });
const OTHER = techQuestion({ id: "prw_2", text: "Any uploads?", sources: [] });
const CONFLICT = reply(409, {
  detail: "Somebody saved this technical question meanwhile. See what changed, then save yours",
});
const SAVED_AT = `${AT}/rows/prw_1`;

const box = (name: string): HTMLElement => within(editor()).getByRole("textbox", { name });
const button = (name: string): HTMLElement => within(editor()).getByRole("button", { name });

/** The page on two technical questions, and `theirs`, which is what somebody else does to them: saving answers as the
 * server does, with 409 for an older version. */
function openTwo(routes: Record<string, unknown> = {}) {
  let rows: TechQuestion[] = [STORED, OTHER];
  const api = openQuestion({
    plan: () => investigationPlan(rows),
    routes: {
      [`PUT ${ROW}`]: ({ body }: { body: unknown }) => {
        const { version } = body as { version: number };
        const now = rows.find((t) => t.id === "prw_1");
        if (!now) return reply(404, { detail: "The technical question was not found" });
        if (now.version !== version) return CONFLICT;
        rows = rows.map((t) => (t === now ? { ...now, version: version + 1 } : t));
        return now;
      },
      ...routes,
    },
  });
  return { ...api, theirs: (next: TechQuestion[]) => (rows = next) };
}

/** Somebody's change, as it is stored. */
function saved(o: Partial<TechQuestion>): TechQuestion {
  return { ...STORED, version: 5, ...o };
}

describe("A technical question that somebody saved first", () => {
  it("is not saved over: what was typed stays, theirs comes in, and what they changed is listed", async () => {
    const { theirs, ...api } = openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Why it is asked (optional)"), " files");
    const query = techStep({ id: "pst_new", what: "ext:7z", looking_for: "" });
    const ttps = [{ id: "T1074", name: null }];
    theirs([saved({ text: "Any archives at all?", ttps, sources: [{ ...EDR, steps: [ZIP, query] }] }), OTHER]);

    await userEvent.click(button("Save"));

    expect(await within(editor()).findByText(/Their changes are in here now, with yours/)).toBeInTheDocument();
    expect(box("Why it is asked (optional)")).toHaveValue("They pack files");
    expect(box("Technical question 1")).toHaveValue("Any archives at all?");
    expect(box("Query or action 2 on EDR")).toHaveValue("ext:7z");
    const changes = within(editor())
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(changes).toEqual([
      "The technical question: Any archives? archives at all?",
      "TTPs: T1074",
      "Query or action on EDR added: ext:7z",
    ]);
    await userEvent.click(button("Save"));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: /^Editing/ })).not.toBeInTheDocument());
    const sent = api.called(`PUT ${SAVED_AT}`).map((c) => c.body as { version: number; why: string; text: string });
    expect(sent.map((s) => s.version)).toEqual([4, 5]);
    expect(nth(sent, 1)).toMatchObject({ text: "Any archives at all?", why: "They pack files" });
  });

  it("keeps the one's words where both changed them, and says so", async () => {
    const { theirs } = openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Mine?");
    theirs([saved({ text: "Theirs?" }), OTHER]);

    await userEvent.click(button("Save"));

    expect(await within(editor()).findByText(/You changed it too, and yours is kept/)).toBeInTheDocument();
    expect(box("Technical question 1")).toHaveValue("Any archives? Mine?");
    expect(button("Save")).toBeEnabled();
  });

  it("is said as it happens, without touching what is being typed, and shown when asked for", async () => {
    const { theirs, reload } = openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Mine?");
    theirs([saved({ why: "Theirs" }), OTHER]);

    await reload();

    expect(await within(editor()).findByText("Somebody changed this technical question")).toBeInTheDocument();
    expect(box("Technical question 1")).toHaveFocus();
    expect(box("Why it is asked (optional)")).toHaveValue("They pack");
    await userEvent.click(button("See what changed"));
    expect(box("Why it is asked (optional)")).toHaveValue("Theirs");
    expect(box("Technical question 1")).toHaveValue("Any archives? Mine?");
    expect(within(editor()).queryByRole("button", { name: "See what changed" })).not.toBeInTheDocument();
    // the button had the focus: what it showed has it, so that Ctrl+Enter saves
    expect(
      within(editor())
        .getByText(/Their changes are in here/)
        .closest("[tabindex='-1']"),
    ).toHaveFocus();
  });

  it("is said of a result somebody recorded on it", async () => {
    const { theirs, reload } = openTwo();
    await grid();
    await editTech("Any archives?");
    const found = { ...ZIP, outcome: "found" as const, note: "Three" };
    theirs([saved({ sources: [{ ...EDR, steps: [found] }] }), OTHER]);

    await reload();
    await userEvent.click(await within(editor()).findByRole("button", { name: "See what changed" }));

    expect(within(editor()).getByRole("listitem")).toHaveTextContent(
      "Result on EDR: Not started Found something Three",
    );
    expect(button("Save")).toBeDisabled(); // nothing was typed, so there is nothing to save
  });

  it("is said of a query that was taken out here, which goes with what they recorded on it", async () => {
    const { theirs } = openTwo();
    await grid();
    await editTech("Any archives?");
    await userEvent.click(button("Remove query or action 1 on EDR"));
    const found = { ...ZIP, what: "ext:zip OR ext:rar", outcome: "found" as const };
    theirs([saved({ sources: [{ ...EDR, steps: [found] }] }), OTHER]);

    await userEvent.click(button("Save"));

    const out = "You took it out, so it goes when you save.";
    await waitFor(() => expect(within(editor()).getAllByText(out)).toHaveLength(2)); // the query, and its result
  });

  it("brings theirs in to what was typed while the save was on its way", async () => {
    const save = held(CONFLICT);
    const { theirs } = openTwo({ [`PUT ${ROW}`]: save.handler });
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Mine?");
    theirs([saved({ why: "Theirs" }), OTHER]);

    await userEvent.click(button("Save"));
    await userEvent.type(box("Technical question 1"), " And more?");
    save.release(0);

    await waitFor(() => expect(box("Why it is asked (optional)")).toHaveValue("Theirs"));
    expect(box("Technical question 1")).toHaveValue("Any archives? Mine? And more?");
  });

  it("says that it couldn't be saved when the refusal was about something else", async () => {
    openTwo({ [`PUT ${ROW}`]: () => reply(409, { detail: "The incident is archived, so it is read-only" }) });
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Mine?");

    await userEvent.click(button("Save"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The incident is archived, so it is read-only"));
    expect(box("Technical question 1")).toHaveValue("Any archives? Mine?");
  });
});

describe("A technical question that somebody removed", () => {
  it("stays open with what was typed, and is added again as a new one", async () => {
    const { theirs, reload, ...api } = openTwo({ [`POST ${ROWS}`]: STORED });
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Mine?");
    theirs([OTHER]);

    await reload();

    expect(await within(editor()).findByText("Somebody removed this technical question")).toBeInTheDocument();
    expect(within(editor()).queryByRole("button", { name: /^Remove this technical/ })).not.toBeInTheDocument();
    await userEvent.click(button("Add it again"));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: /^Editing/ })).not.toBeInTheDocument());
    expect(sentOnce(api as never, `POST ${ROWS_AT}`)).toEqual({
      text: "Any archives? Mine?",
      why: "They pack",
      ttps: [],
      sources: [{ name: "EDR", gap: "", steps: [{ what: "ext:zip", looking_for: "Archives" }] }],
    });
  });

  it("stays, with the result being written of one of its queries", async () => {
    const { theirs, reload } = openTwo({
      [`PATCH ${STEP}`]: () => reply(404, { detail: "The query or action was not found" }),
    });
    await grid();
    await recordOn("ext:zip");
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Three archives");
    theirs([OTHER]);

    await reload();
    await waitFor(() => expect(techListed()).toEqual(["Any uploads?", "Any archives?"]));
    await userEvent.click(within(stepRow("ext:zip")).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The query or action was not found"));
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Three archives");
    await userEvent.click(within(stepRow("ext:zip")).getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Discard" }));
    expect(techListed()).toEqual(["Any uploads?"]);
  });

  it("stays, with the result being written of a query that somebody took out of it", async () => {
    const { theirs, reload } = openTwo();
    await grid();
    await recordOn("ext:zip");
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Three archives");
    theirs([saved({ sources: [] }), { ...OTHER, text: "Any uploads out?" }]);

    await reload();

    await waitFor(() => expect(techListed()).toEqual(["Any archives?", "Any uploads out?"]));
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Three archives");
  });
});

describe("A question that leaves the plan while a technical question is open", () => {
  it("keeps what was typed to be copied, and can't be saved", async () => {
    let gone = false;
    const api = openQuestion({
      plan: () => (gone ? reply(404, { detail: "The question was not found" }) : investigationPlan([STORED, OTHER])),
    });
    await grid();
    await editTech("Any archives?");
    await userEvent.type(box("Technical question 1"), " Mine?");
    gone = true;

    await api.reload();

    expect(await screen.findByText("This question is no longer on the plan.")).toBeInTheDocument();
    expect(box("Technical question 1")).toHaveValue("Any archives? Mine?");
    expect(button("Save")).toBeDisabled();
    expect(within(editor()).getByText(/so this can't be saved/)).toBeInTheDocument();
    expect(within(techRow("Any uploads?")).queryByRole("button")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "go back to the plan" }));
    expect(asksToDiscard()).toBeInTheDocument();
  });
});
