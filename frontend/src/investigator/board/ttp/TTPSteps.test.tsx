import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { FormField, TTPReport } from "@shared/types";
import { latestToast, reply } from "../../../test/render";
import { recordedBoard } from "../boardTestKit";
import { draft, drawerOf, liveGap, openDrawer, recordedTtp, report, simpleMe } from "./ttpTestKit";

const intel = recordedBoard.labels.intel_cell;
const SUBMIT = `Submit to ${intel}`;
const CONFIDENCE_GAP = liveGap("core_confidence", "Set your confidence in this report.", "confidence");
const BEHAVIOR_GAP = liveGap("core_behavior", "Describe the behavior in a sentence or two.", "behavior");
const ACTOR_GAP = liveGap("core_actor", "Pick a threat actor (Unknown actor is fine).", "threat_actor_id");
const ENDPOINT_GAP = liveGap("group:endpoint", "Fill one of: Source system or Where the archive was made.", "source");
const SOURCE_GAP = liveGap("field:source", "Source system is recommended for T1560.001.", "source", {
  blocking: false,
  source: "rubric",
});

/** A text field, so the template asks for text and choice values (the recorded one has a choice). */
const SHARE: FormField = {
  key: "share",
  kind: "text",
  label: "Share path",
  requirement: "recommended",
  satisfied: false,
  count: 0,
};

/** The recorded draft with a text field too. */
function withText(o: Partial<TTPReport> = {}): TTPReport {
  return draft({ fields: [...recordedTtp.fields, SHARE], ...o });
}

function stepNav(d: HTMLElement): HTMLElement {
  return within(d).getByRole("navigation", { name: "Report steps" });
}

function stepButton(d: HTMLElement, title: string): HTMLElement {
  return within(stepNav(d)).getByRole("button", { name: new RegExp(`^\\d\\. ${title}`) });
}

/** The step showing: its title. */
function currentStep(d: HTMLElement): string | undefined {
  return within(d).queryByRole("heading", { level: 3 })?.textContent;
}

async function goTo(d: HTMLElement, title: string): Promise<void> {
  fireEvent.click(stepButton(d, title));
  await waitFor(() => expect(currentStep(d)).toBe(title));
}

/** Open the drawer step by step, for someone who hides the advanced tools. */
async function openSteps(t: TTPReport, extra: Record<string, unknown> = {}) {
  const out = openDrawer(t, extra, { me: simpleMe });
  return { ...out, d: await drawerOf(t) };
}

describe("TTP drawer: Steps or the full form", () => {
  it("opens step by step for someone who hides the advanced tools", async () => {
    const { d } = await openSteps(withText());

    expect(within(d).getByRole("button", { name: "Steps", pressed: true })).toBeInTheDocument();
    expect(stepNav(d)).toBeInTheDocument();
    expect(within(d).queryByText("Technique details")).not.toBeInTheDocument();
  });

  it("opens the full form for someone who shows the advanced tools", async () => {
    const t = withText();
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByRole("button", { name: "Full form", pressed: true })).toBeInTheDocument();
    expect(within(d).queryByRole("navigation", { name: "Report steps" })).not.toBeInTheDocument();
    expect(within(d).getByText("Technique details")).toBeInTheDocument();
  });

  it("remembers the view chosen in this browser over the default", async () => {
    const t = withText();
    const { d, unmount } = await openSteps(t);
    fireEvent.click(within(d).getByRole("button", { name: "Full form" }));
    expect(await within(d).findByText("Technique details")).toBeInTheDocument();
    unmount();

    const again = await openSteps(t);

    expect(within(again.d).getByRole("button", { name: "Full form", pressed: true })).toBeInTheDocument();
    expect(within(again.d).getByText("Technique details")).toBeInTheDocument();
  });

  it("switches to the steps from the full form", async () => {
    const t = withText();
    openDrawer(t);
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: "Steps" }));

    expect(await within(d).findByRole("navigation", { name: "Report steps" })).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Steps", pressed: true })).toBeInTheDocument();
  });

  it("keeps the read-only view, with no steps, for a report under review", async () => {
    const t = report();
    openDrawer(t, {}, { me: simpleMe });
    const d = await drawerOf(t);

    expect(within(d).getByText(/^Frozen while/)).toBeInTheDocument();
    expect(within(d).queryByRole("group", { name: "Show the report" })).not.toBeInTheDocument();
    expect(within(d).queryByRole("navigation", { name: "Report steps" })).not.toBeInTheDocument();
  });
});

describe("TTP drawer step by step: what each step shows", () => {
  it.each([
    ["Technique", ["#ttp-core-attack_id"], ["#ttp-core-behavior", "#ttp-field-target", ".tf-gaps"]],
    [
      "What happened",
      ["#ttp-core-title", "#ttp-core-behavior", "#ttp-core-first_seen", "#ttp-core-last_seen"],
      ["#ttp-core-confidence", "#ttp-field-target", "#ttp-core-attack_id"],
    ],
    [
      "Where",
      ["#ttp-field-target", "#ttp-field-source", "#ttp-field-affected"],
      ["#ttp-field-tool", "#ttp-field-password_protected", "#ttp-core-behavior"],
    ],
    [
      "Proof",
      ["#ttp-field-tool", "#ttp-field-archive", "#ttp-field-source_path", "#ttp-field-support"],
      ["#ttp-field-target", "#ttp-field-password_protected", "#ttp-field-share"],
    ],
    ["Details", ["#ttp-field-password_protected", "#ttp-field-share"], ["#ttp-field-tool", "#ttp-field-target"]],
    ["Who and how sure", ["#ttp-core-threat_actor_id", "#ttp-core-confidence"], ["#ttp-core-first_seen"]],
    ["Check and submit", [".tf-gaps"], ["#ttp-core-behavior", "#ttp-field-tool", "#ttp-core-confidence"]],
  ])("shows the %s step's fields and no others", async (title, shown, hidden) => {
    const { d } = await openSteps(withText());

    await goTo(d, title);

    expect(shown.filter((sel) => !d.querySelector(sel))).toEqual([]);
    expect(hidden.filter((sel) => d.querySelector(sel))).toEqual([]);
  });

  it("explains the technique and lists what its template needs", async () => {
    const { d } = await openSteps(withText());

    expect(currentStep(d)).toBe("Technique");
    expect(within(d).getByText(recordedTtp.technique!.gloss)).toBeInTheDocument();
    expect(within(d).getByText(`What a report on ${recordedTtp.attack_id} needs`)).toBeInTheDocument();
    expect(within(d).getByText("Share path")).toBeInTheDocument();
  });

  it("asks for the time, the precision and the behavior, but leaves the confidence to who and how sure", async () => {
    const { d } = await openSteps(withText());

    await goTo(d, "What happened");

    expect(within(d).getByRole("textbox", { name: "Behavior" })).toBeInTheDocument();
    expect(within(d).getByRole("combobox", { name: "Time precision" })).toBeInTheDocument();
    expect(within(d).queryByText("Confidence")).not.toBeInTheDocument();
    expect(within(d).queryByText(/^Draft for/)).not.toBeInTheDocument();
  });

  it("ends with the draft for management, the gaps, and Check and Submit", async () => {
    const { d } = await openSteps(withText());

    await goTo(d, "Check and submit");
    const foot = d.querySelector<HTMLElement>(".step-foot")!;

    expect(
      within(d).getByRole("textbox", { name: `Draft for ${recordedBoard.labels.management}` }),
    ).toBeInTheDocument();
    expect(within(d).getByText("Before you submit")).toBeInTheDocument();
    expect(within(foot).getByRole("button", { name: "Check" })).toBeInTheDocument();
    expect(within(foot).getByRole("button", { name: SUBMIT })).toBeInTheDocument();
    expect(within(foot).queryByRole("button", { name: /^Next/ })).not.toBeInTheDocument();
  });

  it("skips Details when the template asks for no text, choice or number", async () => {
    const { d } = await openSteps(draft({ fields: recordedTtp.fields.filter((f) => f.kind !== "enum") }));

    await goTo(d, "Proof");

    expect(within(stepNav(d)).queryByRole("button", { name: /Details/ })).not.toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Next: Who and how sure" })).toBeInTheDocument();
  });
});

describe("TTP drawer step by step: gaps", () => {
  it("counts each step's open gaps, leaving out recommended ones", async () => {
    const t = withText({ gaps: [BEHAVIOR_GAP, ENDPOINT_GAP, ACTOR_GAP, CONFIDENCE_GAP, SOURCE_GAP] });

    const { d } = await openSteps(t);

    expect(
      within(stepNav(d))
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual([
      "1. Technique",
      "2. What happened, 1 item to fill or waive",
      "3. Where, 1 item to fill or waive",
      "4. Proof",
      "5. Details",
      "6. Who and how sure, 2 items to fill or waive",
      "7. Check and submit",
    ]);
  });

  it("opens at the first step with an open gap", async () => {
    const { d } = await openSteps(withText({ gaps: [CONFIDENCE_GAP, SOURCE_GAP] }));

    expect(currentStep(d)).toBe("Who and how sure");
    expect(stepButton(d, "Who and how sure")).toHaveAttribute("aria-current", "step");
  });

  it.each([
    [CONFIDENCE_GAP, "Who and how sure", "#ttp-core-confidence"],
    [SOURCE_GAP, "Where", "#ttp-field-source"],
    [BEHAVIOR_GAP, "What happened", "#ttp-core-behavior"],
  ])("goes from the gap $text to its step, and puts the cursor in its field", async (gap, step, field) => {
    const { d } = await openSteps(withText({ gaps: [CONFIDENCE_GAP, SOURCE_GAP, BEHAVIOR_GAP] }));
    await goTo(d, "Check and submit");

    fireEvent.click(within(d).getByRole("button", { name: gap.text }));

    await waitFor(() => expect(currentStep(d)).toBe(step));
    // the focus moves in an effect just after the step shows
    await waitFor(() => expect(d.querySelector(field)).toContainElement(document.activeElement as HTMLElement));
  });

  it("shows the last step, with the gaps, when a submit is refused", async () => {
    const t = withText({ gaps: [CONFIDENCE_GAP] });
    const { d } = await openSteps(t, {
      "POST /ttp-reports/:id/submit": reply(409, {
        detail: {
          message: "Fill or waive the required items before submitting",
          gaps: [{ ...CONFIDENCE_GAP, id: "gap_1" }],
        },
      }),
    });

    fireEvent.click(within(d.querySelector<HTMLElement>(".drawer-head")!).getByRole("button", { name: SUBMIT }));

    expect(await within(d).findByText(/Not submitted: fill or waive the 1 required item below\./)).toBeInTheDocument();
    expect(currentStep(d)).toBe("Check and submit");
  });
});

describe("TTP drawer step by step: moving", () => {
  it("moves on with Next and back with Back, to the step's title", async () => {
    const { d } = await openSteps(withText());
    expect(within(d).queryByRole("button", { name: "Back" })).not.toBeInTheDocument();

    fireEvent.click(within(d).getByRole("button", { name: "Next: What happened" }));
    await waitFor(() => expect(within(d).getByRole("heading", { name: "What happened" })).toHaveFocus());
    fireEvent.click(within(d).getByRole("button", { name: "Back" }));

    await waitFor(() => expect(within(d).getByRole("heading", { name: "Technique" })).toHaveFocus());
  });

  it("moves between the steps with the arrow keys, Home and End", async () => {
    const { d } = await openSteps(withText());
    const first = stepButton(d, "Technique");
    const last = stepButton(d, "Check and submit");
    first.focus();

    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(stepButton(d, "What happened")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "ArrowRight" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "Home" });
    expect(first).toHaveFocus();
  });

  it("leaves Alt with an arrow to the board (Alt+← hops back)", async () => {
    const { d } = await openSteps(withText());
    const second = stepButton(d, "What happened");
    second.focus();

    fireEvent.keyDown(second, { key: "ArrowLeft", altKey: true });

    expect(second).toHaveFocus();
  });

  it("submits from the last step", async () => {
    const t = withText();
    const { d, api } = await openSteps(t, { "POST /ttp-reports/:id/submit": {} });
    await goTo(d, "Check and submit");

    fireEvent.click(within(d.querySelector<HTMLElement>(".step-foot")!).getByRole("button", { name: SUBMIT }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`Submitted to the ${intel}`));
    expect(api.called(`POST /ttp-reports/${t.id}/submit`)).toHaveLength(1);
  });

  it("keeps the behavior typed in step 2 after moving to step 5 and back", async () => {
    const text = "7-Zip packed the finance share into a password-protected archive.";
    let stored = withText();
    const { d, api } = await openSteps(stored, {
      "GET /ttp-reports/:id": () => stored,
      "PATCH /ttp-reports/:id": (call: { body: unknown }) => {
        stored = { ...stored, ...(call.body as Partial<TTPReport>) };
        return stored;
      },
    });
    await goTo(d, "What happened");
    const behavior = within(d).getByRole("textbox", { name: "Behavior" });
    behavior.focus();
    fireEvent.change(behavior, { target: { value: text } });

    await goTo(d, "Details");
    await goTo(d, "What happened");

    expect(api.called(`PATCH /ttp-reports/${stored.id}`).map((c) => c.body)).toEqual([{ behavior: text }]);
    expect(within(d).getByRole("textbox", { name: "Behavior" })).toHaveValue(text);
  });

  it("keeps the step it opened at when the report reloads with a gap elsewhere (a live update)", async () => {
    let stored = withText();
    const { d, ctx } = await openSteps(stored, { "GET /ttp-reports/:id": () => stored });
    stored = withText({ gaps: [CONFIDENCE_GAP] });

    await act(() => ctx.changed());

    await waitFor(() => expect(stepButton(d, "Who and how sure")).toHaveAccessibleName(/1 item to fill or waive/));
    expect(currentStep(d)).toBe("Technique");
  });

  it("keeps the step moved to when the report reloads", async () => {
    let stored = withText();
    const { d, ctx } = await openSteps(stored, { "GET /ttp-reports/:id": () => stored });
    await goTo(d, "Where");
    stored = withText({ gaps: [CONFIDENCE_GAP] });

    await act(() => ctx.changed());

    await waitFor(() => expect(stepButton(d, "Who and how sure")).toHaveAccessibleName(/1 item to fill or waive/));
    expect(currentStep(d)).toBe("Where");
  });

  it("saves a time still being typed before moving on (it saves on leaving the field)", async () => {
    const t = withText({ first_seen: null });
    const { d, api } = await openSteps(t);
    await goTo(d, "What happened");
    const first = within(d).getByLabelText("First seen (UTC)");
    first.focus();
    fireEvent.change(first, { target: { value: "2026-10-01T10:00:00" } });

    fireEvent.click(within(d).getByRole("button", { name: "Next: Where" }));

    await waitFor(() => expect(currentStep(d)).toBe("Where"));
    expect(api.called(`PATCH /ttp-reports/${t.id}`).map((c) => c.body)).toEqual([
      { first_seen: "2026-10-01T10:00:00Z" },
    ]);
  });
});

describe("TTP drawer: the full form", () => {
  it("has no steps, and a core gap's link still reaches its field (regression defect 25: the link went nowhere)", async () => {
    const t = withText({ gaps: [CONFIDENCE_GAP] });
    openDrawer(t);
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: CONFIDENCE_GAP.text }));

    expect(screen.queryByRole("navigation", { name: "Report steps" })).not.toBeInTheDocument();
    expect(d.querySelector("#ttp-core-confidence")).toContainElement(document.activeElement as HTMLElement);
  });
});

describe("TTP drawer steps: what the hints' words mean", () => {
  it("explains the proof step's words, and names the Intel cell on the last step", async () => {
    const { d } = await openSteps(withText());
    await goTo(d, "Proof");
    const hint = within(d).getByRole("heading", { level: 3 }).nextElementSibling as HTMLElement;

    act(() => within(hint).getByRole("button", { name: "observables" }).focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("A value you found and tagged on the board");
    expect(within(hint).getByRole("button", { name: "evidence" })).toHaveClass("term");
    await goTo(d, "Check and submit");

    const last = within(d).getByRole("heading", { level: 3 }).nextElementSibling as HTMLElement;
    expect(within(last).getByRole("button", { name: intel })).toHaveClass("term");
    expect(within(last).getByRole("button", { name: "waive" })).toHaveClass("term");
  });
});
