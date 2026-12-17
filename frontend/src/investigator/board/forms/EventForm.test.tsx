import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, latestToast, mockApi, nth, reply } from "../../../test/render";
import { EventForm } from "./EventForm";
import { draftFromEvent, type EventDraft } from "./eventDraft";
import { SystemPicker } from "./SystemPicker";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import type { TimelineEvent } from "@shared/types";

const inv = recordedBoard.investigation;

describe("event endpoints (defect 67)", () => {
  function openForm() {
    mockApi({
      "GET /investigations/:id/evidence": [],
      "GET /investigations/:id/observables": [],
      "GET /workspaces/:ws/systems": [],
    });
    renderInBoard(<EventForm invId={inv.id} wsId={inv.workspace_id} draft={{}} onClose={vi.fn()} onSaved={vi.fn()} />);
    return screen.getByPlaceholderText("Where it came from (optional)");
  }

  it("doesn't offer a MAC address as an event's source", () => {
    const source = openForm();
    fireEvent.focus(source);
    fireEvent.change(source, { target: { value: "00:1a:2b:3c:4d:5e" } });
    expect(screen.queryByRole("option", { name: /^Use / })).not.toBeInTheDocument(); // not as a MAC, nor as an IPv6 address or a host name
    expect(screen.queryByText(/MAC address/)).not.toBeInTheDocument();
  });

  it("still offers a typed IP or host name", async () => {
    const source = openForm();
    fireEvent.focus(source);
    fireEvent.change(source, { target: { value: "10.4.2.13" } });
    expect(await screen.findByRole("option", { name: /Use 10\.4\.2\.13/ })).toBeInTheDocument();
    fireEvent.change(source, { target: { value: "WKS-OPS-11" } });
    expect(await screen.findByRole("option", { name: /Use WKS-OPS-11/ })).toBeInTheDocument();
  });

  it("a TTP system field still takes a MAC address", async () => {
    mockApi({ "GET /workspaces/:ws/systems": [] });
    renderInBoard(<SystemPicker wsId={inv.workspace_id} value={null} onChange={vi.fn()} placeholder="Add a source" />);
    const box = screen.getByPlaceholderText("Add a source");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "00:1a:2b:3c:4d:5e" } });
    expect((await screen.findAllByRole("option", { name: /^Use 00:1a:2b:3c:4d:5e/ }))[0]).toHaveTextContent(
      "MAC address",
    );
  });
});

const events = recordedEvents as unknown as TimelineEvent[];
const routed = events.find((e) => e.source && e.target && !e.frozen_by)!;
const host = systems.find((s) => s.kind === "host")!;
const account = observables.find((o) => o.type === "user")!;
const process = observables.find((o) => o.type === "process")!;
const card = cards.find((c) => c.kind === "excerpt")!;
const blank = {
  occurred_at: null,
  precision: "unknown",
  kind: "other",
  source: null,
  target: null,
  principal: null,
  observables: [],
  description_analyst: "",
  description_management: null,
  evidence_ids: [],
  confidence: "medium",
};

function routes(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/evidence": evidence,
    "GET /investigations/:id/observables": observables,
    "GET /workspaces/:ws/systems": systems,
    "POST /investigations/:id/events": {},
    "PATCH /events/:id": {},
    ...extra,
  });
}

function renderForm(draft: EventDraft = {}, onRewrite?: (id: string) => void) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderInBoard(
    <EventForm
      invId={inv.id}
      wsId={inv.workspace_id}
      draft={draft}
      onClose={onClose}
      onSaved={onSaved}
      onRewrite={onRewrite}
    />,
  );
  return { onClose, onSaved };
}

/** The When (UTC) input. */
function timeInput(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>("When (UTC)");
}

/** The moment it holds (how a browser writes the value differs). */
const when = (): string => new Date(`${timeInput().value}Z`).toISOString();

function field(label: string): HTMLElement {
  return screen.getByText(label).closest<HTMLElement>(".field")!;
}

/** Type into the picker with `placeholder`, then pick the first (best) option matching `option`. */
async function pick(placeholder: string, text: string, option: RegExp) {
  await userEvent.type(screen.getByPlaceholderText(placeholder), text);
  await userEvent.click(nth(await screen.findAllByRole("option", { name: option }), 0));
}

function created(api: ReturnType<typeof routes>) {
  return api.called(`POST /investigations/${inv.id}/events`).map((c) => c.body);
}

async function add(onSaved: () => void) {
  await userEvent.click(screen.getByRole("button", { name: /^Add event/ }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
}

describe("New event", () => {
  it("names each field from its label (regression: the labels named nothing)", () => {
    routes();
    renderForm();

    expect(screen.getByLabelText("When (UTC)")).toHaveAttribute("type", "datetime-local");
    expect(screen.getByLabelText("What happened").tagName).toBe("SELECT");
    expect(screen.getByRole("combobox", { name: "Source" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Target (or the system where it happened)" })).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Confidence" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Analyst description" })).toBeInTheDocument();
  });

  it.each([
    ["a log's time", "2026-06-15T08:41:19Z", "2026-06-15T08:41:19.000Z", "second"],
    ["a time with an offset, in UTC", " 2026-06-15 10:41:19+02:00\n", "2026-06-15T08:41:19.000Z", "second"],
    ["an email's date", "Mon, 15 Jun 2026 08:11:58 +0000", "2026-06-15T08:11:58.000Z", "second"],
    ["a date alone", "2026-06-15", "2026-06-15T00:00:00.000Z", "day"],
  ])("takes %s pasted into When (regression: a pasted time was ignored)", async (_what, text, value, precision) => {
    routes();
    renderForm();

    await userEvent.click(timeInput());
    await userEvent.paste(text);

    expect(when()).toBe(value);
    expect(screen.getByLabelText("Precision")).toHaveValue(precision);
  });

  it("keeps the time, and says so, when the pasted text holds none", async () => {
    routes();
    renderForm({ occurred_at: "2026-06-15T08:41:19Z" });

    await userEvent.click(timeInput());
    await userEvent.paste("svchost-helper.exe");

    expect(when()).toBe("2026-06-15T08:41:19.000Z");
    await waitFor(() => expect(latestToast()).toHaveTextContent("No time could be read in what you pasted"));
  });

  it("names the observables and principal pickers, and the evidence group, from their labels", async () => {
    routes();
    renderForm();

    expect(screen.getByRole("combobox", { name: "Observables in this event" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Principal (optional)" })).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Evidence" })).toBeInTheDocument();
  });

  it("offers every kind but containment, which comes from executed action requests", () => {
    routes();
    renderForm();

    expect(screen.getByRole("heading", { name: "New event" })).toBeInTheDocument();
    expect(
      within(field("What happened"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).not.toContain("Containment");
  });

  it("adds an event with its time, kind and the defaults, then closes without a toast", async () => {
    const api = routes();
    const { onClose, onSaved } = renderForm();
    fireEvent.change(timeInput(), { target: { value: "2026-09-21T14:03:11" } });
    await userEvent.selectOptions(screen.getByDisplayValue("Other"), "execution");

    await add(onSaved);

    expect(created(api)).toEqual([
      {
        ...blank,
        occurred_at: expect.stringMatching(/^2026-09-21T14:03:11(\.000)?Z$/) as unknown,
        precision: "second",
        kind: "execution",
      },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeEmptyDOMElement();
  });

  it("reads a time without seconds as on the minute", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    fireEvent.change(timeInput(), { target: { value: "2026-09-21T14:03" } });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Precision" }), "minute");

    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({ occurred_at: "2026-09-21T14:03:00Z", precision: "minute" }),
    ]);
  });

  it.each([
    ["no time", ""],
    ["a time the browser could not read", "2026-13-45T99:99"],
  ])("saves an event with %s as time unknown", async (_what, value) => {
    const api = routes();
    const { onSaved } = renderForm();
    fireEvent.change(timeInput(), { target: { value } });

    await add(onSaved);

    expect(created(api)).toEqual([expect.objectContaining({ occurred_at: null, precision: "unknown" })]);
  });

  it("disables the time with Time unknown, and saves none", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    fireEvent.change(timeInput(), { target: { value: "2026-09-21T14:03:11" } });

    await userEvent.click(screen.getByRole("checkbox", { name: "Time unknown" }));

    expect(timeInput()).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Precision" })).toBeDisabled();
    await add(onSaved);
    expect(created(api)).toEqual([expect.objectContaining({ occurred_at: null, precision: "unknown" })]);
  });

  it("adds an event between a workspace system and a typed IP address", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await pick("Where it came from (optional)", "203.0.113.200", /^Use 203\.0\.113\.200/);
    await pick("System, hostname, or IP", host.label, new RegExp(`^${host.label}`));

    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({ source: { type: "ip", value: "203.0.113.200" }, target: { system_id: host.id } }),
    ]);
  });

  it("clears a picked endpoint", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await pick("System, hostname, or IP", host.label, new RegExp(`^${host.label}`));

    await userEvent.click(
      within(field("Target (or the system where it happened)")).getByRole("button", { name: "Clear" }),
    );

    expect(screen.getByPlaceholderText("System, hostname, or IP")).toBeInTheDocument();
    await add(onSaved);
    expect(created(api)).toEqual([expect.objectContaining({ target: null })]);
  });

  it("adds the account that acted, from the board's observables", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await pick("CORP\\j.moreno", "j.moreno", new RegExp(account.value.replace(/\\/g, "\\\\")));

    await add(onSaved);

    expect(created(api)).toEqual([expect.objectContaining({ principal: { observable_id: account.id } })]);
  });

  it("adds a typed process as the principal", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Principal type" }), "process");
    await pick("powershell.exe", "rundll32.exe", /^Add rundll32\.exe/);

    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({
        principal: expect.objectContaining({ type: "process", value: "rundll32.exe" }) as unknown,
      }),
    ]);
  });

  it("switches the principal between an account and a process", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await pick("CORP\\j.moreno", "svc_backup", /^Add svc_backup/);

    await userEvent.click(screen.getByTitle("svc_backup"));
    await userEvent.click(
      nth(
        within(screen.getByRole("dialog", { name: "Type of svc_backup" })).getAllByRole("option", { name: /Process/ }),
        0,
      ),
    );
    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({
        principal: expect.objectContaining({ type: "process", value: "svc_backup" }) as unknown,
      }),
    ]);
  });

  it("changes the type of an observable typed into the event", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await pick("Search the board's observables or type a value", "evil.example", /^Add evil\.example/);

    await userEvent.click(screen.getByTitle("evil.example"));
    await userEvent.click(
      nth(
        within(screen.getByRole("dialog", { name: "Type of evil.example" })).getAllByRole("option", { name: /URL/ }),
        0,
      ),
    );
    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({ observables: [expect.objectContaining({ type: "url" })] }),
    ]);
  });

  it("clears the principal", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    await pick("CORP\\j.moreno", "j.moreno", new RegExp(account.value.replace(/\\/g, "\\\\")));

    await userEvent.click(screen.getByRole("button", { name: "Clear the principal" }));

    expect(screen.getByRole("combobox", { name: "Principal type" })).toBeInTheDocument();
    await add(onSaved);
    expect(created(api)).toEqual([expect.objectContaining({ principal: null })]);
  });

  it("adds the observables seen in the event, and drops one removed again", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    const placeholder = "Search the board's observables or type a value";
    await pick(placeholder, process.value, new RegExp(process.value));
    await pick(placeholder, "evil.example", /^Add evil\.example/);

    await userEvent.click(within(field("Observables in this event")).getAllByRole("button", { name: "Remove" })[0]!);
    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({ observables: [expect.objectContaining({ value: "evil.example" })] }),
    ]);
  });

  it("adds the descriptions, the confidence and the evidence", async () => {
    const api = routes();
    const { onSaved } = renderForm();
    const ev = nth(evidence, 1);
    await userEvent.type(screen.getByPlaceholderText("What the evidence shows, in your words"), "Word ran PowerShell");
    await userEvent.type(within(field("Management description")).getByRole("textbox"), "Hidden code ran");
    await userEvent.click(screen.getByRole("tab", { name: "High" }));
    await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^E2 ${ev.caption}`) }));

    await add(onSaved);

    expect(created(api)).toEqual([
      expect.objectContaining({
        description_analyst: "Word ran PowerShell",
        description_management: "Hidden code ran",
        confidence: "high",
        evidence_ids: [ev.id],
      }),
    ]);
  });

  it("adds an event made from a card with that card", async () => {
    const api = routes();
    const { onSaved } = renderForm({ occurred_at: routed.occurred_at, kind: routed.kind, card_id: card.id });

    await add(onSaved);

    expect(created(api)).toEqual([expect.objectContaining({ occurred_at: routed.occurred_at, card_id: card.id })]);
  });

  it("saves with Ctrl+Enter", async () => {
    const api = routes();
    const { onSaved } = renderForm();

    await userEvent.type(
      screen.getByPlaceholderText("What the evidence shows, in your words"),
      "x{Control>}{Enter}{/Control}",
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(created(api)).toEqual([expect.objectContaining({ description_analyst: "x" })]);
  });

  it("adds one event when Ctrl+Enter is pressed twice (regression: the key didn't wait for the save)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = routes({ "POST /investigations/:id/events": async () => (await held, {}) });
    const { onSaved } = renderForm();
    const box = screen.getByPlaceholderText("What the evidence shows, in your words");

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    release();

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(created(api)).toHaveLength(1);
  });

  it.each([
    [422, "Bad timestamp '2026-09-31T25:00:00Z'"],
    [409, "The board is closed"],
  ])("stays open and toasts the server's refusal (%i)", async (status, detail) => {
    routes({ "POST /investigations/:id/events": reply(status, { detail }) });
    const { onClose, onSaved } = renderForm();

    await userEvent.click(screen.getByRole("button", { name: /^Add event/ }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(detail));
    expect(screen.getByRole("button", { name: /^Add event/ })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Cancel without saving", async () => {
    const api = routes();
    const { onClose } = renderForm();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(created(api)).toEqual([]);
  });
});

describe("Edit event", () => {
  it("opens on the event and saves it in place", async () => {
    const api = routes();
    const { onSaved } = renderForm(draftFromEvent(routed));
    expect(screen.getByRole("heading", { name: "Edit event" })).toBeInTheDocument();
    expect(timeInput().value).toMatch(new RegExp(`^${routed.occurred_at!.replace("Z", "")}`));
    expect(screen.getByPlaceholderText("What the evidence shows, in your words")).toHaveValue(
      routed.description_analyst,
    );

    await userEvent.click(screen.getByRole("button", { name: /^Save/ }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.called(`PATCH /events/${routed.id}`).map((c) => c.body)).toEqual([
      {
        occurred_at: routed.occurred_at,
        precision: routed.precision,
        kind: routed.kind,
        source: { system_id: routed.source!.system_id },
        target: { system_id: routed.target!.system_id },
        principal: null,
        observables: [],
        description_analyst: routed.description_analyst,
        description_management: routed.description_management,
        evidence_ids: routed.evidence_ids,
        confidence: routed.confidence,
      },
    ]);
    expect(created(api)).toEqual([]);
  });

  it("opens an event without a time with Time unknown ticked", () => {
    routes();
    renderForm(draftFromEvent({ ...routed, occurred_at: null }));

    expect(screen.getByRole("checkbox", { name: "Time unknown" })).toBeChecked();
    expect(timeInput()).toBeDisabled();
  });

  it("toasts the freeze when a report under review cites the event", async () => {
    const frozen = "A TTP report under review cites this event; it is frozen until the report comes back";
    routes({ "PATCH /events/:id": reply(409, { detail: frozen }) });
    const { onClose } = renderForm(draftFromEvent(routed));

    await userEvent.click(screen.getByRole("button", { name: /^Save/ }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(frozen));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers to draft the management description with the coach", async () => {
    routes();
    const onRewrite = vi.fn();
    renderForm(draftFromEvent(routed), onRewrite);

    await userEvent.click(screen.getByText("Draft it with the coach"));

    expect(onRewrite).toHaveBeenCalledWith(routed.id);
  });

  it("names the coach button and the description each for itself (regression KD-42)", () => {
    routes();
    renderForm(draftFromEvent(routed), vi.fn());

    expect(screen.getByRole("button", { name: "Draft it with the coach" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Management description" })).toBeInTheDocument();
  });

  it("focuses the description, and asks the coach nothing, when its label is clicked (regression KD-42)", async () => {
    routes();
    const onRewrite = vi.fn();
    renderForm(draftFromEvent(routed), onRewrite);

    await userEvent.click(screen.getByText("Management description"));

    expect(onRewrite).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Management description" })).toHaveFocus();
  });

  it("offers no coach draft for an event not saved yet", () => {
    routes();
    renderForm({}, vi.fn());

    expect(screen.queryByText("Draft it with the coach")).not.toBeInTheDocument();
  });
});

describe("Event form: the board's evidence", () => {
  it("says why the evidence failed to load, instead of offering none", async () => {
    routes({ "GET /investigations/:id/evidence": reply(500, { detail: "Database unavailable" }) });
    renderForm();

    const error = await screen.findByTestId("load-error");

    expect(field("Evidence")).toContainElement(error);
    expect(error).toHaveTextContent("Could not load the evidence");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByRole("checkbox", { name: /^E1 / })).not.toBeInTheDocument();
  });

  it("loads the evidence again on Try again", async () => {
    const api = routes({ "GET /investigations/:id/evidence": failOnce(evidence) });
    renderForm();
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    const ev = nth(evidence, 1);
    expect(await screen.findByRole("checkbox", { name: new RegExp(`^E2 ${ev.caption}`) })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/evidence`)).toHaveLength(2);
  });
});

describe("Event form: Escape goes to the topmost layer", () => {
  it("closes an open picker's list, not the dialog (regression: Escape closed the dialog and lost its input)", async () => {
    routes();
    const { onClose } = renderForm();
    await userEvent.type(screen.getByPlaceholderText("Where it came from (optional)"), "WKS");
    expect(document.querySelector(".combo-list")).not.toBeNull();

    await userEvent.keyboard("{Escape}");

    expect(document.querySelector(".combo-list")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("Where it came from (optional)")).toHaveValue("WKS");
  });

  it("closes the dialog on Escape once no list is open", async () => {
    routes();
    const { onClose } = renderForm();
    await userEvent.type(screen.getByPlaceholderText("Where it came from (optional)"), "WKS");
    await userEvent.keyboard("{Escape}");

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes the type finder, not the dialog (regression: Escape closed the dialog and lost its input)", async () => {
    routes();
    const { onClose } = renderForm();
    await pick("Search the board's observables or type a value", "evil.example", /^Add evil\.example/);
    await userEvent.click(screen.getByTitle("evil.example"));
    expect(screen.getByRole("dialog", { name: "Type of evil.example" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Type of evil.example" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTitle("evil.example")).toBeInTheDocument();
  });
});
