import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MapNode } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import { Field } from "../ui/Field";
import { DeviceBadge } from "./DeviceBadge";
import { DeviceIcon } from "./DeviceIcon";
import { DeviceSelect } from "./DeviceSelect";
import { DEVICE_GROUPS, DEVICE_TYPES } from "./devices";

const nodes = mapFixture.nodes as unknown as MapNode[];
const dc = nodes.find((n) => n.role === "Domain controller")!;
const red = nodes.find((n) => n.band === "red")!;

describe("the device type select", () => {
  it("offers automatic, saying what the map infers", () => {
    render(<DeviceSelect value="" subject={dc} onChange={vi.fn()} />);

    expect(screen.getByRole("combobox")).toHaveDisplayValue("Automatic: Domain controller");
  });

  it.each(DEVICE_GROUPS)("groups the catalog's %s", (group) => {
    render(<DeviceSelect value="" subject={dc} onChange={vi.fn()} />);

    const options = within(screen.getByRole("group", { name: group })).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(
      DEVICE_TYPES.filter((d) => d.group === group).map((d) => d.label),
    );
  });

  it.each([
    ["a set type", "laptop", "Laptop"],
    ["none (null)", null, "Automatic: Domain controller"],
    ["none (missing)", undefined, "Automatic: Domain controller"],
  ])("shows %s", (_case, value, shown) => {
    render(<DeviceSelect value={value} subject={dc} onChange={vi.fn()} />);

    expect(screen.getByRole("combobox")).toHaveDisplayValue(shown);
  });

  it("reports the type picked", async () => {
    const onChange = vi.fn();
    render(<DeviceSelect value="" subject={dc} onChange={onChange} />);

    await userEvent.selectOptions(screen.getByRole("combobox"), "Firewall");

    expect(onChange).toHaveBeenCalledWith("firewall");
  });

  it("reports automatic as an empty value", async () => {
    const onChange = vi.fn();
    render(<DeviceSelect value="laptop" subject={dc} onChange={onChange} />);

    await userEvent.selectOptions(screen.getByRole("combobox"), "Automatic: Domain controller");

    expect(onChange).toHaveBeenCalledWith("");
  });

  it("takes its name from the field around it (regression: the label named nothing)", () => {
    render(
      <Field label="Device">
        <DeviceSelect value="" subject={dc} onChange={vi.fn()} />
      </Field>,
    );

    expect(screen.getByLabelText("Device")).toBe(screen.getByRole("combobox", { name: "Device" }));
  });

  it("can be disabled", () => {
    render(<DeviceSelect id="dev" value="" subject={dc} onChange={vi.fn()} disabled />);

    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("combobox")).toHaveAttribute("id", "dev");
  });
});

describe("the device badge", () => {
  it("names the device and takes its band's colour", () => {
    const { container } = render(<DeviceBadge system={dc} />);

    expect(screen.getByRole("img", { name: "Domain controller" })).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass("band-blue");
    expect(container.firstElementChild).toHaveStyle({ width: "26px", height: "26px" });
  });

  it("draws adversary infrastructure in red", () => {
    const { container } = render(<DeviceBadge system={red} size={30} />);

    expect(screen.getByRole("img", { name: "Adversary infrastructure" })).toHaveAttribute("width", "17");
    expect(container.firstElementChild).toHaveClass("band-red");
  });

  it("draws a system with no band in grey", () => {
    const { container } = render(<DeviceBadge system={{ label: "10.9.9.9", band: "" }} />);

    expect(container.firstElementChild).toHaveClass("band-grey");
  });
});

describe("the device icon", () => {
  it("is decorative without a name", () => {
    const { container } = render(<DeviceIcon device="laptop" />);

    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("draws a device type given by its key", () => {
    const { container } = render(<DeviceIcon device="laptop" size={20} />);

    expect(container.querySelectorAll("svg path")).toHaveLength(2);
    expect(container.querySelector("svg")).toHaveAttribute("width", "20");
  });

  it.each([
    ["an unknown key", "no-such-type"],
    ["no device", undefined],
  ])("draws the question mark for %s", (_case, device) => {
    const { container: unknown } = render(<DeviceIcon device={device} />);
    const { container: help } = render(<DeviceIcon device="unknown" />);

    expect(unknown.querySelector("svg")!.innerHTML).toBe(help.querySelector("svg")!.innerHTML);
  });
});
