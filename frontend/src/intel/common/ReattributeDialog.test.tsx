import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { failOnce, mockApi, nth, renderPage, reply, type ApiCall } from "../../test/render";
import actorSample from "../../test/fixtures/api/threat-actors.json";
import queueSample from "../../test/fixtures/api/intel-queue.json";
import type { IntelTTPRow, Me, ReattributeResult, ThreatActor, TTPStatus } from "@shared/types";
import { analyst, fieldControl, findToast, lead, lookups } from "../intelTestKit";
import { ReattributeDialog, type ReattributeTarget } from "./ReattributeDialog";

const queue = queueSample as unknown as IntelTTPRow[];
const actors = actorSample as unknown as ThreatActor[];
const spiderReport = nth(queue, 1); // in Intel review, attributed to INVOICE SPIDER
const sprayerReport = nth(queue, 2); // submitted, attributed to a team proposal
const spider = actors.find((a) => a.name === "INVOICE SPIDER")!;
const unknownActor = actors.find((a) => a.name === "Unknown actor")!;
const proposal = actors.find((a) => a.curation === "proposed")!;
const target = (t: IntelTTPRow, status: TTPStatus = t.status): ReattributeTarget => ({
  id: t.id,
  key: t.key,
  status,
  threat_actor: t.threat_actor,
});
const result = (outcome: ReattributeResult["outcome"], t: IntelTTPRow = spiderReport): ReattributeResult => ({
  id: t.id,
  key: t.key,
  outcome,
  reason: null,
  version: null,
});

function openDialog(reports: ReattributeTarget[], me: Me = lead, routes: Record<string, unknown> = {}) {
  const onClose = vi.fn();
  const onDone = vi.fn();
  const api = mockApi({ ...lookups, ...routes });
  renderPage(<ReattributeDialog reports={reports} onClose={onClose} onDone={onDone} />, { me });
  return { api, onClose, onDone, dialog: screen.getByRole("dialog") };
}

/** Pick `actor` in the catalog picker and write a reason, so the dialog is ready to move. */
async function pickAndExplain(dialog: HTMLElement, actorId: string, why = "Different infrastructure") {
  const picker = within(dialog).getByLabelText("Move to");
  await within(picker).findByRole("option", { name: unknownActor.name });
  fireEvent.change(picker, { target: { value: actorId } });
  fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
    target: { value: why },
  });
}

describe("Re-attribute dialog: what happens to each report", () => {
  it.each([
    ["draft", lead, "Changes in place; the team sees your decision on their board"],
    ["returned", analyst, "Changes in place; the team sees your decision on their board"],
    ["submitted", analyst, "Changes in place; the review continues"],
    ["intel_review", lead, "Changes in place; the review continues"],
    ["external_review", analyst, "Changes in place; the review continues"],
    ["withdrawn", lead, "Skipped: withdrawn reports keep their attribution"],
    ["with_management", analyst, "Skipped: Management has it, so only the lead can re-attribute it"],
    ["accepted", analyst, "Skipped: Management has it, so only the lead can re-attribute it"],
    ["with_management", lead, "A new version replaces the one waiting for Management"],
    [
      "accepted",
      lead,
      "A new version goes to Management for a decision; until then the accepted version stays with the current actor",
    ],
  ] as const)("a %s report, moved by the %s: %s", (status, me, plan) => {
    const { dialog } = openDialog([target(spiderReport, status)], me);

    const item = within(dialog).getByText(plan).closest("li")!;

    expect(item).toHaveTextContent(spiderReport.key);
    expect(item).toHaveTextContent(spider.name);
  });

  it("skips a report already attributed to the chosen actor", async () => {
    const { dialog } = openDialog([target(spiderReport), target(sprayerReport)]);

    await pickAndExplain(dialog, spider.id);

    expect(within(dialog).getByText("Already attributed to this actor").closest("li")).toHaveTextContent(
      spiderReport.key,
    );
    expect(within(dialog).getByRole("button", { name: "Move 1 to this actor" })).toBeEnabled();
  });

  it("cannot move anything when every report is skipped", async () => {
    const { dialog } = openDialog([target(spiderReport, "withdrawn")]);

    await pickAndExplain(dialog, unknownActor.id);

    expect(within(dialog).getByRole("button", { name: "Move to this actor" })).toBeDisabled();
  });
});

describe("Re-attribute dialog: choosing the actor", () => {
  it("names one report by its key and several by their number", () => {
    openDialog([target(spiderReport), target(sprayerReport)]);

    expect(screen.getByRole("heading", { name: "Re-attribute 2 reports" })).toBeInTheDocument();
  });

  it("offers catalog actors only, leaving out the one actor the reports have now", async () => {
    const { dialog } = openDialog([target(spiderReport)]);
    expect(within(dialog).getByRole("heading", { name: `Re-attribute ${spiderReport.key}` })).toBeInTheDocument();

    const picker = within(dialog).getByLabelText("Move to");

    expect(await within(picker).findByRole("option", { name: unknownActor.name })).toBeInTheDocument();
    expect(within(picker).queryByRole("option", { name: new RegExp(spider.name) })).not.toBeInTheDocument();
    expect(within(picker).queryByRole("option", { name: new RegExp(proposal.name) })).not.toBeInTheDocument();
  });

  it("offers every catalog actor when the reports have different actors", async () => {
    const { dialog } = openDialog([target(spiderReport), { ...target(sprayerReport), threat_actor: unknownActor }]);

    const picker = within(dialog).getByLabelText("Move to");

    expect(await within(picker).findByRole("option", { name: new RegExp(spider.name) })).toBeInTheDocument();
    expect(within(picker).getByRole("option", { name: unknownActor.name })).toBeInTheDocument();
  });

  it("shows a load error in place of the actor picker when the actors fail to load", async () => {
    const { dialog } = openDialog([target(spiderReport)], lead, {
      "GET /threat-actors": reply(500, { detail: "Server error" }),
    });

    const error = await within(dialog).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(error).toHaveTextContent("Server error");
    expect(within(dialog).queryByRole("combobox", { name: "Move to" })).not.toBeInTheDocument();
  });

  it("loads the actors again on Try again", async () => {
    const { api, dialog } = openDialog([target(spiderReport)], lead, { "GET /threat-actors": failOnce(actorSample) });
    const error = await within(dialog).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog).findByRole("option", { name: unknownActor.name })).toBeInTheDocument();
    expect(api.called("GET /threat-actors")).toHaveLength(2);
  });

  it("names the confidence list by its field's label (regression: the label was not tied to the control)", () => {
    const { dialog } = openDialog([target(spiderReport)]);

    expect(within(dialog).getByLabelText("Attribution confidence")).toBe(
      fieldControl(dialog, "Attribution confidence"),
    );
  });

  it("waits for an actor and a reason before it can move", async () => {
    const { dialog } = openDialog([target(spiderReport)]);
    const move = () => within(dialog).getByRole("button", { name: /^Move/ });
    expect(move()).toBeDisabled();

    await pickAndExplain(dialog, unknownActor.id, "   ");
    expect(move()).toBeDisabled();

    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
      target: { value: "Other C2" },
    });
    expect(move()).toBeEnabled();
  });
});

describe("Re-attribute dialog: moving", () => {
  it("moves the reports with the confidence and the reason, then says what happened", async () => {
    const results = [result("updated"), result("new_version", sprayerReport), result("skipped")];
    const { api, onClose, onDone, dialog } = openDialog([target(spiderReport), target(sprayerReport)], lead, {
      "POST /intel/ttp-reports/reattribute": { threat_actor: unknownActor, results },
    });
    await pickAndExplain(dialog, unknownActor.id, "  Different C2  ");
    fireEvent.change(fieldControl(dialog, "Attribution confidence"), { target: { value: "confirmed" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Move 2 to this actor" }));

    expect(
      await findToast(`2 reports moved to ${unknownActor.name}; 1 new version for Management; 1 skipped`),
    ).toBeInTheDocument();
    expect(api.called("POST /intel/ttp-reports/reattribute")[0]?.body).toEqual({
      ttp_report_ids: [spiderReport.id, sprayerReport.id],
      threat_actor_id: unknownActor.id,
      attribution_confidence: "confirmed",
      rationale: "Different C2",
    });
    expect(onDone).toHaveBeenCalledWith(results, unknownActor);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says one report moved as one new version", async () => {
    const { dialog } = openDialog([target(spiderReport, "accepted")], lead, {
      "POST /intel/ttp-reports/reattribute": { threat_actor: unknownActor, results: [result("new_version")] },
    });
    await pickAndExplain(dialog, unknownActor.id);

    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to this actor" }));

    expect(await findToast(`1 report moved to ${unknownActor.name}; 1 new version for Management`)).toBeInTheDocument();
  });

  it("keeps the dialog open and says why when the move is refused", async () => {
    const { onClose, onDone, dialog } = openDialog([target(spiderReport)], lead, {
      "POST /intel/ttp-reports/reattribute": reply(422, { detail: "The rationale is required" }),
    });
    await pickAndExplain(dialog, unknownActor.id);

    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to this actor" }));

    expect(await findToast("The rationale is required")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes without moving anything on Cancel", () => {
    const { api, onClose, dialog } = openDialog([target(spiderReport)]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
  });
});

describe("Re-attribute dialog: a new actor", () => {
  const newActor = { ...unknownActor, id: `${unknownActor.id}_new`, name: "GHOST FINCH", is_default: false };

  it("creates the actor, then moves the reports to it", async () => {
    const { api, dialog } = openDialog([target(spiderReport)], lead, {
      "POST /threat-actors": newActor,
      "POST /intel/ttp-reports/reattribute": { threat_actor: newActor, results: [result("updated")] },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    expect(within(dialog).getByRole("button", { name: "Move 1 to the new actor" })).toBeDisabled();

    fireEvent.change(within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"), {
      target: { value: " GHOST FINCH " },
    });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Kind" }), { target: { value: "named" } });
    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
      target: { value: "New tooling" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to GHOST FINCH" }));

    expect(await findToast("1 report moved to GHOST FINCH")).toBeInTheDocument();
    expect(api.called("POST /threat-actors")[0]?.body).toEqual({ name: "GHOST FINCH", kind: "named" });
    expect(api.called("POST /intel/ttp-reports/reattribute")[0]?.body).toMatchObject({ threat_actor_id: newActor.id });
  });

  it.each([
    ["one character", "G", false],
    ["two characters", "GF", true],
  ])("needs a name longer than one character (%s)", (_len, name, enabled) => {
    const { dialog } = openDialog([target(spiderReport)]);
    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
      target: { value: "Why" },
    });

    fireEvent.change(within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"), { target: { value: name } });

    expect(within(dialog).getByRole("button", { name: `Move 1 to ${name}` })).toHaveProperty("disabled", !enabled);
  });

  it("does not move the reports when the actor cannot be created", async () => {
    const { api, dialog } = openDialog([target(spiderReport)], lead, {
      "POST /threat-actors": reply(409, { detail: "An actor named GHOST FINCH exists" }),
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    fireEvent.change(within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"), {
      target: { value: "GHOST FINCH" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
      target: { value: "Why" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to GHOST FINCH" }));

    expect(await findToast("An actor named GHOST FINCH exists")).toBeInTheDocument();
    expect(api.called("POST /intel/ttp-reports/reattribute")).toEqual([]);
  });

  it("resumes with the actor it created when the move is tried again after failing (regression: Retry re-posted the actor and got 409)", async () => {
    let posted = 0;
    const { api, dialog } = openDialog([target(spiderReport)], lead, {
      "POST /threat-actors": () =>
        ++posted === 1 ? newActor : reply(409, { detail: "An actor named GHOST FINCH exists" }),
      "POST /intel/ttp-reports/reattribute": failOnce({ threat_actor: newActor, results: [result("updated")] }),
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    fireEvent.change(within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"), {
      target: { value: "GHOST FINCH" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
      target: { value: "New tooling" },
    });
    const move = within(dialog).getByRole("button", { name: "Move 1 to GHOST FINCH" });
    fireEvent.click(move);
    expect(await findToast("Server error")).toBeInTheDocument();

    fireEvent.click(move);

    expect(await findToast("1 report moved to GHOST FINCH")).toBeInTheDocument();
    expect(api.called("POST /threat-actors")).toHaveLength(1);
    expect(api.called("POST /intel/ttp-reports/reattribute").map((c) => c.body)).toEqual([
      expect.objectContaining({ threat_actor_id: newActor.id }),
      expect.objectContaining({ threat_actor_id: newActor.id }),
    ]);
  });

  it("creates the actor named now when the name changed after a failed move", async () => {
    const renamed = { ...newActor, id: `${newActor.id}_2`, name: "GHOST HERON" };
    const { api, dialog } = openDialog([target(spiderReport)], lead, {
      "POST /threat-actors": (call: ApiCall) =>
        (call.body as { name: string }).name === renamed.name ? renamed : newActor,
      "POST /intel/ttp-reports/reattribute": failOnce({ threat_actor: renamed, results: [result("updated")] }),
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    const name = within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH");
    fireEvent.change(name, { target: { value: "GHOST FINCH" } });
    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure, tooling/), {
      target: { value: "New tooling" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to GHOST FINCH" }));
    expect(await findToast("Server error")).toBeInTheDocument();

    fireEvent.change(name, { target: { value: "GHOST HERON" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to GHOST HERON" }));

    expect(await findToast("1 report moved to GHOST HERON")).toBeInTheDocument();
    expect(api.called("POST /threat-actors").map((c) => c.body)).toEqual([
      { name: "GHOST FINCH", kind: "cluster" },
      { name: "GHOST HERON", kind: "cluster" },
    ]);
    expect(nth(api.called("POST /intel/ttp-reports/reattribute"), -1).body).toMatchObject({
      threat_actor_id: renamed.id,
    });
  });

  it("moves once when Move is clicked twice", async () => {
    const { api, dialog } = openDialog([target(spiderReport)], lead, {
      "POST /intel/ttp-reports/reattribute": () => new Promise(() => undefined),
    });
    await pickAndExplain(dialog, unknownActor.id);
    const move = within(dialog).getByRole("button", { name: "Move 1 to this actor" });

    fireEvent.click(move);
    fireEvent.click(move);

    expect(api.called("POST /intel/ttp-reports/reattribute")).toHaveLength(1);
  });

  it("names the new actor's name box by the Move to label (regression: the label pointed at the hidden picker)", () => {
    const { dialog } = openDialog([target(spiderReport)]);

    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));

    expect(within(dialog).getByLabelText("Move to")).toBe(
      within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"),
    );
  });

  it("goes back to the catalog", () => {
    const { dialog } = openDialog([target(spiderReport)]);
    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Pick from the catalog" }));

    expect(within(dialog).getByLabelText("Move to")).toBeInTheDocument();
    expect(within(dialog).queryByPlaceholderText("Name, e.g. GHOST FINCH")).not.toBeInTheDocument();
  });
});

describe("Re-attribute: a new actor after a catalog pick", () => {
  it("regression: plans every report as moving to the new actor, whatever was picked in the catalog before", async () => {
    // two reports with different actors, so neither actor is left out of the picker
    const { dialog } = openDialog([target(spiderReport), { ...target(sprayerReport), threat_actor: unknownActor }]);
    await pickAndExplain(dialog, spider.id);
    expect(dialog).toHaveTextContent("Already attributed to this actor"); // right while SPIDER is the target

    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    fireEvent.change(within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"), {
      target: { value: "GHOST FINCH" },
    });

    expect(dialog).not.toHaveTextContent("Already attributed to this actor");
    expect(within(dialog).getByRole("button", { name: /^Move/ })).toHaveTextContent("Move 2 to GHOST FINCH");
  });

  it("regression: Move is enabled for a new actor after a catalog pick that would have moved nothing", async () => {
    // SPIDER's own report, and a withdrawn one (never moved): picking SPIDER moves nothing
    const withdrawn = { ...target(sprayerReport, "withdrawn"), threat_actor: unknownActor };
    const { dialog } = openDialog([target(spiderReport), withdrawn]);
    await pickAndExplain(dialog, spider.id);
    expect(within(dialog).getByRole("button", { name: /^Move/ })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "New actor" }));
    fireEvent.change(within(dialog).getByPlaceholderText("Name, e.g. GHOST FINCH"), {
      target: { value: "GHOST FINCH" },
    });

    expect(within(dialog).getByRole("button", { name: /^Move/ })).toBeEnabled();
  });
});
