import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { mockApi, nth, renderPage } from "../../test/render";
import suggestions from "../../test/fixtures/api/workspace-merge-suggestions.json";
import type { System } from "@shared/types";
import { SystemsTable } from "./SystemsTable";
import { recordedSystems, systemNamed, WS } from "./envTestKit";

function setup(systems: System[] = recordedSystems, opts: { loading?: boolean; dupeCount?: number } = {}) {
  const api = mockApi({ "GET /workspaces/:ws/systems/merge-suggestions": suggestions });
  const onOpen = vi.fn();
  const onAdd = vi.fn();
  renderPage(
    <SystemsTable
      wsId={WS}
      systems={systems}
      loading={opts.loading ?? false}
      dupeCount={opts.dupeCount ?? 0}
      onOpen={onOpen}
      onAdd={onAdd}
    />,
  );
  return { api, onOpen, onAdd };
}

/** The names of the systems the table shows, in order. */
const shown = () => screen.queryAllByText(/./, { selector: "tbody b" }).map((b) => b.textContent);
const rowOf = (label: string) => screen.getByText(label, { selector: "tbody b" }).closest("tr")!;
const search = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText("Find a system, address, role, or subnet"), { target: { value: text } });
const fin07 = systemNamed("WKS-FIN-07");

describe("environment systems table", () => {
  it("lists every system", () => {
    setup();

    expect(shown()).toEqual(recordedSystems.map((s) => s.label));
  });

  it("shows a spinner while the systems load", () => {
    setup([], { loading: true });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("says how systems get added when there are none", () => {
    setup([]);

    expect(screen.getByText("No systems yet")).toBeInTheDocument();
    expect(screen.getByText(/Import a systems CSV, upload a diagram/)).toBeInTheDocument();
  });

  it.each<[string, string, string[]]>([
    ["a name, in any case", "wks-fin", ["WKS-FIN-03", "WKS-FIN-07"]],
    ["a role, with spaces around it", "  Domain Controller ", ["DC-01"]],
    ["an identifier", "10.4.254.10", ["CORE-SW-01"]],
    ["a subnet", "10.4.3.0/24", ["WKS-HR-02", "WKS-OPS-11"]],
    ["a domain", "cdn-update", ["cdn-update-service.net"]],
  ])("finds systems by %s", (_what, text, labels) => {
    setup();

    search(text);

    expect(shown()).toEqual(labels);
  });

  it("says nothing matches a search that finds no system", () => {
    setup();

    search("no-such-host");

    expect(screen.getByText("No system matches")).toBeInTheDocument();
    expect(screen.queryByText(/Import a systems CSV/)).not.toBeInTheDocument();
  });

  it("shows every system again when the search is cleared", () => {
    setup();
    search("dc-01");

    search("   ");

    expect(shown()).toHaveLength(recordedSystems.length);
  });

  it.each<[number, string]>([
    [3, ""],
    [4, " +1"],
    [6, " +3"],
  ])("with %i identifiers, shows three and counts the rest (%j)", (count, more) => {
    const ids = Array.from({ length: count }, (_, i) => ({
      ...nth(fin07.identifiers, 0),
      type: "ip",
      value: `10.4.2.${i + 1}`,
    }));
    setup([{ ...fin07, identifiers: ids }]);

    const cell = nth(within(rowOf(fin07.label)).getAllByRole("cell"), 1);

    expect(cell).toHaveTextContent(`10.4.2.1, 10.4.2.2, 10.4.2.3${more}`, { normalizeWhitespace: false });
  });

  it("counts the systems merged into one and names them", () => {
    const aliases = [systemNamed("WKS-FIN-03"), systemNamed("192.0.2.200")].map(({ id, label }) => ({ id, label }));
    setup([{ ...fin07, aliases }]);

    expect(within(rowOf(fin07.label)).getByText("+2 merged")).toHaveAttribute(
      "title",
      "Merged: WKS-FIN-03, 192.0.2.200",
    );
  });

  it("names the host a guest runs on, or marks a host that is not listed", () => {
    const web = systemNamed("WEB-01");
    const esx = systemNamed("ESX-01");
    setup([esx, web, { ...systemNamed("WEB-02"), runs_on_id: "sys_unlisted" }]);

    expect(within(rowOf("WEB-01")).getByRole("cell", { name: esx.label })).toBeInTheDocument();
    expect(within(rowOf("WEB-02")).getByRole("cell", { name: "…" })).toBeInTheDocument();
    expect(web.runs_on_id).toBe(esx.id);
  });

  it.each<[string, string, string]>([
    ["CORE-SW-01", "network_device", "SwitchNetwork device"],
    ["WEB-01", "vm", "Web serverVirtual machine"],
    ["DC-01", "appliance", "Domain controllerappliance"],
    ["DC-01", "host", "Domain controller"],
  ])("shows %s of kind %s as the device and, unless a host, the kind", (label, kind, text) => {
    setup([{ ...systemNamed(label), kind }]);

    const device = nth(within(rowOf(label)).getAllByRole("cell"), 3);

    expect(device.textContent).toBe(text);
  });

  it("names a subnet, or shows its address when it has no name", () => {
    const dc = systemNamed("DC-01");
    setup([dc, { ...fin07, subnet: { ...fin07.subnet!, name: "" } }]);

    expect(within(rowOf("DC-01")).getByRole("cell", { name: dc.subnet!.name })).toBeInTheDocument();
    expect(within(rowOf(fin07.label)).getByRole("cell", { name: fin07.subnet!.cidr })).toBeInTheDocument();
  });

  it("marks systems linked to the common operating picture", () => {
    setup([fin07, systemNamed("192.0.2.200")]);

    expect(within(rowOf(fin07.label)).getByTitle("Linked to the common operating picture")).toBeInTheDocument();
    expect(within(rowOf("192.0.2.200")).queryByTitle("Linked to the common operating picture")).toBeNull();
  });

  it("opens a system by click", () => {
    const { onOpen } = setup();

    fireEvent.click(rowOf(fin07.label));

    expect(onOpen).toHaveBeenCalledWith(fin07.id);
  });

  it.each<[string, number]>([
    ["Enter", 1],
    [" ", 0],
    ["Tab", 0],
  ])("opens a system from the keyboard with Enter only (%j)", (key, times) => {
    const { onOpen } = setup();

    fireEvent.keyDown(rowOf(fin07.label), { key });

    expect(onOpen).toHaveBeenCalledTimes(times);
  });

  it("adds a system", () => {
    const { onAdd } = setup();

    fireEvent.click(screen.getByRole("button", { name: "Add system" }));

    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it.each<[number, string]>([
    [0, "Find duplicates"],
    [1, "1 possible duplicate"],
    [2, "2 possible duplicates"],
  ])("with %i likely duplicates, labels the button %j", (dupeCount, text) => {
    setup(recordedSystems, { dupeCount });

    expect(screen.getByRole("button", { name: text })).toBeInTheDocument();
  });

  it("shows the likely duplicates and hides them again", async () => {
    const pair = nth(suggestions, 0);
    const { onOpen } = setup(recordedSystems, { dupeCount: suggestions.length });
    const toggle = screen.getByRole("button", { name: "1 possible duplicate" });

    fireEvent.click(toggle);
    fireEvent.click(await screen.findByTitle(`Open ${nth(pair.systems, 0).label}`));

    expect(onOpen).toHaveBeenCalledWith(nth(pair.systems, 0).id);
    expect(screen.getByText(nth(pair.reasons, 0))).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByText(nth(pair.reasons, 0))).not.toBeInTheDocument();
  });
});
