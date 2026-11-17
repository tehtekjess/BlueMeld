import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, mockApi, nth, reply } from "../../../test/render";
import { NewTTPModal } from "./NewTTPModal";
import { TTPDrawer } from "./TTPDrawer";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import recorded from "../../../test/fixtures/api/ttp-report.json";
import actors from "../../../test/fixtures/api/threat-actors.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import techniques from "../../../test/fixtures/api/techniques.json";
import type { LiveGap, TTPReport } from "@shared/types";

const inv = recordedBoard.investigation;

function gap(code: string, text: string, target: string, o: Partial<LiveGap> = {}): LiveGap {
  return {
    id: null,
    code,
    text,
    blocking: true,
    source: "template",
    target_type: "field",
    target_id: target,
    waived: false,
    waiver_reason: null,
    waivable: true,
    ...o,
  };
}
const CONFIDENCE_GAP = gap("core_confidence", "Set your confidence in this report.", "confidence");

/** The recorded report, as an editable draft on the recorded board. */
function draft(o: Partial<TTPReport> = {}): TTPReport {
  return {
    ...(recorded as unknown as TTPReport),
    investigation_id: inv.id,
    raw_status: "draft",
    status: "draft",
    status_label: { code: "draft", label: "Draft", stage: null },
    editable: true,
    under_review: false,
    current_version: null,
    returned_feedback: null,
    stored_gaps: [],
    gaps: [],
    ...o,
  };
}

function boardRoutes(extra: Record<string, unknown> = {}) {
  return {
    "GET /investigations/:id/cards": [],
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/evidence": [],
    "GET /investigations/:id/observables": [],
    "GET /threat-actors": actors,
    ...extra,
  };
}

function openDrawer(t: TTPReport) {
  return renderInBoard(<TTPDrawer id={t.id} onClose={vi.fn()} />, { ttpId: t.id });
}

async function drawer(t: TTPReport) {
  return screen.findByRole("dialog", { name: `TTP report ${t.key}` });
}

describe("TTP report drawer", () => {
  it("scrolls to the field when a core gap is clicked (defect 25)", async () => {
    const t = draft({
      confidence: undefined,
      gaps: [CONFIDENCE_GAP, gap("core_behavior", "Describe the behavior in a sentence or two.", "behavior")],
    });
    mockApi(boardRoutes({ "GET /ttp-reports/:id": t }));
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.id);
    });
    openDrawer(t);
    fireEvent.click(await screen.findByRole("button", { name: CONFIDENCE_GAP.text }));
    expect(seen).toContain("ttp-core-confidence");
    fireEvent.click(screen.getByRole("button", { name: "Describe the behavior in a sentence or two." }));
    expect(seen).toContain("ttp-core-behavior");
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Behavior" }));
  });

  it("never offers to waive the technique gap (defect 68)", async () => {
    const tech = gap("core_technique", "Pick the ATT&CK technique or sub-technique.", "attack_id", { waivable: false });
    const behavior = gap("core_behavior", "Describe the behavior in a sentence or two.", "behavior");
    const stored = [tech, behavior].map((g, i) => ({
      ...g,
      id: `gap_${i}`,
      open: true,
      waivable: g.waivable !== false,
      source: "template" as const,
    }));
    // live gaps only: "Check to waive" for the behavior, nothing for the technique
    mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": draft({ attack_id: null, technique: null, gaps: [tech, behavior] }),
        "GET /techniques": [],
      }),
    );
    const { unmount } = openDrawer(draft());
    await screen.findByRole("button", { name: tech.text });
    expect(screen.getAllByRole("button", { name: "Check to waive" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: behavior.text }).closest("li")).toContainElement(
      screen.getByRole("button", { name: "Check to waive" }),
    );
    unmount();
    // stored gaps: Waive for the behavior only
    mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": draft({
          attack_id: null,
          technique: null,
          gaps: [tech, behavior],
          stored_gaps: stored,
        }),
        "GET /techniques": [],
      }),
    );
    openDrawer(draft());
    await screen.findByRole("button", { name: tech.text });
    expect(screen.getAllByRole("button", { name: "Waive" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: tech.text }).closest("li")).not.toContainElement(
      screen.getByRole("button", { name: "Waive" }),
    );
  });

  it("drops 'Not submitted' once the item is filled (new defect A)", async () => {
    let current = draft({ confidence: undefined, gaps: [CONFIDENCE_GAP] });
    const api = mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": () => current,
        "POST /ttp-reports/:id/submit": reply(409, {
          detail: {
            message: "Fill or waive the required items before submitting",
            gaps: [{ ...CONFIDENCE_GAP, id: "gap_1", open: true }],
          },
        }),
        "PATCH /ttp-reports/:id": (c: { body: Record<string, unknown> }) =>
          (current = draft({ ...current, ...c.body, gaps: [] })),
      }),
    );
    openDrawer(current);
    const d = await drawer(current);
    fireEvent.click(within(d).getByRole("button", { name: /Submit to/ }));
    expect(await within(d).findByText(/Not submitted: fill or waive the 1 required item below/)).toBeInTheDocument();
    fireEvent.click(within(d).getByRole("tab", { name: "High" }));
    await waitFor(() => expect(within(d).queryByText(/Not submitted/)).not.toBeInTheDocument());
    expect(within(d).getByText("ready")).toBeInTheDocument();
    expect(api.called(`PATCH /ttp-reports/${current.id}`).map((c) => c.body)).toEqual([{ confidence: "high" }]);
  });

  it("waits for a pending field save before submitting (new defect B)", async () => {
    let release!: () => void;
    const saved = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    const t = draft({ confidence: undefined });
    mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": t,
        "PATCH /ttp-reports/:id": async () => {
          await saved;
          order.push("patch");
          return { ...t, confidence: "high" };
        },
        "POST /ttp-reports/:id/submit": () => (order.push("submit"), { ...t, raw_status: "submitted" }),
      }),
    );
    openDrawer(t);
    const d = await drawer(t);
    fireEvent.click(within(d).getByRole("tab", { name: "High" }));
    fireEvent.click(within(d).getByRole("button", { name: /Submit to/ }));
    await new Promise((r) => setTimeout(r, 50));
    expect(order).toEqual([]); // the submit waits for the save
    release();
    await waitFor(() => expect(order).toEqual(["patch", "submit"]));
  });

  it("flushes a typed field before submitting (new defect B)", async () => {
    const order: string[] = [];
    const t = draft();
    mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": t,
        "PATCH /ttp-reports/:id": async (c: { body: Record<string, unknown> }) => (
          await new Promise((r) => setTimeout(r, 30)),
          order.push(`patch ${Object.keys(c.body).join(",")}`),
          t
        ),
        "POST /ttp-reports/:id/submit": () => (order.push("submit"), t),
      }),
    );
    openDrawer(t);
    const d = await drawer(t);
    const behavior = within(d).getByRole("textbox", { name: "Behavior" });
    behavior.focus();
    fireEvent.change(behavior, {
      target: { value: "Scheduled task UpdateCheck runs upd.exe on WKS-HR-02 every hour." },
    });
    fireEvent.click(within(d).getByRole("button", { name: /Submit to/ })); // still focused: no blur before the click
    await waitFor(() => expect(order).toEqual(["patch behavior", "submit"]));
  });

  it("says when an existing actor is used instead of a new proposal (defect 28)", async () => {
    const t = draft();
    const existing = actors.find((a) => a.name === "INVOICE SPIDER")!;
    const api = mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": t,
        "POST /threat-actors": reply(409, {
          detail: { message: `${existing.name} already exists`, actor_id: existing.id },
        }),
        "PATCH /ttp-reports/:id": t,
      }),
    );
    openDrawer(t);
    const d = await drawer(t);
    await within(d).findByRole("option", { name: existing.name });
    fireEvent.change(within(d).getByDisplayValue(t.threat_actor?.name || nth(actors, 0).name), {
      target: { value: "__new" },
    });
    fireEvent.change(within(d).getByPlaceholderText("Name or cluster label"), { target: { value: "invoice spider" } });
    fireEvent.click(within(d).getByRole("button", { name: "Propose" }));
    expect(await screen.findByText(`Using existing actor ${existing.name}`)).toBeInTheDocument();
    expect(screen.queryByText(/^Proposed /)).not.toBeInTheDocument();
    expect(api.called(`PATCH /ttp-reports/${t.id}`).map((c) => c.body)).toEqual([{ threat_actor_id: existing.id }]);
  });

  it("says Proposed for a genuinely new actor", async () => {
    const t = draft();
    mockApi(
      boardRoutes({
        "GET /ttp-reports/:id": t,
        "POST /threat-actors": { id: "ta_new", name: "Night Owl" },
        "PATCH /ttp-reports/:id": t,
      }),
    );
    openDrawer(t);
    const d = await drawer(t);
    await within(d).findByRole("option", { name: nth(actors, 0).name });
    fireEvent.change(within(d).getByDisplayValue(t.threat_actor?.name || nth(actors, 0).name), {
      target: { value: "__new" },
    });
    fireEvent.change(within(d).getByPlaceholderText("Name or cluster label"), { target: { value: "Night Owl" } });
    fireEvent.click(within(d).getByRole("button", { name: "Propose" }));
    expect(
      await screen.findByText(`Proposed Night Owl; the ${recordedBoard.labels.intel_cell} curates it`),
    ).toBeInTheDocument();
  });

  it("shows a load error, not 'not found', when the report fails to load (defect 53)", async () => {
    mockApi(boardRoutes({ "GET /ttp-reports/:id": reply(500, { detail: "Database is down" }) }));
    openDrawer(draft());
    expect(await screen.findByText("Could not load this TTP report")).toBeInTheDocument();
    expect(screen.queryByText("TTP report not found")).not.toBeInTheDocument();
  });
});

describe("TTP report drawer: a refetch that fails while it is open", () => {
  /** The report loads, then every later load of it answers `failure`. */
  async function openThenFail(t: TTPReport, failure: unknown) {
    let down = false;
    mockApi({ ...boardRoutes(), "GET /ttp-reports/:id": () => (down ? failure : t) });
    const { client } = openDrawer(t);
    await drawer(t);
    down = true;
    await act(() => client.invalidateQueries({ queryKey: ["ttp"] }));
    await act(() => new Promise((r) => setTimeout(r, 0))); // the failed refetch reaches the screen
  }

  it("keeps the report on screen, not 'Could not load this TTP report' (regression W2-FA-4)", async () => {
    const t = draft();
    await openThenFail(t, reply(502, { detail: "Bad gateway" }));

    expect(screen.getByRole("textbox", { name: "Behavior" })).toBeInTheDocument();
    expect(screen.queryByText("Could not load this TTP report")).not.toBeInTheDocument();
  });

  it("says the report is gone once its refetch answers 404", async () => {
    const t = draft();
    await openThenFail(t, reply(404, { detail: "TTP report not found" }));

    expect(await screen.findByText("It may have been withdrawn or moved with a merge.")).toBeInTheDocument();
  });
});

describe("TTP report drawer: Submit right after typing on during a save", () => {
  it("submits once the last text typed is saved, not before (regression W2-FA-5: the queued save was refused after the submit)", async () => {
    const t = draft({ behavior: "" });
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    let saves = 0;
    const api = mockApi({
      ...boardRoutes(),
      "GET /ttp-reports/:id": t,
      "PATCH /ttp-reports/:id": async () => {
        saves += 1;
        if (saves === 1) await slow;
        return t;
      },
      "POST /ttp-reports/:id/submit": t,
    });
    openDrawer(t);
    await drawer(t);
    const behavior = screen.getByRole("textbox", { name: "Behavior" });
    act(() => behavior.focus());
    fireEvent.change(behavior, { target: { value: "Scheduled task created" } });
    await waitFor(() => expect(saves).toBe(1), { timeout: 2000 }); // its autosave is in flight
    fireEvent.change(behavior, { target: { value: "Scheduled task created on WKS-HR-02" } });

    act(() => behavior.blur()); // the click on Submit takes the focus
    fireEvent.click(screen.getByRole("button", { name: /^Submit to/ }));
    await act(async () => {
      release();
      await slow;
    });

    await waitFor(() => expect(api.called(`POST /ttp-reports/${t.id}/submit`)).toHaveLength(1), { timeout: 2000 });
    expect(api.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.body])).toEqual([
      ["PATCH", { behavior: "Scheduled task created" }],
      ["PATCH", { behavior: "Scheduled task created on WKS-HR-02" }],
      ["POST", {}],
    ]);
  });
});

describe("Report as TTP", () => {
  const multi = (techniques as { attack_id: string; tactics: string[]; name: string }[]).find(
    (x) => x.tactics.length > 1,
  )!;

  it("asks for the tactic when a hint's technique has several (defect 26)", async () => {
    const api = mockApi({
      "GET /investigations/:id/technique-hints": [
        {
          attack_id: multi.attack_id,
          name: multi.name,
          why: "Seen in the selection",
          tactics: multi.tactics,
          has_template: true,
        },
      ],
      "POST /investigations/:id/ttp-reports": { ...draft(), id: "ttp_new", key: "BLUE1-T99" },
    });
    renderInBoard(<NewTTPModal eventIds={[nth(events, 0).id]} cardIds={[]} onClose={vi.fn()} onCreated={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(multi.attack_id) }));
    const create = screen.getByRole("button", { name: new RegExp(`Create ${multi.attack_id}`) });
    expect(create).toBeDisabled(); // until the tactic is picked
    fireEvent.change(screen.getByLabelText("Tactic"), {
      target: { value: multi.tactics[1] },
    });
    expect(create).toBeEnabled();
    fireEvent.click(create);
    await waitFor(() =>
      expect(
        api.called(`POST /investigations/${inv.id}/ttp-reports`).map((c) => {
          const body = c.body as { attack_id: string; tactic: string };
          return [body.attack_id, body.tactic];
        }),
      ).toEqual([[multi.attack_id, multi.tactics[1]]]),
    );
  });

  /** A hint for the technique with several tactics, as the server suggests it. */
  const hint = { attack_id: multi.attack_id, name: multi.name, why: "Seen in the selection", tactics: multi.tactics };

  function renderNewTtp(hints: unknown) {
    const api = mockApi({ "GET /investigations/:id/technique-hints": hints });
    renderInBoard(<NewTTPModal eventIds={[nth(events, 0).id]} cardIds={[]} onClose={vi.fn()} onCreated={vi.fn()} />);
    return api;
  }

  it("shows a spinner, not 'Type to search ATT&CK.', while the suggestions load", () => {
    renderNewTtp(() => new Promise(() => undefined));

    expect(screen.getByText("Loading the suggested techniques…")).toBeInTheDocument();
    expect(screen.queryByText("Type to search ATT&CK.")).not.toBeInTheDocument();
  });

  it("says why the suggested techniques failed to load, not 'Type to search ATT&CK.'", async () => {
    renderNewTtp(reply(500, { detail: "Hints are offline" }));

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the suggested techniques");
    expect(error).toHaveTextContent("Hints are offline");
    expect(screen.queryByText("Type to search ATT&CK.")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Search technique ID or name/)).toBeEnabled();
  });

  it("loads the suggested techniques again on Try again", async () => {
    const api = renderNewTtp(failOnce([{ ...hint, has_template: true }]));
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: new RegExp(multi.attack_id) })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/technique-hints`)).toHaveLength(2);
  });

  it("doesn't drop a picked technique with 'Without a technique' (defect 27)", async () => {
    const api = mockApi({
      "GET /techniques": techniques,
      "POST /investigations/:id/ttp-reports": { ...draft(), id: "ttp_new", key: "BLUE1-T99" },
    });
    renderInBoard(<NewTTPModal eventIds={[]} cardIds={[]} onClose={vi.fn()} onCreated={vi.fn()} />);
    const single = (techniques as { attack_id: string; tactics: string[] }[]).find((x) => x.tactics.length === 1)!;
    fireEvent.change(screen.getByPlaceholderText(/Search technique ID or name/), {
      target: { value: single.attack_id },
    });
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${single.attack_id}`) }));
    const without = screen.getByRole("button", { name: "Without a technique" });
    expect(without).toBeDisabled();
    fireEvent.click(without);
    expect(api.called(`POST /investigations/${inv.id}/ttp-reports`)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(without).toBeEnabled();
    fireEvent.click(without);
    await waitFor(() =>
      expect(
        api
          .called(`POST /investigations/${inv.id}/ttp-reports`)
          .map((c) => (c.body as { attack_id: string | null }).attack_id),
      ).toEqual([null]),
    );
  });
});
