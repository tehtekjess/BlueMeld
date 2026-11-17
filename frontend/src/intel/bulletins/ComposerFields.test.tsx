import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, nth, reply, type ApiCall } from "../../test/render";
import {
  bodyOf,
  composerReady,
  draft,
  published,
  renderComposer,
  searchTechniques,
  techniques,
} from "./bulletinTestKit";
import type { Bulletin } from "@shared/types";
import iocSample from "../../test/fixtures/api/intel-iocs.json";
import type { IocRow } from "../iocs/data";

const patchRoute = `PATCH /intel/bulletins/${draft.id}`;
const indicators = draft.indicators;
const first = nth(indicators, 0);
const chosen = draft.technique_ids;
const nameOf = (id: string) => techniques.find((t) => t.attack_id === id)!.name;

async function save() {
  await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
}

/** The draft's released indicators after a save, as sent. */
async function savedIndicators(api: Parameters<typeof bodyOf>[0]) {
  await waitFor(() => expect(api.called(patchRoute)).toHaveLength(1));
  return bodyOf(api, patchRoute).indicators;
}

/** The Intel cell's decision that the draft's domain indicator is not an IOC, stored as the backend keeps it. */
const domain = nth(
  indicators.filter((i) => i.type === "domain"),
  0,
);
const rejected: IocRow = {
  ...nth(iocSample as unknown as IocRow[], 0),
  type: "domain",
  subtype: "fqdn",
  value: domain.value,
  ioc: "no",
  ioc_by_role: "intel",
  ioc_note: "A CDN the whole sector uses",
};
const NOT_AN_IOC = "The Fusion cell decided this is not an IOC: A CDN the whole sector uses. It can still be released.";

describe("Advisory indicators the Intel cell decided are not IOCs", () => {
  it("warns on an indicator the cell decided is not an IOC, and still saves it", async () => {
    const { api } = renderComposer(draft, { routes: { "GET /intel/iocs": [rejected] } });
    await composerReady(draft);

    const warning = await screen.findByRole("note");
    expect(warning).toHaveTextContent(NOT_AN_IOC);
    await userEvent.type(within(warning.closest("tr")!).getByRole("textbox", { name: "Indicator note" }), " landing");
    await save();
    expect(await savedIndicators(api)).toEqual(
      indicators.map((i) => (i === domain ? { ...i, note: `${i.note ?? ""} landing` } : i)),
    );
  });

  it("matches a hand-typed value in its stored form", async () => {
    renderComposer(draft, { routes: { "GET /intel/iocs": [rejected] } });
    await composerReady(draft);
    await screen.findByRole("note");

    await userEvent.click(screen.getByRole("button", { name: "Add indicator" }));
    await userEvent.selectOptions(nth(screen.getAllByRole("combobox", { name: "Indicator type" }), -1), "domain");
    await userEvent.type(
      nth(screen.getAllByRole("textbox", { name: "Indicator value" }), -1),
      `${domain.value.toUpperCase()}.`,
    );

    expect(screen.getAllByRole("note")).toHaveLength(2);
  });

  it("drops the warning once the value no longer matches", async () => {
    renderComposer(draft, { routes: { "GET /intel/iocs": [rejected] } });
    await composerReady(draft);
    const row = (await screen.findByRole("note")).closest("tr")!;

    await userEvent.type(within(row).getByRole("textbox", { name: "Indicator value" }), "x");

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it.each([
    ["a team's unflag", { ...rejected, ioc_by_role: "team" }],
    ["a confirmed IOC", { ...rejected, ioc: "yes" }],
    ["the same value as another type", { ...rejected, type: "url", value: domain.value }],
  ])("doesn't warn for %s", async (_what, row) => {
    renderComposer(draft, { routes: { "GET /intel/iocs": [row] } });
    await composerReady(draft);

    await waitFor(() => expect(screen.getAllByRole("textbox", { name: "Indicator value" })).toHaveLength(3));
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("doesn't check a published advisory", async () => {
    const { api } = renderComposer(published, { routes: { "GET /intel/iocs": [rejected] } });
    await composerReady(published);

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(api.called("GET /intel/iocs")).toHaveLength(0);
  });

  it("says when the decisions could not be loaded, and tries again", async () => {
    const { api } = renderComposer(draft, {
      routes: { "GET /intel/iocs": failOnce([rejected], reply(500, { detail: "The database is down" })) },
    });
    await composerReady(draft);

    const error = await screen.findByText("Could not check the indicators against the IOC decisions");
    await userEvent.click(
      within(error.closest<HTMLElement>("[role=alert]")!).getByRole("button", { name: "Try again" }),
    );

    expect(await screen.findByRole("note")).toHaveTextContent(NOT_AN_IOC);
    expect(api.called("GET /intel/iocs")).toHaveLength(2);
  });
});

describe("Advisory indicators", () => {
  it("shows each indicator's type, subtype, value and note", async () => {
    renderComposer(draft);
    await composerReady(draft);

    expect(
      screen.getAllByRole("combobox", { name: "Indicator type" }).map((s) => (s as HTMLSelectElement).value),
    ).toEqual(indicators.map((i) => i.type));
    expect(
      screen.getAllByRole("textbox", { name: "Indicator value" }).map((s) => (s as HTMLInputElement).value),
    ).toEqual(indicators.map((i) => i.value));
    expect(nth(screen.getAllByRole("combobox", { name: "Indicator subtype" }), 0)).toHaveValue(first.subtype);
    expect(nth(screen.getAllByRole("textbox", { name: "Indicator note" }), 0)).toHaveValue(first.note);
  });

  it("offers a subtype only for types with several", async () => {
    renderComposer(draft);
    await composerReady(draft);

    // two IP rows (IPv4, IPv6, CIDR) have a subtype select; the domain row (one subtype) has none
    expect(screen.getAllByRole("combobox", { name: "Indicator subtype" })).toHaveLength(
      indicators.filter((i) => i.type === "ip").length,
    );
  });

  it("adds an IP indicator with its value and note", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: "Add indicator" }));
    await userEvent.type(nth(screen.getAllByRole("textbox", { name: "Indicator value" }), -1), "192.0.2.10");
    await userEvent.type(nth(screen.getAllByRole("textbox", { name: "Indicator note" }), -1), "staging");
    await save();

    expect(await savedIndicators(api)).toEqual([
      ...indicators,
      { type: "ip", subtype: null, value: "192.0.2.10", note: "staging" },
    ]);
  });

  it("drops indicators left without a value when saving", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: "Add indicator" }));
    await userEvent.type(nth(screen.getAllByRole("textbox", { name: "Indicator value" }), -1), "   ");
    await save();

    expect(await savedIndicators(api)).toEqual(indicators);
  });

  it("removes an indicator", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.click(nth(screen.getAllByRole("button", { name: "Remove indicator" }), 0));
    await save();

    expect(await savedIndicators(api)).toEqual(indicators.slice(1));
  });

  it("clears the subtype when the type changes", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.selectOptions(nth(screen.getAllByRole("combobox", { name: "Indicator type" }), 0), "domain");
    await save();

    expect(nth(await savedIndicators(api), 0)).toEqual({ ...first, type: "domain", subtype: null });
  });

  it.each([
    ["a specific subtype", "ipv6", "ipv6"],
    ["Any", "", null],
  ])("saves %s as the subtype", async (_what, option, sent) => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.selectOptions(nth(screen.getAllByRole("combobox", { name: "Indicator subtype" }), 0), option);
    await save();

    expect(nth(await savedIndicators(api), 0).subtype).toBe(sent);
  });

  it("keeps an indicator type this page does not know, named from its key", async () => {
    const custom: Bulletin = {
      ...draft,
      indicators: [{ type: "x_named_pipe", subtype: null, value: "\\\\.\\pipe\\msagent_81", note: "" }],
    };
    renderComposer(custom);
    await composerReady(custom);

    const type = screen.getByRole("combobox", { name: "Indicator type" });

    expect(type).toHaveValue("x_named_pipe");
    expect(within(type).getByRole("option", { name: "Named pipe" })).toBeInTheDocument();
  });

  it("shows the indicators of a published advisory read-only", async () => {
    renderComposer(published);
    await composerReady(published);

    expect(
      screen.getAllByRole("textbox", { name: "Indicator value" }).every((i) => (i as HTMLInputElement).disabled),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Remove indicator" })).not.toBeInTheDocument();
  });

  it("names the indicator rows by their field's label (regression: the label was not tied to the editor)", async () => {
    renderComposer(draft);
    await composerReady(draft);

    const editor = screen.getByLabelText("Released indicators");

    expect(within(editor).getAllByRole("textbox", { name: "Indicator value" })).toHaveLength(indicators.length);
  });

  it("says None for a published advisory without indicators", async () => {
    const bare: Bulletin = { ...published, indicators: [], technique_ids: [] };
    renderComposer(bare);
    await composerReady(bare);

    expect(screen.getByText("None")).toBeInTheDocument();
    expect(screen.getByText("None yet")).toBeInTheDocument();
  });
});

describe("Advisory techniques", () => {
  const search = () => screen.getByPlaceholderText("Search ATT&CK by ID or name");
  /** Past the picker's 200 ms debounce. */
  const SEARCH_SETTLED_MS = 300;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the chosen techniques by ID and name", async () => {
    renderComposer(draft);
    await composerReady(draft);

    const chip = (await screen.findByText(nameOf(nth(chosen, 0)), { exact: false })).closest(".chip")!;

    expect(chip).toHaveTextContent(`${nth(chosen, 0)} ${nameOf(nth(chosen, 0))}`);
    expect(screen.getAllByRole("button", { name: /^Remove T/ })).toHaveLength(chosen.length);
  });

  it("names the search by its field's label (regression: the label was not tied to the search)", async () => {
    renderComposer(draft);
    await composerReady(draft);

    expect(screen.getByLabelText("Techniques")).toBe(search());
  });

  it("removes a technique", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.click(screen.getByRole("button", { name: `Remove ${nth(chosen, 0)}` }));
    await save();

    await waitFor(() => expect(bodyOf(api, patchRoute).technique_ids).toEqual(chosen.slice(1)));
  });

  it("searches after two characters and adds the technique picked, clearing the search", async () => {
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await userEvent.type(search(), "phish");
    await userEvent.click(await screen.findByRole("button", { name: "T1566.002 Spearphishing Link" }));
    await save();

    await waitFor(() => expect(bodyOf(api, patchRoute).technique_ids).toEqual([...chosen, "T1566.002"]));
    expect(search()).toHaveValue("");
    expect(api.called("GET /techniques").map((c) => c.query.get("q"))).toContain("phish");
  });

  it("does not search on a single character, even after the debounce", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const { api } = renderComposer(draft);
    await composerReady(draft);

    await user.type(search(), "T");
    act(() => {
      vi.advanceTimersByTime(SEARCH_SETTLED_MS);
    });

    expect(api.called("GET /techniques").map((c) => c.query.get("q"))).not.toContain("T");
    expect(screen.queryByRole("button", { name: /^T1/ })).not.toBeInTheDocument();
  });

  it("shows at most twelve results", async () => {
    renderComposer(draft);
    await composerReady(draft);

    await userEvent.type(search(), "T1");

    expect(await screen.findAllByRole("button", { name: /^T1\S* / })).toHaveLength(12);
  });

  it("disables the techniques already chosen among the results", async () => {
    renderComposer(draft);
    await composerReady(draft);

    await userEvent.type(search(), "T1566");

    expect(await screen.findByRole("button", { name: `${nth(chosen, 0)} ${nameOf(nth(chosen, 0))}` })).toBeDisabled();
    expect(screen.getByRole("button", { name: "T1566.002 Spearphishing Link" })).toBeEnabled();
  });

  /** GET /techniques: every technique without a search, and the search answered by `answer`. */
  const searchRoute = (answer: (call: ApiCall, params: Record<string, string>) => unknown) => ({
    "GET /techniques": (call: ApiCall, params: Record<string, string>) =>
      call.query.get("q") ? answer(call, params) : techniques,
  });

  it("says when the technique search fails", async () => {
    renderComposer(draft, { routes: searchRoute(() => reply(500, { detail: "Server error" })) });
    await composerReady(draft);

    await userEvent.type(search(), "phish");

    const error = await screen.findByTestId("load-error");
    expect(within(error).getByText("Could not search ATT&CK")).toBeInTheDocument();
    expect(within(error).getByText("Server error")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "T1566.002 Spearphishing Link" })).not.toBeInTheDocument();
  });

  it("searches again on Try again", async () => {
    const { api } = renderComposer(draft, { routes: searchRoute(failOnce(searchTechniques)) });
    await composerReady(draft);
    await userEvent.type(search(), "phish");
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "T1566.002 Spearphishing Link" })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    const searches = api.called("GET /techniques").map((c) => c.query.get("q"));
    expect(searches.filter((q) => q === "phish")).toHaveLength(2);
  });

  it("offers no search or remove on a published advisory", async () => {
    renderComposer(published);
    await composerReady(published);

    expect(screen.queryByPlaceholderText("Search ATT&CK by ID or name")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove T/ })).not.toBeInTheDocument();
  });
});
