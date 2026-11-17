import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { nth, reply } from "../../test/render";
import observable from "../../test/fixtures/api/intel-observable.json";
import type { DraftGap, VersionDraft } from "@shared/types";
import { analyst, fieldControl, findToast, lead, never } from "../intelTestKit";
import { inReview } from "../review/reviewTestKit";
import { cleanDraft, draft, DRAFT_ROUTE, FORWARD_ROUTE, renderCheck, SAVE_ROUTE, waivableItem } from "./versionTestKit";

const event = nth(draft.events, 0);
const evidence = nth(draft.evidence, 0);
const management = lead.org.labels.management;
const checkPanel = () => screen.getByRole("complementary");
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const textForManagement = () => fieldControl(document.body, `Text for ${management}`);
const eventBox = () => screen.getByPlaceholderText("Plain language: what happened, where, and why it matters");
const changeNote = () => screen.getByPlaceholderText("What this version adds or corrects");
/** The draft the server answers a save with: the recorded one with `changes`. */
const saved = (changes: Partial<VersionDraft>): VersionDraft => ({ ...draft, ...changes });

async function openCheck(...args: Parameters<typeof renderCheck>) {
  const api = renderCheck(...args);
  await screen.findByRole("heading", { name: "Version check" });
  return api;
}

describe("Version check: loading", () => {
  it("shows a spinner while the draft loads", () => {
    renderCheck(draft, lead, { "GET /intel/ttp-reports/:id/version-draft": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with Try again when the draft cannot be read", async () => {
    const api = renderCheck(draft, lead, {
      "GET /intel/ttp-reports/:id/version-draft": reply(500, { detail: "Draft unavailable" }),
    });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the version draft");
    expect(error).toHaveTextContent("Draft unavailable");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called(DRAFT_ROUTE)).toHaveLength(2);
  });

  it("shows a load error with Try again when the report cannot be read", async () => {
    const api = renderCheck(draft, lead, { "GET /ttp-reports/:id": reply(404, { detail: "TTP report not found" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the TTP report");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`)).toHaveLength(2);
  });
});

describe("Version check: editing the draft", () => {
  it("saves the text, marking, change note and event descriptions that changed", async () => {
    const after = {
      management_text: "Finance files left the company.",
      tlp: "AMBER",
      change_note: "Initial report.",
      events: [{ ...event, description_management: "The file server sent finance files out." }],
      check: [],
      blocking: 0,
    };
    const api = await openCheck(draft, lead, { "PUT /intel/ttp-reports/:id/version-draft": saved(after) });

    fireEvent.change(textForManagement(), { target: { value: after.management_text } });
    fireEvent.change(screen.getByRole("combobox", { name: "TLP marking" }), { target: { value: "AMBER" } });
    fireEvent.change(changeNote(), { target: { value: "Initial report." } });
    fireEvent.change(eventBox(), { target: { value: "The file server sent finance files out." } });
    fireEvent.click(button("Save changes"));

    expect(await findToast("Saved; version check updated")).toBeInTheDocument();
    expect(api.called(SAVE_ROUTE)[0]?.body).toEqual({
      management_text: after.management_text,
      tlp: "AMBER",
      change_note: "Initial report.",
      events: [{ id: event.id, description_management: "The file server sent finance files out." }],
    });
    expect(button("Saved")).toBeDisabled();
    expect(within(checkPanel()).getByText("ready")).toBeInTheDocument();
  });

  it("says there are unsaved changes and shows the marking being edited", async () => {
    await openCheck();

    fireEvent.change(screen.getByRole("combobox", { name: "TLP marking" }), { target: { value: "RED" } });

    expect(within(checkPanel()).getByText(/Unsaved changes; save to re-run the check\./)).toBeInTheDocument();
    expect(within(checkPanel()).getByText(/Current marking:/)).toHaveTextContent("Current marking: TLP:RED");
    expect(button("Save changes")).toBeEnabled();
  });

  it("starts an event's description from the analyst's text", async () => {
    await openCheck({ ...draft, events: [{ ...event, description_management: "" }] });

    fireEvent.click(button("Start from analyst text"));

    expect(eventBox()).toHaveValue(event.description_analyst);
    expect(screen.queryByRole("button", { name: "Start from analyst text" })).not.toBeInTheDocument();
  });

  it("withholds released evidence from Management", async () => {
    const api = await openCheck(draft, lead, { "PUT /intel/ttp-reports/:id/version-draft": saved({}) });
    const toggle = button("Released");
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(toggle);
    fireEvent.click(button("Save changes"));

    expect(button("Withheld")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => api.called(SAVE_ROUTE)).toHaveLength(1);
    expect(api.called(SAVE_ROUTE)[0]?.body).toEqual({ evidence: [{ id: evidence.id, management_visible: false }] });
  });

  it("lists only live evidence, an image as a thumbnail", async () => {
    const image = {
      ...evidence,
      id: `${evidence.id}_img`,
      kind: "image" as const,
      caption: "Firewall console",
      text: null,
    };
    const removed = { ...evidence, id: `${evidence.id}_gone`, caption: "Removed capture", tombstoned: true };
    await openCheck({ ...draft, evidence: [evidence, image, removed] });

    const released = screen.getByRole("heading", { name: `Evidence released to ${management}` }).closest("section")!;

    expect(within(released).getAllByRole("listitem")).toHaveLength(2);
    expect(within(released).getByText("Firewall console").closest("li")!.querySelector("img")).toBeInTheDocument();
    expect(within(released).queryByText("Removed capture")).not.toBeInTheDocument();
  });

  it("says when the report cites no evidence and no events", async () => {
    await openCheck({ ...draft, evidence: [], events: [] });

    expect(screen.getByText("The report cites no evidence.")).toBeInTheDocument();
    expect(screen.getByText("The report cites no events")).toBeInTheDocument();
    expect(screen.getByText("The replay will be a single card without movement.")).toBeInTheDocument();
  });

  it("keeps the edits and says why when the save fails", async () => {
    await openCheck(draft, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": reply(422, { detail: [{ msg: "The change note is too long" }] }),
    });
    fireEvent.change(changeNote(), { target: { value: "A very long note" } });

    fireEvent.click(button("Save changes"));

    expect(await findToast("The change note is too long")).toBeInTheDocument();
    expect(changeNote()).toHaveValue("A very long note");
    expect(button("Save changes")).toBeEnabled();
  });

  it.each([
    ["v1", { next_number: 1, previous: null }, "For v1, a short note such as 'Initial report.'"],
    ["a later version without a previous one", { next_number: 3, previous: null }, "What changed since v2"],
  ])("explains the change note for %s", async (_which, over, hint) => {
    await openCheck({ ...draft, ...over });

    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it("is read-only for an analyst, who still sees the marking and the replay preview", async () => {
    await openCheck({ ...draft, events: [{ ...event, description_management: "" }] }, analyst);

    expect(textForManagement()).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "TLP marking" })).toBeDisabled();
    expect(button("Released")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Start from analyst text" })).not.toBeInTheDocument();
    expect(button("Replay preview")).toBeEnabled();
  });
});

describe("Version check: forwarding", () => {
  it("forwards as the next version and goes back to the report", async () => {
    const version = { id: "ver_next", number: 1 };
    const api = await openCheck(cleanDraft, lead, { "POST /intel/ttp-reports/:id/forward": { version } });

    fireEvent.click(button("Forward as v1"));

    expect(await findToast(`Forwarded to ${management} as v1`)).toBeInTheDocument();
    expect(api.called(FORWARD_ROUTE)).toHaveLength(1);
    expect(api.called(SAVE_ROUTE)).toEqual([]); // nothing unsaved
    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("accepts as the next version when the Intel cell is the last stage", async () => {
    await openCheck({ ...cleanDraft, next_stage: null }, lead, {
      "POST /intel/ttp-reports/:id/forward": { version: { id: "ver_next", number: 1 } },
    });

    fireEvent.click(button("Accept as v1"));

    expect(await findToast("Accepted as v1")).toBeInTheDocument();
  });

  it("names the external stage it forwarded to", async () => {
    const judging = { key: "judging", label: "Judging", kind: "external", owner_role: null };
    await openCheck({ ...cleanDraft, next_stage: judging, creates_version: false }, lead, {
      "POST /intel/ttp-reports/:id/forward": { version: null },
    });

    fireEvent.click(button("Forward to Judging"));

    expect(await findToast("Forwarded to Judging")).toBeInTheDocument();
  });

  it("cannot forward while the check has open items and nothing is unsaved", async () => {
    await openCheck();

    expect(within(checkPanel()).getByText("2 open")).toBeInTheDocument();
    expect(button("Forward as v1")).toBeDisabled();
    expect(button("Forward as v1")).toHaveAttribute("title", "Clear the version check first");
  });

  it("saves first, then does not forward while the saved check still has open items", async () => {
    const api = await openCheck(draft, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": saved({ change_note: "Initial report.", blocking: 1 }),
      "POST /intel/ttp-reports/:id/forward": {},
    });
    fireEvent.change(changeNote(), { target: { value: "Initial report." } });

    fireEvent.click(button("Forward as v1"));

    expect(await findToast("The version check still has open items")).toBeInTheDocument();
    expect(api.called(SAVE_ROUTE)).toHaveLength(1);
    expect(api.called(FORWARD_ROUTE)).toEqual([]);
  });

  it("saves first, then forwards once the saved check is clear", async () => {
    const api = await openCheck(draft, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": saved({ ...cleanDraft }),
      "POST /intel/ttp-reports/:id/forward": { version: { id: "ver_next", number: 1 } },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "TLP marking" }), { target: { value: "AMBER" } });
    fireEvent.change(changeNote(), { target: { value: "Initial report." } });

    fireEvent.click(button("Forward as v1"));

    expect(await findToast(`Forwarded to ${management} as v1`)).toBeInTheDocument();
    const writes = api.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);
    expect(writes).toEqual([SAVE_ROUTE, FORWARD_ROUTE]);
  });

  it("forwards once when Forward is pressed during a save and again after it (regression: Save and Forward shared one busy slot)", async () => {
    let finishSave!: () => void;
    let finishForward!: () => void;
    const saveHeld = new Promise<void>((resolve) => (finishSave = resolve));
    const forwardHeld = new Promise<void>((resolve) => (finishForward = resolve));
    const version = { id: "ver_next", number: 1 };
    const api = await openCheck(draft, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": async () => (await saveHeld, saved({ ...cleanDraft })),
      "POST /intel/ttp-reports/:id/forward": async () => (await forwardHeld, { version }),
    });
    fireEvent.change(changeNote(), { target: { value: "Initial report." } });
    fireEvent.click(button("Save changes"));
    fireEvent.click(button("Forward as v1"));
    finishSave();
    await screen.findByRole("button", { name: "Saved" });

    fireEvent.click(button("Forward as v1"));
    finishForward();

    expect(await findToast(`Forwarded to ${management} as v1`)).toBeInTheDocument();
    expect(api.called(FORWARD_ROUTE)).toHaveLength(1);
  });

  it("stays on the page and reloads the check when the forward is refused", async () => {
    const api = await openCheck(cleanDraft, lead, {
      "POST /intel/ttp-reports/:id/forward": reply(409, { detail: "The version check has open items" }),
    });

    fireEvent.click(button("Forward as v1"));

    expect(await findToast("The version check has open items")).toBeInTheDocument();
    await expect.poll(() => api.called(DRAFT_ROUTE)).toHaveLength(2);
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("shows any other forward failure", async () => {
    await openCheck(cleanDraft, lead, {
      "POST /intel/ttp-reports/:id/forward": reply(500, { detail: "Pipeline unavailable" }),
    });

    fireEvent.click(button("Forward as v1"));

    expect(await findToast("Pipeline unavailable")).toBeInTheDocument();
    expect(button("Forward as v1")).toBeEnabled();
  });

  it("cannot forward a report that is no longer with the Intel cell", async () => {
    const withManagement = {
      ...inReview,
      raw_status: "with_management" as const,
      status_label: { code: "under_review", label: "Under review: Management", stage: "Management" },
    };
    await openCheck(cleanDraft, lead, {}, withManagement);

    expect(
      screen.getByText(
        `The report is under review: management; it can be forwarded only while it is with the ${lead.org.labels.intel_cell}.`,
      ),
    ).toBeInTheDocument();
    expect(button("Forward as v1")).toBeDisabled();
    expect(button("Forward as v1")).toHaveAttribute(
      "title",
      `The report is not with the ${lead.org.labels.intel_cell}`,
    );
  });
});

describe("Version check: the check list", () => {
  const [tlpItem] = draft.check;

  it("says the check is ready when nothing is open", async () => {
    await openCheck(cleanDraft);

    expect(within(checkPanel()).getByText("ready")).toBeInTheDocument();
    expect(within(checkPanel()).getByText(/Every event has a management description/)).toBeInTheDocument();
    expect(button("Forward as v1")).toBeEnabled();
  });

  it("marks the items that cannot be waived, and does not count a waived item as open", async () => {
    const waived = waivableItem({ waived: true, waiver_reason: "No system in the logs" });
    await openCheck({ ...draft, check: [tlpItem!, waived] });

    expect(within(checkPanel()).getByText("1 open")).toBeInTheDocument();
    expect(within(checkPanel()).getByText(tlpItem!.text).parentElement).toHaveTextContent("Cannot be waived");
    expect(within(checkPanel()).getByText("Waived: No system in the logs")).toBeInTheDocument();
    expect(within(checkPanel()).queryByRole("button", { name: "Waive" })).not.toBeInTheDocument();
  });

  it("shows the items about an event on the event", async () => {
    const onEvent = waivableItem({
      code: "v_event_desc",
      text: "Describe this event.",
      target_type: "event",
      target_id: event.id,
    });
    await openCheck({ ...cleanDraft, check: [onEvent] });

    expect(within(checkPanel()).getByText("1 item(s) on events (shown inline).")).toBeInTheDocument();
    const item = screen.getByText("Describe this event.").closest("li")!;
    expect(item).toHaveClass("has-gap");
    fireEvent.click(within(item).getByRole("button", { name: "Waive" }));
    expect(within(screen.getByRole("dialog")).getByText("Describe this event.")).toBeInTheDocument();
  });

  it("waives a stored item with the reason, without saving first", async () => {
    const stored = waivableItem();
    const api = await openCheck({ ...cleanDraft, check: [stored] }, lead, {
      "POST /ttp-reports/:id/gaps/:gap/waive": {},
    });

    fireEvent.click(within(checkPanel()).getByRole("button", { name: "Waive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Reason"), { target: { value: "No system in the logs" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive" }));

    await expect.poll(() => api.called(DRAFT_ROUTE)).toHaveLength(2);
    expect(api.called(`POST /ttp-reports/${inReview.id}/gaps/${stored.id!}/waive`)[0]?.body).toEqual({
      reason: "No system in the logs",
    });
    expect(api.called(SAVE_ROUTE)).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the waive dialog open and shows why when the waive is refused", async () => {
    await openCheck({ ...cleanDraft, check: [waivableItem()] }, lead, {
      "POST /ttp-reports/:id/gaps/:gap/waive": reply(409, { detail: "This item cannot be waived" }),
    });

    fireEvent.click(within(checkPanel()).getByRole("button", { name: "Waive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Reason"), { target: { value: "Not logged" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("This item cannot be waived");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("says an item no longer applies when saving the draft drops it", async () => {
    const unstored = waivableItem({ id: null });
    const api = await openCheck({ ...cleanDraft, check: [unstored] }, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": cleanDraft,
      "POST /ttp-reports/:id/gaps/:gap/waive": {},
    });

    fireEvent.click(within(checkPanel()).getByRole("button", { name: "Waive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Reason"), { target: { value: "Not logged" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This item no longer applies; the version check was updated.",
    );
    expect(api.calls.filter((c) => c.path.includes("/waive"))).toEqual([]);
  });

  describe("an observable the check names", () => {
    const obs = nth(draft.snapshot.observables, 0);
    const candidate = { ...obs, ioc: "candidate" as const };
    const vetItem: DraftGap = waivableItem({
      code: "v_ioc",
      text: `Vet the candidate IOC ${obs.value}.`,
      target_type: "observable",
      target_id: obs.observable_id,
    });
    const withCandidate = {
      ...cleanDraft,
      check: [vetItem],
      snapshot: { ...draft.snapshot, observables: [candidate] },
    };

    it("is vetted in place, and the check reloads", async () => {
      const api = await openCheck(withCandidate, analyst, { "POST /observables/:id/ioc": observable });

      fireEvent.click(within(checkPanel()).getByRole("button", { name: "Confirm as an IOC" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" }));

      expect(await findToast("Confirmed as an IOC")).toBeInTheDocument();
      expect(api.called(`POST /observables/${obs.observable_id}/ioc`)[0]?.body).toEqual({ action: "yes" });
      await expect.poll(() => api.called(DRAFT_ROUTE)).toHaveLength(2);
      expect(api.called(SAVE_ROUTE)).toEqual([]);
    });

    it("saves the lead's unsaved edits before the check reloads", async () => {
      const api = await openCheck(withCandidate, lead, {
        "POST /observables/:id/ioc": observable,
        "PUT /intel/ttp-reports/:id/version-draft": saved({ ...withCandidate, change_note: "Second pass" }),
      });
      fireEvent.change(changeNote(), { target: { value: "Second pass" } });

      fireEvent.click(within(checkPanel()).getByRole("button", { name: "Reject: not an IOC" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reject" }));

      await expect.poll(() => api.called(DRAFT_ROUTE)).toHaveLength(2);
      expect(api.called(SAVE_ROUTE)[0]?.body).toEqual({ change_note: "Second pass" });
    });

    it("says why the unsaved edits could not be saved", async () => {
      await openCheck(withCandidate, lead, {
        "POST /observables/:id/ioc": observable,
        "PUT /intel/ttp-reports/:id/version-draft": reply(409, { detail: "The report has moved on" }),
      });
      fireEvent.change(changeNote(), { target: { value: "Second pass" } });

      fireEvent.click(within(checkPanel()).getByRole("button", { name: "Confirm as an IOC" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" }));

      expect(await findToast("The report has moved on")).toBeInTheDocument();
    });
  });
});

describe("Version check: edits made while the draft reloads", () => {
  it("regression: keeps what was typed while a save was in flight", async () => {
    let release = (): void => undefined;
    await openCheck(draft, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": (call: { body: unknown }) =>
        new Promise((resolve) => (release = () => resolve({ ...draft, ...(call.body as Partial<VersionDraft>) }))),
    });
    fireEvent.change(textForManagement(), { target: { value: "Files left for an outside server." } });
    fireEvent.click(button(/Save changes/));
    fireEvent.change(changeNote(), { target: { value: "Initial report." } });
    fireEvent.change(eventBox(), { target: { value: "A beacon to the outside server." } });
    release();

    expect(await findToast("Saved; version check updated")).toBeInTheDocument();
    expect(textForManagement()).toHaveValue("Files left for an outside server.");
    expect(changeNote()).toHaveValue("Initial report.");
    expect(eventBox()).toHaveValue("A beacon to the outside server.");
    expect(button(/Save changes/)).toBeEnabled();
  });

  it("regression: keeps unsaved edits when the draft reloads after a waiver", async () => {
    const item = waivableItem();
    // a server that keeps what was saved
    let stored: VersionDraft = { ...draft, check: [...draft.check, item] };
    const api = await openCheck(stored, lead, {
      "GET /intel/ttp-reports/:id/version-draft": () => stored,
      "POST /ttp-reports/:id/gaps/:gap/waive": {},
      "PUT /intel/ttp-reports/:id/version-draft": (call: { body: unknown }) => {
        const { change_note, management_text } = call.body as Partial<VersionDraft>;
        stored = { ...stored, ...(change_note === undefined ? {} : { change_note }) };
        stored = { ...stored, ...(management_text === undefined ? {} : { management_text }) };
        return stored;
      },
    });
    fireEvent.change(changeNote(), { target: { value: "Initial report." } });
    fireEvent.click(within(checkPanel()).getByRole("button", { name: "Waive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Out of scope" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive" }));
    fireEvent.change(textForManagement(), { target: { value: "Typed while the waiver went through." } });

    await expect.poll(() => api.called(DRAFT_ROUTE)).toHaveLength(2);
    expect(textForManagement()).toHaveValue("Typed while the waiver went through.");
    expect(changeNote()).toHaveValue("Initial report.");
  });
});
