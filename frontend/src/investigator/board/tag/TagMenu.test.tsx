import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { registerCustomTypes } from "@shared/observables/labels";
import type { BoardHeader, Card, Chip, CopLookupHit, Permissions, TTPReport } from "@shared/types";
import { failOnce, latestToast, mockApi, reply } from "../../../test/render";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import obsIndex from "../../../test/fixtures/api/workspace-observable-index.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import releases from "../../../test/fixtures/api/workspace-cop-releases.json";
import recordedTtp from "../../../test/fixtures/api/ttp-report.json";
import { qk } from "../../data";
import { SystemPanelContext, type SystemPanelApi } from "../../systems/context";
import { closedPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import type { TagRequest } from "../ctx";
import { textBefore } from "./selection";
import { TagMenu } from "./TagMenu";

const inv = recordedBoard.investigation;
const RECT = { left: 40, right: 120, top: 200, bottom: 216 };
const allCards = cards as unknown as Card[];
/** The proxy excerpt: its 10.4.2.17 is only a suggested (auto, unconfirmed) chip. */
const proxy = allCards.find((c) => c.chips.some((x) => !x.confirmed))!;
const note = allCards.find((c) => c.kind === "note")!;
const hostChip = note.chips.find((x) => x.type === "host")!; // confirmed, unassessed
const ipChip = note.chips.find((x) => x.type === "ip")!; // confirmed, and the Fusion cell said yes
const suggested = proxy.chips.find((x) => !x.confirmed)!;
const fs01 = systems.find((s) => s.label === "FS-01")!;
const wks = systems.find((s) => s.label === hostChip.value)!;

/** A selection of `text` in card `c`, as the stream sends it. */
function sel(text: string, c: Card = proxy): TagRequest {
  const start = c.body.indexOf(text);
  return { text, rect: RECT, cardId: c.id, start, end: start + text.length, before: textBefore(c.body, start) };
}

/** A click on chip `chip` of card `c`. */
function onChip(chip: Chip, c: Card = note): TagRequest {
  const text = c.body.slice(chip.start, chip.end);
  return {
    text,
    rect: RECT,
    cardId: c.id,
    start: chip.start,
    end: chip.end,
    before: textBefore(c.body, chip.start),
    chip,
  };
}

function routes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /investigations/:id/cards": cards,
    "GET /investigations/:id/observables": observables,
    "GET /workspaces/:ws/observables/index": obsIndex,
    "GET /workspaces/:ws/cop/lookup": [],
    "GET /workspaces/:ws/systems": systems,
    "POST /investigations/:id/observables": (c: { body: { value: string } }) => ({
      id: "io_new",
      observable_id: "obs_new",
      value: c.body.value,
    }),
    ...extra,
  };
}

function panel(): SystemPanelApi {
  return { open: vi.fn(), close: vi.fn(), create: vi.fn() };
}

function open(
  req: TagRequest,
  o: { perms?: Permissions; board?: BoardHeader; ttpId?: string | null; systemPanel?: SystemPanelApi } = {},
) {
  const { systemPanel = panel(), ...ctx } = o;
  const onClose = vi.fn();
  const out = renderInBoard(
    <SystemPanelContext.Provider value={systemPanel}>
      <TagMenu req={req} onClose={onClose} />
    </SystemPanelContext.Provider>,
    ctx,
  );
  return { ...out, onClose, systemPanel };
}

function menuEl(): HTMLElement {
  return screen.getByRole("dialog", { name: "Tag as an observable" });
}

function press(key: string, init: Partial<KeyboardEventInit> = {}, target: Element = menuEl()): void {
  fireEvent.keyDown(target, { key, ...init });
}

function activeRow(): HTMLElement {
  return within(menuEl())
    .getAllByRole("option")
    .find((r) => r.getAttribute("aria-selected") === "true")!;
}

function tagged(api: ReturnType<typeof mockApi>) {
  return api.called(`POST /investigations/${inv.id}/observables`).map((c) => c.body as Record<string, unknown>);
}

afterEach(() => registerCustomTypes([]));

describe("Tag menu: types", () => {
  it("tags the selection as its best guess with Enter, citing the card's span and evidence", async () => {
    const api = mockApi(routes());
    const { onClose, ctx, client } = open(onChip(suggested, proxy));
    expect(within(menuEl()).getByText("suggested")).toBeInTheDocument();
    await waitFor(() => expect(client.getQueryData(qk.cards(inv.id))).toBeDefined()); // the card's evidence is known
    expect(activeRow()).toHaveTextContent("best guess");

    press("Enter");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(tagged(api)).toEqual([
      {
        type: "ip",
        subtype: "ipv4",
        value: suggested.value,
        mark: "observed",
        ioc: false,
        evidence_ids: [proxy.evidence!.id],
        card_id: proxy.id,
        start: suggested.start,
        end: suggested.end,
      },
    ]);
    await waitFor(() => expect(latestToast()).toHaveTextContent(`Tagged IPv4 ${suggested.value}`));
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("moves the highlight with the arrows, and stays inside the rows", () => {
    mockApi(routes());
    open(sel(suggested.value));
    const first = activeRow();

    press("ArrowUp");
    expect(activeRow()).toBe(first);
    press("ArrowDown");
    press("ArrowDown");
    press("ArrowUp");

    expect(within(menuEl()).getAllByRole("option").indexOf(activeRow())).toBe(1);
  });

  it("picks a numbered type with its number key", async () => {
    const api = mockApi(routes());
    open(sel(hostChip.value, note));
    const second = within(menuEl()).getAllByRole("option")[1]!;
    expect(second).toHaveTextContent(/^2Subject line/);

    press("2");

    await waitFor(() => expect(tagged(api).map((b) => b.type)).toEqual(["email_subject"]));
  });

  it("ignores number keys with a modifier, and keys typed in a field", () => {
    const api = mockApi(routes());
    open({ text: "", free: true, rect: RECT });
    fireEvent.change(screen.getByRole("textbox", { name: "Value" }), { target: { value: "10.4.2.99" } });

    press("1", { ctrlKey: true });
    press("1", {}, screen.getByRole("textbox", { name: "Value" }));
    press("x");

    expect(screen.getByRole("dialog", { name: "Tag as an observable" })).toBeInTheDocument();
    expect(tagged(api)).toEqual([]);
  });

  it("opens a group's subtypes with →, and ← closes them back to the head", () => {
    mockApi(routes());
    open(sel(suggested.value));
    const before = within(menuEl()).getAllByRole("option").length;

    press("ArrowRight");
    const opened = within(menuEl()).getAllByRole("option");
    expect(opened.length).toBeGreaterThan(before);
    expect(opened[1]).toHaveClass("tm-sub-row");
    press("ArrowDown");
    press("ArrowLeft");

    expect(within(menuEl()).getAllByRole("option")).toHaveLength(before);
    expect(within(menuEl()).getAllByRole("option").indexOf(activeRow())).toBe(0);
  });

  it("tags a subtype picked from an open group", async () => {
    const api = mockApi(routes());
    open(sel(suggested.value));

    press("ArrowRight");
    press("ArrowDown");
    press("ArrowDown");
    expect(activeRow()).toHaveTextContent("CIDR range");
    press("Enter");

    await waitFor(() => expect(tagged(api).map((b) => [b.type, b.subtype])).toEqual([["ip", "cidr"]]));
  });

  it("opens a group that matched nothing instead of guessing a type in it", async () => {
    const api = mockApi(routes());
    open(sel(hostChip.value, note));
    const hash = screen.getByRole("option", { name: /Hash…/ });

    fireEvent.click(hash);

    expect(await screen.findByRole("option", { name: /JA3 · Hash/ })).toBeInTheDocument();
    expect(tagged(api)).toEqual([]);
  });

  it("says which value to type in an empty free menu, then offers types for what is typed", async () => {
    const api = mockApi(routes());
    open({ text: "", free: true, rect: RECT });
    expect(screen.getByText("Type a value: IP, domain, hash, account, URL…")).toBeInTheDocument();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Flag as IOC candidateI"]);

    const box = screen.getByRole("textbox", { name: "Value" });
    fireEvent.change(box, { target: { value: "evil-cdn.example" } });
    press("Enter", {}, box);

    await waitFor(() => expect(tagged(api).map((b) => [b.type, b.value])).toEqual([["domain", "evil-cdn.example"]]));
    expect(tagged(api)[0]).not.toHaveProperty("card_id");
  });

  it("refuses an IP type for a value that is no address before sending it, and stays open", async () => {
    const api = mockApi(routes());
    const { onClose } = open({ text: "", free: true, rect: RECT });
    fireEvent.change(screen.getByRole("textbox", { name: "Value" }), { target: { value: "10.4.2.300" } });
    fireEvent.click(screen.getByRole("option", { name: /Address…/ }));

    fireEvent.click(await screen.findByRole("option", { name: /IPv6 · IP address/ }));

    expect(await screen.findByText("10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range")).toBeInTheDocument();
    expect(tagged(api)).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the menu open when the tag fails, and says why", async () => {
    mockApi(routes({ "POST /investigations/:id/observables": reply(500, { detail: "Database is down" }) }));
    const { onClose } = open(sel(suggested.value));

    press("Enter");

    expect(await screen.findByText("Database is down")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(menuEl()).toBeInTheDocument();
  });

  it("says Saving… while a tag is in flight, and doesn't tag twice", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = mockApi(
      routes({
        "POST /investigations/:id/observables": async () => {
          await held;
          return { id: "io_new", observable_id: "obs_new" };
        },
      }),
    );
    open(sel(suggested.value));

    press("Enter");
    expect(await within(menuEl()).findByText("Saving…")).toBeInTheDocument();
    press("Enter");
    release();

    await waitFor(() => expect(tagged(api)).toHaveLength(1));
  });
});

describe("Tag menu: Other…", () => {
  it("finds any type for the value in the finder, and Back returns to the rows", async () => {
    const api = mockApi(routes());
    open(sel(suggested.value));

    fireEvent.click(screen.getByRole("option", { name: /Other…/ }));
    expect(screen.getByText(/Choose a type for/)).toHaveTextContent(`Choose a type for ${suggested.value}`);
    expect(within(menuEl()).getByText("Esc back")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("option", { name: /Other…/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /Other…/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find a type" }), { target: { value: "CIDR" } });
    fireEvent.click(screen.getByRole("option", { name: /^CIDR range/ }));

    await waitFor(() => expect(tagged(api).map((b) => [b.type, b.subtype])).toEqual([["ip", "cidr"]]));
  });

  it("offers the organization's custom types, marked custom", async () => {
    registerCustomTypes([{ key: "x_mutex", label: "Mutex" }]);
    const api = mockApi(routes());
    open(sel(suggested.value));

    fireEvent.click(screen.getByRole("option", { name: /Other…/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find a type" }), { target: { value: "mutex" } });
    const mutex = screen.getByRole("option", { name: /Mutex/ });
    expect(within(mutex).getByText("custom")).toBeInTheDocument();
    fireEvent.click(mutex);

    await waitFor(() => expect(tagged(api).map((b) => [b.type, b.subtype])).toEqual([["x_mutex", "custom"]]));
    expect(await screen.findByText(`Tagged Mutex ${suggested.value}`)).toBeInTheDocument();
  });

  it("names a new type for everyone and tags the value with it", async () => {
    const api = mockApi(routes({ "POST /observable-types": { key: "x_named_pipe", label: "Named pipe" } }));
    open(sel(suggested.value));

    fireEvent.click(screen.getByRole("option", { name: /Other…/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find a type" }), { target: { value: "Named pipe" } });
    fireEvent.click(screen.getByRole("option", { name: /Add the type Named pipe/ }));

    await waitFor(() => expect(tagged(api).map((b) => b.type)).toEqual(["x_named_pipe"]));
    expect(api.called("POST /observable-types").map((c) => c.body)).toEqual([{ label: "Named pipe" }]);
  });

  it("Escape in a panel goes back to the rows, and Escape again closes the menu", () => {
    mockApi(routes());
    const { onClose } = open(sel(suggested.value));
    fireEvent.click(screen.getByRole("option", { name: /This identifies/ }));
    expect(screen.getByText(/Which system does/)).toBeInTheDocument();

    press("Escape");
    expect(screen.queryByText(/Which system does/)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    press("Escape");

    expect(onClose).toHaveBeenCalled();
  });
});

describe("Tag menu: events", () => {
  it.each([
    ["2026-09-21T14:31:07Z", "2026-09-21 14:31:07Z", "2026-09-21T14:31:07.000Z", "second"],
    ["2026-09-21", "2026-09-21 00:00:00Z", "2026-09-21T00:00:00.000Z", "day"],
  ])("makes an event at %s", (text, hint, at, precision) => {
    mockApi(routes());
    const req = { text, rect: RECT, cardId: proxy.id };
    const { ctx, onClose } = open(req);

    const row = screen.getByRole("option", { name: /Make event at this time/ });
    expect(row).toHaveTextContent(hint);
    fireEvent.click(row);

    expect(onClose).toHaveBeenCalled();
    expect(ctx.openEvent).toHaveBeenCalledWith({ occurred_at: at, precision, card_id: proxy.id });
  });

  it("makes an event when a time is accepted as its type: times aren't stored as observables", async () => {
    const api = mockApi(routes());
    const { ctx } = open({ text: "2026-09-21T14:31:07Z", rect: RECT });

    press("Enter");

    await waitFor(() =>
      expect(ctx.openEvent).toHaveBeenCalledWith({
        occurred_at: "2026-09-21T14:31:07.000Z",
        precision: "second",
        card_id: null,
      }),
    );
    expect(tagged(api)).toEqual([]);
  });
});

describe("Tag menu: systems", () => {
  async function identifyAs(label: string): Promise<void> {
    fireEvent.click(screen.getByRole("option", { name: /This identifies/ }));
    const search = await screen.findByPlaceholderText("Search systems");
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: label } });
    fireEvent.click(await screen.findByRole("option", { name: new RegExp(label) }));
  }

  it("says which system the value identifies", async () => {
    const api = mockApi(routes({ "POST /systems/:id/identifiers": {} }));
    const { onClose } = open(sel(suggested.value));

    await identifyAs(wks.label);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(tagged(api)).toHaveLength(1);
    expect(api.called(`POST /systems/${wks.id}/identifiers`).map((c) => c.body)).toEqual([
      { type: "ip", value: suggested.value },
    ]);
    expect(await screen.findByText(`${suggested.value} now identifies ${wks.label}`)).toBeInTheDocument();
  });

  it("offers to merge when the value already identifies another system", async () => {
    const api = mockApi(
      routes({
        "POST /systems/:id/identifiers": reply(409, {
          detail: { offer: "merge", message: `${suggested.value} already identifies ${wks.label}`, system: wks },
        }),
        "POST /systems/:id/merge": {},
      }),
    );
    const { onClose } = open(sel(suggested.value));

    await identifyAs(fs01.label);
    expect(await screen.findByText(`${suggested.value} already identifies ${wks.label}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Merge/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.called(`POST /systems/${fs01.id}/merge`).map((c) => c.body)).toEqual([{ system_ids: [wks.id] }]);
    expect(
      await screen.findByText(`${wks.label} merged into ${fs01.label} (undo from the system panel)`),
    ).toBeInTheDocument();
  });

  it("opens the other system instead of merging, or goes back", async () => {
    mockApi(
      routes({
        "POST /systems/:id/identifiers": reply(409, {
          detail: { offer: "merge", message: "Already identifies another system", system: wks },
        }),
      }),
    );
    const { onClose, systemPanel } = open(sel(suggested.value));
    await identifyAs(fs01.label);
    await screen.findByText("Already identifies another system");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("option", { name: /This identifies/ })).toBeInTheDocument();
    await identifyAs(fs01.label);
    fireEvent.click(await screen.findByRole("button", { name: `Open ${wks.label}` }));

    expect(onClose).toHaveBeenCalled();
    expect(systemPanel.open).toHaveBeenCalledWith(wks.id);
  });

  it("shows any other refusal to add the identifier", async () => {
    mockApi(routes({ "POST /systems/:id/identifiers": reply(403, { detail: "Only the team adds identifiers" }) }));
    open(sel(suggested.value));

    await identifyAs(fs01.label);

    expect(await screen.findByText("Only the team adds identifiers")).toBeInTheDocument();
  });

  it("creates a new system named by the value", async () => {
    const api = mockApi(routes());
    const { systemPanel } = open(sel(suggested.value));
    fireEvent.click(screen.getByRole("option", { name: /This identifies/ }));

    fireEvent.click(await screen.findByRole("button", { name: `New system named by ${suggested.value}` }));

    await waitFor(() => expect(systemPanel.create).toHaveBeenCalledWith({ type: "ip", value: suggested.value }));
    expect(tagged(api)).toHaveLength(1);
  });

  it("→ on 'This identifies…' opens the system picker", async () => {
    mockApi(routes());
    open(sel(suggested.value));

    fireEvent.mouseEnter(screen.getByRole("option", { name: /This identifies/ }));
    press("ArrowRight");

    expect(await screen.findByPlaceholderText("Search systems")).toBeInTheDocument();
  });

  it("imports a system the COP knows by this value", async () => {
    const release = releases[0]!;
    const hit: CopLookupHit = {
      release_id: release.id,
      release_number: release.number,
      cop_system_id: "csys_wks_fin_07",
      label: wks.label,
      role: "workstation",
      band: "blue",
    };
    const api = mockApi(
      routes({ "GET /workspaces/:ws/cop/lookup": [hit], "POST /workspaces/:ws/cop/releases/:rid/import": {} }),
    );
    open(sel(suggested.value));

    const row = await screen.findByRole("option", { name: new RegExp(`Import ${wks.label} from the COP`) });
    expect(row).toHaveTextContent(`release #${release.number} · workstation`);
    fireEvent.click(row);

    await waitFor(() =>
      expect(
        api.called(`POST /workspaces/${inv.workspace_id}/cop/releases/${release.id}/import`).map((c) => c.body),
      ).toEqual([{ cop_system_ids: ["csys_wks_fin_07"] }]),
    );
    expect(api.calls.find((c) => c.path.endsWith("/cop/lookup"))!.query.get("value")).toBe(suggested.value);
    expect(await screen.findByText(`Imported ${wks.label} from the COP`)).toBeInTheDocument();
  });
});

describe("Tag menu: IOCs", () => {
  it("I flags a new tag as an IOC candidate when the Fusion cell confirms IOCs", async () => {
    const api = mockApi(routes());
    open(sel(suggested.value));

    press("i");
    expect(within(menuEl()).getByText("IOC candidate: Fusion cell confirms")).toBeInTheDocument();
    expect(
      within(screen.getByRole("option", { name: /Flag as IOC candidate/ })).getByRole("checkbox", { hidden: true }),
    ).toBeChecked();
    press("Enter");

    await waitFor(() => expect(tagged(api).map((b) => b.ioc)).toEqual([true]));
  });

  it("flags a new tag as an IOC outright when the team decides", async () => {
    const api = mockApi(routes());
    const teamFlags = { ...recordedBoard, settings: { ...recordedBoard.settings, ioc_mode: "team_flags" } };
    open(sel(suggested.value), { board: teamFlags as BoardHeader });

    fireEvent.click(screen.getByRole("option", { name: /Flag as IOC/ }));
    expect(within(menuEl()).getByText("counts as an IOC")).toBeInTheDocument();
    press("I");
    expect(within(menuEl()).queryByText("counts as an IOC")).not.toBeInTheDocument();
    press("Enter");

    await waitFor(() => expect(tagged(api).map((b) => b.ioc)).toEqual([false]));
  });

  it("flags a tagged value that nobody assessed yet", async () => {
    const api = mockApi(routes({ "POST /observables/:id/ioc": {} }));
    const { onClose } = open(onChip(hostChip));

    press("i");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.called(`POST /observables/${hostChip.observable_id}/ioc`).map((c) => c.body)).toEqual([
      { action: "flag", note: "" },
    ]);
    expect(await screen.findByText("Flagged as an IOC candidate for the Fusion cell")).toBeInTheDocument();
  });

  it("removes the team's IOC flag", async () => {
    const api = mockApi(routes({ "POST /observables/:id/ioc": {} }));
    open(onChip({ ...hostChip, ioc: "candidate" }));

    fireEvent.click(screen.getByRole("option", { name: /Remove the IOC flag/ }));

    await waitFor(() =>
      expect(api.called(`POST /observables/${hostChip.observable_id}/ioc`).map((c) => c.body)).toEqual([
        { action: "unflag", note: "" },
      ]),
    );
    expect(await screen.findByText("IOC flag removed")).toBeInTheDocument();
  });

  it("leaves the Fusion cell's decision alone, and says who can change it", async () => {
    const api = mockApi(routes());
    open(onChip(ipChip));

    expect(await screen.findByRole("note")).toHaveTextContent(
      "IOC: The Fusion cell set this IOC decision; ask them to change it.",
    );
    expect(screen.queryByRole("option", { name: /IOC/ })).not.toBeInTheDocument();
    expect(within(menuEl()).queryByText(/I IOC/)).not.toBeInTheDocument();
    press("i");

    expect(await screen.findByText("The Fusion cell set this IOC decision; ask them to change it")).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("says 'Not an IOC' when the Fusion cell decided no", async () => {
    const no = observables.map((o) =>
      o.observable_id === hostChip.observable_id ? { ...o, ioc: "no", ioc_by_role: "intel" } : o,
    );
    mockApi(routes({ "GET /investigations/:id/observables": no }));
    open(onChip(hostChip));

    expect(await screen.findByRole("note")).toHaveTextContent(/^Not an IOC: /);
  });
});

describe("Tag menu: a tagged chip", () => {
  it("shows its type as current, and keeping it writes nothing", async () => {
    const api = mockApi(routes());
    const { onClose } = open(onChip(hostChip));

    expect(within(menuEl()).getByTitle("Already on this investigation")).toHaveTextContent("Hostname");
    expect(activeRow()).toHaveTextContent("current");
    press("Enter");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("changes its subtype in place", async () => {
    const api = mockApi(routes({ "PATCH /investigations/:id/observables/:oid": {} }));
    open(onChip(hostChip));

    press("ArrowRight");
    fireEvent.click(screen.getByRole("option", { name: /Internal FQDN · Hostname/ }));

    await waitFor(() =>
      expect(
        api.called(`PATCH /investigations/${inv.id}/observables/${hostChip.observable_id}`).map((c) => c.body),
      ).toEqual([{ subtype: "fqdn" }]),
    );
  });

  it("re-tags it as another type: the old observable goes, a new one comes", async () => {
    const api = mockApi(routes({ "DELETE /investigations/:id/observables/:oid": {} }));
    open(onChip(hostChip));

    press("2");

    await waitFor(() => expect(tagged(api).map((b) => b.type)).toEqual(["email_subject"]));
    expect(api.called(`DELETE /investigations/${inv.id}/observables/${hostChip.observable_id}`)).toHaveLength(1);
  });

  it("opens the chip's group when its type is not the best guess", async () => {
    mockApi(routes());
    open(onChip({ ...hostChip, subtype: "fqdn" }));

    await waitFor(() => expect(activeRow()).toHaveTextContent(/Internal FQDN.*current/));
    expect(activeRow()).toHaveClass("tm-sub-row");
  });

  it("removes it from the investigation", async () => {
    const api = mockApi(routes({ "DELETE /investigations/:id/observables/:oid": {} }));
    open(onChip(hostChip));

    fireEvent.click(screen.getByRole("option", { name: /Remove from this investigation/ }));

    await waitFor(() =>
      expect(api.called(`DELETE /investigations/${inv.id}/observables/${hostChip.observable_id}`)).toHaveLength(1),
    );
    expect(await screen.findByText(`Removed ${hostChip.value}`)).toBeInTheDocument();
  });
});

describe("Tag menu: the TTP draft", () => {
  const draft = {
    ...(recordedTtp as unknown as TTPReport),
    editable: true,
    raw_status: "draft",
    fields: [
      ...recordedTtp.fields,
      {
        key: "c2",
        kind: "observable",
        label: "C2 address",
        requirement: "required",
        satisfied: false,
        count: 0,
        types: ["ip"],
      },
    ],
  } as unknown as TTPReport;

  it("files the value under a draft field it fits, or as supporting", async () => {
    const api = mockApi(routes({ "GET /ttp-reports/:id": draft, "POST /ttp-reports/:id/observables": {} }));
    open(sel(suggested.value), { ttpId: draft.id });

    expect(await screen.findByRole("option", { name: /Add to draft as supporting/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /Add to draft as C2 address/ }));

    await waitFor(() =>
      expect(api.called(`POST /ttp-reports/${draft.id}/observables`).map((c) => c.body)).toEqual([
        { observable_id: "obs_new", field_key: "c2" },
      ]),
    );
    expect(await screen.findByText(`Filed under C2 address in ${draft.key}`)).toBeInTheDocument();
  });

  it("offers nothing for a report that isn't an editable draft", async () => {
    mockApi(routes({ "GET /ttp-reports/:id": recordedTtp }));
    open(sel(suggested.value), { ttpId: recordedTtp.id });

    await waitFor(() => expect(screen.getByRole("option", { name: /This identifies/ })).toBeInTheDocument());
    expect(screen.queryByRole("option", { name: /Add to draft/ })).not.toBeInTheDocument();
  });
});

describe("Tag menu: closing", () => {
  it("closes on Escape, on a press outside it, and when the window resizes", () => {
    mockApi(routes());
    const { onClose } = open(sel(suggested.value));

    press("Escape");
    fireEvent.mouseDown(document.body);
    fireEvent(window, new Event("resize"));

    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("stays open for a press inside it", () => {
    mockApi(routes());
    const { onClose } = open(sel(suggested.value));

    fireEvent.mouseDown(activeRow());

    expect(onClose).not.toHaveBeenCalled();
  });

  it("gives the focus and selection back to the field it was opened from", () => {
    mockApi(routes());
    const ta = document.body.appendChild(document.createElement("textarea"));
    ta.value = `beacon to ${suggested.value}`;
    open({ text: suggested.value, rect: RECT, restore: { el: ta, start: 10, end: ta.value.length } });
    expect(document.activeElement).toBe(menuEl());

    press("Escape");

    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([10, ta.value.length]);
    ta.remove();
  });
});

describe("Tag menu: read-only", () => {
  it("offers the types but no actions on a closed board, and tags nothing", async () => {
    const api = mockApi(routes());
    open(sel(suggested.value), { perms: closedPerms() });

    expect(screen.queryByRole("option", { name: /This identifies|IOC|Make event/ })).not.toBeInTheDocument();
    press("i");
    press("Enter");

    expect(await screen.findByText("The board is read-only right now")).toBeInTheDocument();
    expect(tagged(api)).toEqual([]);
    expect(api.calls.some((c) => c.path.endsWith("/cop/lookup"))).toBe(false);
  });

  it("says the board is read-only when a time is accepted, and opens no event (regression: it opened New event)", async () => {
    mockApi(routes());
    const { ctx } = open({ text: "2026-09-21T14:31:07Z", rect: RECT }, { perms: closedPerms() });

    press("Enter");

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is read-only right now"));
    expect(ctx.openEvent).not.toHaveBeenCalled();
  });
});

describe("Tag menu: placement", () => {
  /** The menu measures 300 by 300 pixels; the window is jsdom's 1024 by 768. */
  function sized(): void {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  }

  it("opens below a selection when it fits there", async () => {
    sized();
    mockApi(routes());
    open(sel(suggested.value));

    await waitFor(() => expect(menuEl()).toHaveStyle({ top: `${RECT.bottom + 6}px`, left: `${RECT.left}px` }));
  });

  it("opens above a selection near the bottom of the window", async () => {
    sized();
    mockApi(routes());
    open({ ...sel(suggested.value), rect: { left: 900, right: 980, top: 740, bottom: 756 } });

    await waitFor(() => expect(menuEl()).toHaveStyle({ top: `${740 - 6 - 300}px`, left: `${1024 - 300 - 8}px` }));
  });

  it("grows a typed value's menu up from the selection", async () => {
    sized();
    mockApi(routes());
    open({ text: "", free: true, rect: { left: 40, right: 40, top: 740, bottom: 740 } });

    await waitFor(() => expect(menuEl()).toHaveStyle({ bottom: `${768 - 740 + 6}px` }));
  });
});

describe("Tag menu: failed loads", () => {
  const release = releases[0]!;
  const hit: CopLookupHit = {
    release_id: release.id,
    release_number: release.number,
    cop_system_id: "csys_wks_fin_07",
    label: wks.label,
    role: "workstation",
    band: "blue",
  };

  it("says why the COP lookup failed, instead of offering no import", async () => {
    mockApi(routes({ "GET /workspaces/:ws/cop/lookup": reply(500, { detail: "The COP is offline" }) }));
    open(sel(suggested.value));

    const error = await within(menuEl()).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not look the value up in the COP");
    expect(error).toHaveTextContent("The COP is offline");
    expect(screen.queryByRole("option", { name: /from the COP/ })).not.toBeInTheDocument();
  });

  it("looks the value up in the COP again on Try again", async () => {
    const api = mockApi(routes({ "GET /workspaces/:ws/cop/lookup": failOnce([hit]) }));
    open(sel(suggested.value));
    const error = await within(menuEl()).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: new RegExp(`Import ${wks.label} from the COP`) })).toBeVisible();
    expect(within(menuEl()).queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /workspaces/${inv.workspace_id}/cop/lookup`)).toHaveLength(2);
  });

  it("says why the board's observables failed to load on a tagged chip, instead of offering its IOC as undecided", async () => {
    mockApi(routes({ "GET /investigations/:id/observables": reply(500, { detail: "Database unavailable" }) }));
    open(onChip(ipChip));

    const error = await within(menuEl()).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the board's observables");
    expect(error).toHaveTextContent("Database unavailable");
  });

  it("loads the board's observables again on Try again, and then shows the Intel cell's decision", async () => {
    const api = mockApi(routes({ "GET /investigations/:id/observables": failOnce(observables) }));
    open(onChip(ipChip));
    const error = await within(menuEl()).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("note")).toHaveTextContent("IOC: The Fusion cell set this IOC decision");
    expect(within(menuEl()).queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/observables`)).toHaveLength(2);
  });
});

describe("Tag menu: what the actions mean", () => {
  /** The mouse resting on `el` (jsdom has no PointerEvent; React's pointer enter comes from pointerover). */
  function rest(el: Element): void {
    const e = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(e, "pointerType", { value: "mouse" });
    fireEvent(el, e);
  }

  it("explains an IOC candidate beside the flag row, in the organization's labels", async () => {
    mockApi(routes());
    open(sel(suggested.value));
    const row = screen.getByRole("option", { name: /Flag as IOC candidate/ });

    rest(row);

    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("waiting for the Fusion cell to confirm it");
    expect(row).toHaveAttribute("aria-describedby", tip.id);
    expect(row).not.toHaveAttribute("title");
  });

  it("closes the explanation on Escape and leaves the menu open", async () => {
    mockApi(routes());
    const { onClose } = open(sel(suggested.value));
    rest(screen.getByRole("option", { name: /Flag as IOC candidate/ }));
    await screen.findByRole("tooltip");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
