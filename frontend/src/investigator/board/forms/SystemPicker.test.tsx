import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, reply } from "../../../test/render";
import { RANGE_IS_NOT_A_SYSTEM, SystemPicker, type SystemPickerProps } from "./SystemPicker";
import { PICKER_MAX_HITS } from "./Combo";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import subnets from "../../../test/fixtures/api/workspace-subnets.json";

const wsId = recordedBoard.investigation.workspace_id;
const hosts = systems.filter((s) => s.kind === "host");
const host = nth(hosts, 0);
const ip = nth(
  host.identifiers.filter((i) => i.type === "ip"),
  0,
).value;
const merged = { ...nth(hosts, 1), merged_into_id: host.id };

function renderPicker(o: Partial<SystemPickerProps> = {}, list: unknown = systems) {
  mockApi({ "GET /workspaces/:ws/systems": list });
  const onChange = vi.fn();
  renderInBoard(<SystemPicker wsId={wsId} value={null} onChange={onChange} {...o} />);
  return { onChange, box: screen.getByRole("combobox") };
}

function optionNames(): string[] {
  return screen.getAllByRole("option").map((o) => o.textContent);
}

describe("System picker: searching", () => {
  it("lists the workspace's systems on focus, at most eight", async () => {
    const { box } = renderPicker();
    await screen.findByRole("combobox");

    await userEvent.click(box);

    expect(await screen.findAllByRole("option")).toHaveLength(PICKER_MAX_HITS);
  });

  it("finds a system by one of its identifiers, and shows them under it", async () => {
    const { box } = renderPicker();

    await userEvent.type(box, ip);

    const option = await screen.findByRole("option", { name: new RegExp(`^${host.label}`) });
    expect(option).toHaveTextContent(ip);
  });

  it("offers a typed value as a new system when no system has that name", async () => {
    const { box, onChange } = renderPicker();

    await userEvent.type(box, "WKS-NEW-01");
    await userEvent.click(nth(await screen.findAllByRole("option", { name: /^Use WKS-NEW-01/ }), 0));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ type: "host", value: "WKS-NEW-01" }));
  });

  it("does not offer a typed value that names an existing system", async () => {
    const { box } = renderPicker();

    await userEvent.type(box, host.label.toLowerCase());

    await screen.findByRole("option", { name: new RegExp(`^${host.label}`) });
    expect(screen.queryByRole("option", { name: /^Use / })).not.toBeInTheDocument();
  });

  it("does not offer typed values when it is limited to existing systems", async () => {
    const { box } = renderPicker({ allowTyped: false });

    await userEvent.type(box, "WKS-NEW-01");

    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("leaves out merged systems and the ones already picked", async () => {
    const { box } = renderPicker({ exclude: [nth(hosts, 2).id] }, [host, merged, nth(hosts, 2)]);
    await screen.findByRole("combobox");

    await userEvent.click(box);

    expect(await screen.findAllByRole("option")).toHaveLength(1);
    expect(optionNames()).toEqual([expect.stringMatching(new RegExp(`^${host.label}`))]);
  });
});

describe("System picker: the keyboard", () => {
  it("moves through the list with the arrows and picks with Enter", async () => {
    const { box, onChange } = renderPicker({}, hosts.slice(0, 3));
    await userEvent.click(box);
    await screen.findAllByRole("option");

    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{Enter}");

    expect(onChange).toHaveBeenCalledWith({ system_id: nth(hosts, 1).id, label: nth(hosts, 1).label, band: "blue" });
  });

  it("stays on the first option when moving up from it", async () => {
    const { box, onChange } = renderPicker({}, hosts.slice(0, 3));
    await userEvent.click(box);
    await screen.findAllByRole("option");

    await userEvent.keyboard("{ArrowUp}{Enter}");

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ system_id: host.id }));
  });

  it("highlights the option under the mouse", async () => {
    const { box } = renderPicker({}, hosts.slice(0, 3));
    await userEvent.click(box);
    const options = await screen.findAllByRole("option");

    await userEvent.hover(nth(options, 2));

    expect(nth(options, 2)).toHaveAttribute("aria-selected", "true");
    expect(nth(options, 0)).toHaveAttribute("aria-selected", "false");
  });

  it("picks once when Enter is pressed twice: the second Enter has no list to pick from (regression)", async () => {
    const { box, onChange } = renderPicker({}, hosts.slice(0, 3));
    await userEvent.click(box);
    await screen.findAllByRole("option");

    await userEvent.keyboard("{ArrowDown}{Enter}{Enter}");

    expect(onChange.mock.calls).toEqual([[expect.objectContaining({ system_id: nth(hosts, 1).id })]]);
  });

  it("closes the list with Escape, without picking", async () => {
    const { box, onChange } = renderPicker();
    await userEvent.click(box);
    await screen.findAllByRole("option");

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes the list when the focus leaves it", async () => {
    const { box } = renderPicker();
    await userEvent.click(box);
    await screen.findAllByRole("option");

    fireEvent.blur(box, { relatedTarget: document.body });

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});

describe("System picker: a picked value", () => {
  it("shows a picked system, and clears it", async () => {
    const onChange = vi.fn();
    mockApi({ "GET /workspaces/:ws/systems": systems });
    renderInBoard(
      <SystemPicker wsId={wsId} value={{ system_id: host.id, label: host.label, band: "blue" }} onChange={onChange} />,
    );

    expect(screen.getByText(host.label)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("lets a typed value change its type", async () => {
    const onChange = vi.fn();
    mockApi({ "GET /workspaces/:ws/systems": systems });
    renderInBoard(
      <SystemPicker wsId={wsId} value={{ type: "host", value: "wks-new-01", raw: "wks-new-01" }} onChange={onChange} />,
    );

    await userEvent.click(screen.getByTitle("wks-new-01"));
    const menu = screen.getByRole("dialog", { name: "Type of wks-new-01" });
    await userEvent.click(nth(within(menu).getAllByRole("option", { name: /Domain/ }), 0));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ type: "domain", raw: "wks-new-01" }));
  });
});

describe("System picker: when the systems fail to load", () => {
  it("says why under the box, and still offers a typed identifier", async () => {
    const { box } = renderPicker({}, reply(500, { detail: "Database unavailable" }));

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the systems");
    expect(error).toHaveTextContent("Database unavailable");
    await userEvent.type(box, "WKS-NEW-01");
    expect(nth(await screen.findAllByRole("option", { name: /^Use WKS-NEW-01/ }), 0)).toBeInTheDocument();
  });

  it("loads the systems again on Try again", async () => {
    const { box } = renderPicker({}, failOnce(systems));
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByTestId("load-error")).not.toBeInTheDocument());

    await userEvent.click(box);
    expect(await screen.findAllByRole("option")).toHaveLength(PICKER_MAX_HITS);
  });
});

describe("System picker: ranges and subnets", () => {
  const dmz = subnets.find((n) => n.name === "DMZ")!;
  const inDmz = systems.filter((x) => x.subnet_id === dmz.id && !x.merged_into_id);

  function renderWithSubnets(o: Partial<SystemPickerProps> = {}) {
    mockApi({ "GET /workspaces/:ws/systems": systems, "GET /workspaces/:ws/environment/subnets": subnets });
    const onChange = vi.fn();
    const onPickSubnet = vi.fn();
    renderInBoard(<SystemPicker wsId={wsId} value={null} onChange={onChange} onPickSubnet={onPickSubnet} {...o} />);
    return { onChange, onPickSubnet, box: screen.getByRole("combobox") };
  }

  it("does not offer a typed range as a new system, and says why (regression: it made a system of the range)", async () => {
    const { box } = renderPicker();
    await screen.findByRole("combobox");

    await userEvent.type(box, "10.4.0.0/24");

    expect(await screen.findByText(new RegExp(`^${RANGE_IS_NOT_A_SYSTEM}`))).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /^Use 10\.4\.0\.0\/24/ })).not.toBeInTheDocument();
  });

  it("offers a subnet by name, with how many systems it adds, and passes them all when picked", async () => {
    const { box, onPickSubnet, onChange } = renderWithSubnets();

    await userEvent.type(box, "DMZ");
    await userEvent.click(await screen.findByRole("option", { name: /^Subnet DMZ/ }));

    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(onPickSubnet.mock.calls.map(([picked]) => (picked as { id: string }[]).map((x) => x.id))).toEqual([
      inDmz.map((x) => x.id),
    ]);
  });

  it("offers the subnet a typed range names, and points to it", async () => {
    const { box } = renderWithSubnets();

    await userEvent.type(box, dmz.cidr);

    expect(await screen.findByRole("option", { name: /^Subnet DMZ/ })).toHaveTextContent(
      `Adds its ${inDmz.length} systems`,
    );
    expect(screen.getByText(new RegExp(`^${RANGE_IS_NOT_A_SYSTEM}`))).toHaveTextContent(
      `${RANGE_IS_NOT_A_SYSTEM}, or the subnet above.`,
    );
  });

  it("leaves out the systems already picked, and a subnet with none left", async () => {
    const [first, ...rest] = inDmz;
    renderWithSubnets({ exclude: [first!.id] });
    const box = screen.getByRole("combobox");

    await userEvent.type(box, "DMZ");

    expect(await screen.findByRole("option", { name: /^Subnet DMZ/ })).toHaveTextContent(
      `Adds its ${rest.length} systems`,
    );
  });

  it("offers no subnets where only one system may be picked", async () => {
    const { box } = renderPicker();

    await userEvent.type(box, "DMZ");

    await waitFor(() => expect(screen.queryByRole("option", { name: /^Subnet/ })).not.toBeInTheDocument());
  });
});
