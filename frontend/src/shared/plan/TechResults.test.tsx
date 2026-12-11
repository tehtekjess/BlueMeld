// Recording what came of a query from its cell, and answering a technical question in its row (SPEC 2.21).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TechQuestion, TechStep } from "@shared/types";
import { held } from "../../test/held";
import { investigationPlan, techAnswer, techQuestion, techSource, techStep } from "../../test/investigationPlan";
import { ALICE, LEE } from "../../test/planList";
import { latestToast, nth, reply } from "../../test/render";
import { AT } from "./planTestKit";
import {
  asksToDiscard,
  editTech,
  grid,
  openQuestion,
  recordOn,
  ROW,
  sentOnce,
  STEP,
  stepRow,
  techRow,
} from "./techTestKit";

const ZIP = techStep({ id: "pst_zip", what: "ext:zip" });
const RAR = techStep({ id: "pst_rar", what: "ext:rar", outcome: "running", note: "Started", by: LEE });
const EDR = techSource({ id: "psc_edr", name: "EDR", steps: [ZIP, RAR] });
const STORED = techQuestion({ id: "prw_1", text: "Any archives?", sources: [EDR] });
const ANSWERED = techQuestion({ id: "prw_2", text: "Any uploads?", sources: [], ...techAnswer("None.") });

const RECORDED_AT = (id: string): string => `PATCH ${AT}/steps/${id}`;
const ANSWERED_AT = (id: string): string => `PUT ${AT}/rows/${id}/answer`;

/** The page on two technical questions, which `routes` may change. */
function openTwo(routes: Record<string, unknown> = {}) {
  return openQuestion({
    plan: investigationPlan([STORED, ANSWERED]),
    routes: { [`PATCH ${STEP}`]: STORED, [`PUT ${ROW}/answer`]: STORED, ...routes },
  });
}

/** The page on one technical question that `change` changes as the server does when it is told to. */
function openChanging(change: (t: TechQuestion) => TechQuestion) {
  let now = STORED;
  const save = () => (now = change(now));
  return openQuestion({
    plan: () => investigationPlan([now]),
    routes: { [`PATCH ${STEP}`]: save, [`PUT ${ROW}/answer`]: save },
  });
}

function withStep(t: TechQuestion, o: Partial<TechStep>): TechQuestion {
  return { ...t, version: 2, sources: [{ ...EDR, steps: [{ ...ZIP, ...o }, RAR] }] };
}

const result = (line: HTMLElement): HTMLElement => within(line).getByRole("combobox", { name: "Result" });
const note = (line: HTMLElement): HTMLElement => within(line).getByRole("textbox", { name: "Note" });

describe("What came of a query", () => {
  it("is asked for in words until it is there, and is a pencil after that", async () => {
    const done = techStep({ what: "ext:7z", outcome: "nothing" });
    openQuestion({ plan: investigationPlan([{ ...STORED, sources: [{ ...EDR, steps: [ZIP, RAR, done] }] }]) });
    await grid();

    const says = (what: string) => within(stepRow(what)).getByRole("button", { name: "Record the result" }).textContent;
    expect(["ext:zip", "ext:rar", "ext:7z"].map(says)).toEqual(["Record", "Record", ""]);
  });

  it("is recorded from its cell, with a note, and shows who did and when", async () => {
    const at = new Date().toISOString();
    const api = openChanging((t) => withStep(t, { outcome: "found", note: "Three", by: LEE, at }));
    await grid();

    const line = await recordOn("ext:zip");
    expect(result(line)).toHaveFocus();
    expect(
      within(line)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not started", "Running", "Done", "Found something", "Nothing found", "Couldn't check"]);
    await userEvent.selectOptions(result(line), "Found something");
    await userEvent.type(note(line), " Three ");
    await userEvent.click(within(line).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(stepRow("ext:zip")).toHaveTextContent("Found somethingThreeLee Park, just now"));
    expect(sentOnce(api, RECORDED_AT("pst_zip"))).toEqual({ outcome: "found", note: "Three" });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(stepRow("ext:zip")).toContainElement(document.activeElement as HTMLElement);
  });

  it("is recorded from the keyboard alone, with Ctrl+Enter, and sends only what changed", async () => {
    const api = openTwo();
    await grid();

    within(stepRow("ext:rar")).getByRole("button", { name: "Record the result" }).focus();
    await userEvent.keyboard("{Enter}{Tab}{End}, and stopped{Control>}{Enter}{/Control}");

    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());
    expect(sentOnce(api, RECORDED_AT("pst_rar"))).toEqual({ note: "Started, and stopped" });
  });

  it("has nothing to save until something is changed, and Escape puts it away", async () => {
    const api = openTwo();
    await grid();

    const line = await recordOn("ext:rar");

    expect(within(line).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(result(line)).toHaveValue("running");
    expect(note(line)).toHaveValue("Started");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("asks before what was typed is lost: closing it, or opening something else", async () => {
    openTwo();
    await grid();
    const line = await recordOn("ext:zip");
    await userEvent.type(note(line), "Three");

    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Keep editing" }));
    expect(note(line)).toHaveValue("Three");
    await userEvent.click(within(stepRow("ext:rar")).getByRole("button", { name: "Record the result" }));
    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Discard" }));

    expect(note(stepRow("ext:rar"))).toHaveValue("Started");
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
  });

  it("opens in place of another that was left as it was, without asking", async () => {
    openTwo();
    await grid();
    await recordOn("ext:zip");

    await editTech("Any archives?");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps what was typed when it is refused, and says why", async () => {
    openTwo({ [`PATCH ${STEP}`]: () => reply(422, { detail: "Keep the note on a result to 4000 characters" }) });
    await grid();
    const line = await recordOn("ext:zip");
    await userEvent.selectOptions(result(line), "Nothing found");
    await userEvent.type(note(line), "Three");

    await userEvent.click(within(line).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Keep the note on a result to 4000 characters"));
    expect(result(line)).toHaveValue("nothing");
    expect(note(line)).toHaveValue("Three");
  });

  it("is sent once however often it is saved, and shows that it is working", async () => {
    const save = held(STORED);
    openTwo({ [`PATCH ${STEP}`]: save.handler });
    await grid();
    const line = await recordOn("ext:zip");
    await userEvent.type(note(line), "Three");

    await userEvent.keyboard("{Control>}{Enter}{Enter}{/Control}");

    expect(save.calls).toHaveLength(1);
    expect(within(line).getByRole("button", { name: "Save" })).toBeDisabled();
    save.release(0);
    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());
  });

  it("opens another once the one that is being saved is, without asking about it", async () => {
    const save = held(STORED);
    openTwo({ [`PATCH ${STEP}`]: save.handler });
    await grid();
    await userEvent.type(note(await recordOn("ext:zip")), "Three{Control>}{Enter}{/Control}");

    await recordOn("ext:rar");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(note(stepRow("ext:zip"))).toHaveValue("Three"); // until it is saved
    save.release(0);

    await waitFor(() => expect(note(stepRow("ext:rar"))).toHaveValue("Started"));
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays, with what was typed, when it is refused as another was asked for", async () => {
    const save = held(reply(422, { detail: "Keep the note on a result to 4000 characters" }));
    openTwo({ [`PATCH ${STEP}`]: save.handler });
    await grid();
    await userEvent.type(note(await recordOn("ext:zip")), "Three{Control>}{Enter}{/Control}");
    await recordOn("ext:rar");

    save.release(0);

    await waitFor(() => expect(latestToast()).toHaveTextContent("Keep the note on a result to 4000 characters"));
    expect(note(stepRow("ext:zip"))).toHaveValue("Three");
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    // what was asked for is forgotten: saving it now opens nothing else
    await userEvent.type(note(stepRow("ext:zip")), "{Control>}{Enter}{/Control}");
    save.release(1, STORED);
    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());
  });

  it("keeps what is being typed as somebody else records one, and says so", async () => {
    let now = STORED;
    const api = openQuestion({ plan: () => investigationPlan([now]) });
    await grid();
    const line = await recordOn("ext:zip");
    await userEvent.type(note(line), "Three");
    now = withStep(now, { outcome: "nothing", note: "No archives", by: ALICE, at: new Date().toISOString() });

    await api.reload();

    expect(
      await screen.findByText("Alice Hunter recorded “Nothing found” meanwhile: “No archives”."),
    ).toBeInTheDocument();
    expect(note(line)).toHaveValue("Three");
    expect(note(line)).toHaveFocus();
    expect(result(line)).toHaveValue("todo");
  });
});

describe("The result of a query among many", () => {
  const many = (count: number, first = 1) =>
    Array.from({ length: count }, (_, i) => techStep({ id: `pst_${first + i}`, what: `query ${first + i}` }));
  const rowOf = (steps: TechStep[]): TechQuestion => ({ ...STORED, sources: [{ ...EDR, steps }] });

  it("stays open with what was typed when others are added, and as the queries are put away", async () => {
    let steps = many(12);
    const api = openQuestion({ plan: () => investigationPlan([rowOf(steps)]) });
    await grid();
    await userEvent.type(note(await recordOn("query 12")), "Three");
    steps = [...many(1, 13), ...steps]; // which makes them more than are shown at once

    await api.reload();

    await screen.findByRole("button", { name: "Show all 13 queries and actions" });
    expect(note(stepRow("query 12"))).toHaveValue("Three");
    expect(note(stepRow("query 12"))).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Show all 13 queries and actions" }));
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(note(stepRow("query 12"))).toHaveValue("Three");
    expect(document.querySelectorAll(".plan-tech-step")).toHaveLength(9); // the first eight, and it
  });
});

describe("The answer to a technical question", () => {
  it("is written in its row", async () => {
    const api = openChanging((t) => ({ ...t, answer: { text: "Three.", by: LEE, at: new Date().toISOString() } }));
    await grid();

    await userEvent.click(within(techRow("Any archives?")).getByRole("button", { name: "Answer" }));
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveFocus();
    await userEvent.keyboard("Three. {Control>}{Enter}{/Control}");

    await waitFor(() => expect(techRow("Any archives?")).toHaveTextContent("Answer: Three.Lee Park, just now"));
    expect(sentOnce(api, ANSWERED_AT("prw_1"))).toEqual({ text: "Three." });
    expect(within(techRow("Any archives?")).getByText("Answered")).toBeInTheDocument();
    expect(techRow("Any archives?")).toContainElement(document.activeElement as HTMLElement);
  });

  it("is changed from its row, and taken back when it is emptied", async () => {
    const api = openTwo();
    await grid();

    await userEvent.click(screen.getByRole("button", { name: "Edit the answer" }));
    const box = screen.getByRole("textbox", { name: "Answer" });
    expect(box).toHaveValue("None.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.clear(box);
    await userEvent.click(screen.getByRole("button", { name: "Take the answer back" }));

    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Answer" })).not.toBeInTheDocument());
    expect(sentOnce(api, ANSWERED_AT("prw_2"))).toEqual({ text: "" });
  });

  it("asks before what was typed is lost", async () => {
    openTwo();
    await grid();
    await userEvent.click(within(techRow("Any archives?")).getByRole("button", { name: "Answer" }));
    await userEvent.keyboard("Three{Escape}");

    await userEvent.click(within(asksToDiscard()).getByRole("button", { name: "Discard" }));

    expect(screen.queryByRole("textbox", { name: "Answer" })).not.toBeInTheDocument();
  });

  it("keeps what was typed when it is refused, and says why", async () => {
    openTwo({ [`PUT ${ROW}/answer`]: () => reply(422, { detail: "Keep the answer to 4000 characters" }) });
    await grid();
    await userEvent.click(within(techRow("Any archives?")).getByRole("button", { name: "Answer" }));
    await userEvent.keyboard("Three{Control>}{Enter}{/Control}");

    await waitFor(() => expect(latestToast()).toHaveTextContent("Keep the answer to 4000 characters"));
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Three");
  });

  it("keeps what is being typed as somebody else answers it, and says what they said", async () => {
    let now = STORED;
    const api = openQuestion({ plan: () => investigationPlan([now]) });
    await grid();
    await userEvent.click(within(techRow("Any archives?")).getByRole("button", { name: "Answer" }));
    await userEvent.keyboard("Three");
    now = { ...now, answer: { text: "Four.", by: ALICE, at: new Date().toISOString() } };

    await api.reload();

    expect(await screen.findByText("Alice Hunter answered it meanwhile: “Four.”")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Three");
    expect(nth(screen.getAllByRole("textbox", { name: "Answer" }), 0)).toHaveFocus();
  });
});
