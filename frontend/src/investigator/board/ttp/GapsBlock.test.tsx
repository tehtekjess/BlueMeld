import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { reply } from "../../../test/render";
import events from "../../../test/fixtures/api/investigation-events.json";
import techniques from "../../../test/fixtures/api/techniques.json";
import { renderInBoard } from "../boardTestKit";
import { mockApi } from "../../../test/render";
import { NewTTPModal } from "./NewTTPModal";
import { draft, drawerOf, inv, liveGap, openDrawer, recordedTtp, storedGap } from "./ttpTestKit";

const [sourceGap, pathGap] = recordedTtp.gaps.map((g) => ({ ...g, blocking: true, source: "template" })) as [
  ReturnType<typeof liveGap>,
  ReturnType<typeof liveGap>,
];
const BEHAVIOR = liveGap("core_behavior", "Describe the behavior in a sentence or two.", "behavior");

function gapsOf(d: HTMLElement): HTMLElement {
  return d.querySelector<HTMLElement>(".tf-gaps")!;
}

describe("Before you submit", () => {
  it("says every item is covered when there are no gaps", async () => {
    const t = draft();
    openDrawer(t);
    const gaps = gapsOf(await drawerOf(t));

    expect(within(gaps).getByText("ready")).toHaveClass("badge-ok");
    expect(within(gaps).getByText("Every template item is covered.")).toBeInTheDocument();
  });

  it("waives a stored gap with a reason the Fusion cell sees", async () => {
    const stored = storedGap(sourceGap, "gap_src");
    const t = draft({ gaps: [sourceGap], stored_gaps: [stored] });
    const { api, ctx } = openDrawer(t, { "POST /ttp-reports/:id/gaps/:gid/waive": {} });
    const gaps = gapsOf(await drawerOf(t));
    expect(within(gaps).getByText("1 item to fill or waive")).toBeInTheDocument();

    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));
    const why = within(gaps).getByPlaceholderText("Why this does not apply (the Fusion cell sees it)");
    expect(within(gaps).getByRole("button", { name: "Waive" })).toBeDisabled();
    fireEvent.keyDown(why, { key: "Enter" });
    fireEvent.change(why, { target: { value: "The archive was made on FS-01 itself" } });
    fireEvent.keyDown(why, { key: "Enter" });

    await waitFor(() =>
      expect(api.called(`POST /ttp-reports/${t.id}/gaps/gap_src/waive`).map((c) => c.body)).toEqual([
        { reason: "The archive was made on FS-01 itself" },
      ]),
    );
    expect(ctx.changed).toHaveBeenCalled();
    await waitFor(() =>
      expect(within(gaps).queryByPlaceholderText(/^Why this does not apply/)).not.toBeInTheDocument(),
    );
  });

  it("waives with the button too, and other keys don't send it", async () => {
    const stored = storedGap(sourceGap, "gap_src");
    const t = draft({ gaps: [sourceGap], stored_gaps: [stored] });
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/gaps/:gid/waive": {} });
    const gaps = gapsOf(await drawerOf(t));
    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));
    const why = within(gaps).getByPlaceholderText(/^Why this does not apply/);
    fireEvent.change(why, { target: { value: "Not relevant" } });

    fireEvent.keyDown(why, { key: "a" });
    expect(api.called(`POST /ttp-reports/${t.id}/gaps/gap_src/waive`)).toEqual([]);
    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));

    await waitFor(() => expect(api.called(`POST /ttp-reports/${t.id}/gaps/gap_src/waive`)).toHaveLength(1));
  });

  it("waives once on Enter twice, or Enter then Waive (regression: nothing waited for the waiver)", async () => {
    const stored = storedGap(sourceGap, "gap_src");
    const t = draft({ gaps: [sourceGap], stored_gaps: [stored] });
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/gaps/:gid/waive": () => new Promise(() => undefined) });
    const gaps = gapsOf(await drawerOf(t));
    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));
    const why = within(gaps).getByPlaceholderText(/^Why this does not apply/);
    fireEvent.change(why, { target: { value: "Not relevant" } });

    fireEvent.keyDown(why, { key: "Enter" });
    fireEvent.keyDown(why, { key: "Enter" });
    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));

    expect(api.called(`POST /ttp-reports/${t.id}/gaps/gap_src/waive`)).toHaveLength(1);
  });

  it("undoes a waiver once on a double click", async () => {
    const waived = storedGap(sourceGap, "gap_src", { waived: true, waiver_reason: "Same host" });
    const t = draft({ gaps: [{ ...sourceGap, waived: true }], stored_gaps: [waived] });
    const { api } = openDrawer(t, { "DELETE /ttp-reports/:id/gaps/:gid/waive": () => new Promise(() => undefined) });
    const gaps = gapsOf(await drawerOf(t));
    const undo = within(gaps).getByRole("button", { name: "Undo" });

    fireEvent.click(undo);
    fireEvent.click(undo);

    expect(api.called(`DELETE /ttp-reports/${t.id}/gaps/gap_src/waive`)).toHaveLength(1);
  });

  it("keeps the waiver open and says why it was refused", async () => {
    const stored = storedGap(sourceGap, "gap_src");
    const t = draft({ gaps: [sourceGap], stored_gaps: [stored] });
    openDrawer(t, { "POST /ttp-reports/:id/gaps/:gid/waive": reply(409, { detail: "This item can't be waived" }) });
    const gaps = gapsOf(await drawerOf(t));
    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));
    fireEvent.change(within(gaps).getByPlaceholderText(/^Why this does not apply/), { target: { value: "n/a" } });

    fireEvent.click(within(gaps).getByRole("button", { name: "Waive" }));

    expect(await screen.findByText("This item can't be waived")).toBeInTheDocument();
    expect(within(gaps).getByPlaceholderText(/^Why this does not apply/)).toHaveValue("n/a");
  });

  it("shows a waived gap with its reason, and undoes the waiver", async () => {
    const waived = storedGap(sourceGap, "gap_src", { waived: true, waiver_reason: "Same host" });
    const t = draft({ gaps: [{ ...sourceGap, waived: true }], stored_gaps: [waived] });
    const { api } = openDrawer(t, { "DELETE /ttp-reports/:id/gaps/:gid/waive": {} });
    const gaps = gapsOf(await drawerOf(t));
    expect(within(gaps).getByText("Waived: Same host")).toBeInTheDocument();
    expect(within(gaps).getByText("ready")).toBeInTheDocument();

    fireEvent.click(within(gaps).getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(api.called(`DELETE /ttp-reports/${t.id}/gaps/gap_src/waive`)).toHaveLength(1));
  });

  it("shows the live waiver reason before the gap is stored again", async () => {
    const t = draft({ gaps: [{ ...sourceGap, waived: true, waiver_reason: "Same host" }] });
    openDrawer(t);
    const gaps = gapsOf(await drawerOf(t));

    expect(within(gaps).getByText("Waived: Same host")).toBeInTheDocument();
    expect(within(gaps).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("asks for a Check before a live gap can be waived", async () => {
    const t = draft({ gaps: [BEHAVIOR] });
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/check": {} });
    const gaps = gapsOf(await drawerOf(t));

    fireEvent.click(within(gaps).getByRole("button", { name: "Check to waive" }));

    await waitFor(() => expect(api.called(`POST /ttp-reports/${t.id}/check`)).toHaveLength(1));
  });

  it("lists open gaps first, keeps stored gaps the template no longer computes, but not version checks", async () => {
    const recommended = { ...pathGap, blocking: false };
    const gone = storedGap(liveGap("field:archive", "Archive file is required.", "archive"), "gap_old");
    const version = storedGap(liveGap("version:tlp", "The marking changed since v1.", "tlp"), "gap_ver", {
      source: "version",
    });
    const t = draft({ gaps: [recommended, BEHAVIOR], stored_gaps: [gone, version] });
    openDrawer(t);
    const gaps = gapsOf(await drawerOf(t));

    expect(
      within(gaps)
        .getAllByRole("listitem")
        .map((li) => li.querySelector(".gap-text")!.textContent),
    ).toEqual([BEHAVIOR.text, "Archive file is required.", recommended.text]);
    expect(within(gaps).getByText("2 items to fill or waive")).toBeInTheDocument();
  });

  it("scrolls to a template field's gap and puts the cursor in it", async () => {
    const t = draft({ gaps: [pathGap] });
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.id);
    });
    openDrawer(t);
    const d = await drawerOf(t);

    fireEvent.click(within(gapsOf(d)).getByRole("button", { name: pathGap.text }));

    expect(seen).toContain("ttp-field-source_path");
    expect(document.activeElement).toBe(
      within(d.querySelector<HTMLElement>("#ttp-field-source_path")!).getByRole("combobox"),
    );
  });

  it("goes nowhere for a gap that isn't about a field, or whose field isn't shown", async () => {
    const t = draft({
      gaps: [
        liveGap("coach_note", "Say how the archive left the network.", "", { target_type: null, target_id: null }),
        liveGap("field:gone", "A field the form doesn't show.", "gone"),
      ],
    });
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    openDrawer(t);
    const gaps = gapsOf(await drawerOf(t));
    scrolled.mockClear();

    fireEvent.click(within(gaps).getByRole("button", { name: "Say how the archive left the network." }));
    fireEvent.click(within(gaps).getByRole("button", { name: "A field the form doesn't show." }));

    expect(scrolled).not.toHaveBeenCalled();
  });
});

describe("Report as TTP: the rest", () => {
  const event = events[0]!;
  const single = (techniques as { attack_id: string; tactics: string[] }[]).find((x) => x.tactics.length === 1)!;

  function create(o: { eventIds?: string[]; cardIds?: string[]; extra?: Record<string, unknown> } = {}) {
    const api = mockApi({
      "GET /techniques": techniques,
      "GET /investigations/:id/technique-hints": [],
      "POST /investigations/:id/ttp-reports": { ...draft(), id: "ttp_new", key: "BLUE1-T9" },
      ...o.extra,
    });
    const onCreated = vi.fn();
    const onClose = vi.fn();
    renderInBoard(
      <NewTTPModal eventIds={o.eventIds ?? []} cardIds={o.cardIds ?? []} onClose={onClose} onCreated={onCreated} />,
    );
    return { api, onCreated, onClose };
  }

  async function pickSingle(): Promise<void> {
    fireEvent.change(screen.getByPlaceholderText(/Search technique ID or name/), {
      target: { value: single.attack_id },
    });
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${single.attack_id}`) }));
  }

  it("starts from an empty report when nothing is selected", () => {
    create();

    expect(screen.getByText("Nothing selected: you start from an empty report.")).toBeInTheDocument();
  });

  it("creates with Ctrl+Enter once a technique is picked, with the title trimmed, and opens it", async () => {
    const { api, onCreated, onClose } = create({ eventIds: [event.id] });
    expect(screen.getByText(/^From 1 event\./)).toBeInTheDocument();
    const title = screen.getByPlaceholderText("Filled from the technique and target when empty");
    fireEvent.keyDown(title, { key: "Enter", ctrlKey: true });
    expect(api.called(`POST /investigations/${inv.id}/ttp-reports`)).toEqual([]);

    await pickSingle();
    fireEvent.change(title, { target: { value: "  Archive on FS-01  " } });
    fireEvent.keyDown(title, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("ttp_new"));
    expect(api.called(`POST /investigations/${inv.id}/ttp-reports`).map((c) => c.body)).toEqual([
      { attack_id: single.attack_id, tactic: null, title: "Archive on FS-01", event_ids: [event.id], card_ids: [] },
    ]);
    expect(onClose).toHaveBeenCalled();
    expect(await screen.findByText(/^BLUE1-T9 created: \d+\/\d+ required items filled$/)).toBeInTheDocument();
  });

  it("keeps the dialog open and says why the report could not be created", async () => {
    const { onClose } = create({
      extra: { "POST /investigations/:id/ttp-reports": reply(409, { detail: "The board is closed" }) },
    });
    await pickSingle();

    fireEvent.click(screen.getByRole("button", { name: new RegExp(`Create ${single.attack_id}`) }));

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Before you submit: what gaps and waivers are", () => {
  it("explains a gap and a waiver in its own words, in the organization's labels", async () => {
    const t = draft({ gaps: [sourceGap] });
    openDrawer(t);
    const gaps = gapsOf(await drawerOf(t));

    await userEvent.click(within(gaps).getByRole("button", { name: "gap" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("A required gap blocks Submit until you fill it or waive it");
    await userEvent.click(within(gaps).getByRole("button", { name: "waive" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent("the Fusion cell sees your reason");
  });

  it("explains the completeness meter in the drawer's head", async () => {
    const t = draft({ gaps: [sourceGap] });
    openDrawer(t);
    const d = await drawerOf(t);
    const c = t.completeness;

    await userEvent.click(
      within(d).getByRole("button", {
        name: `Required ${c.required_met}/${c.required_total} · recommended ${c.recommended_met}/${c.recommended_total}`,
      }),
    );

    expect(screen.getByRole("tooltip")).toHaveTextContent("Completeness");
  });
});
