import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../../test/render";
import type { System } from "@shared/types";
import { WS, recordedHub, recordedSystems, systemNamed } from "./systemsTestKit";
import { SystemPicker, type SystemPickerProps } from "./SystemPicker";

const hub = systemNamed(recordedHub.label);
const address = hub.identifiers.find((i) => i.value !== hub.label)!;

function renderPicker(systems: unknown, props: Partial<SystemPickerProps> = {}) {
  mockApi({ "GET /workspaces/:ws/systems": systems });
  const onPick = vi.fn();
  renderPage(<SystemPicker wsId={WS} onPick={onPick} {...props} />);
  return onPick;
}

const search = () => screen.getByPlaceholderText("Find a system by name, address, or role");
const optionFor = (label: string) => screen.getByRole("option", { name: new RegExp(`^${label}\\b`) });

/** `n` systems copied from one recorded system, each with its own id and name. */
function manySystems(n: number): System[] {
  return Array.from({ length: n }, (_, i) => ({ ...hub, id: `${hub.id}-${i}`, label: `WKS-${i}`, identifiers: [] }));
}

describe("system picker", () => {
  it("shows a spinner while the systems load", () => {
    mockApi({ "GET /workspaces/:ws/systems": () => new Promise(() => undefined) });

    renderPage(<SystemPicker wsId={WS} onPick={vi.fn()} />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a failed load with Try again, which loads the systems", async () => {
    renderPicker(
      vi
        .fn()
        .mockReturnValueOnce(reply(500, { detail: "Database is down" }))
        .mockReturnValue(recordedSystems),
    );
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the systems");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findAllByRole("option")).toHaveLength(recordedSystems.length);
  });

  it("says no system matches in a workspace without systems", async () => {
    renderPicker([]);

    expect(await screen.findByText("No systems match.")).toBeInTheDocument();
  });

  it("lists every system with its role and identifiers other than its name", async () => {
    renderPicker(recordedSystems);

    const row = await screen.findByRole("option", { name: new RegExp(`^${hub.label}\\b`) });

    expect(screen.getAllByRole("option")).toHaveLength(recordedSystems.length);
    expect(row).toHaveTextContent(`${hub.label} · ${hub.role}`);
    expect(row).toHaveTextContent(address.value);
  });

  it.each([
    ["a name", "wks-fin", ["WKS-FIN-03", "WKS-FIN-07"]],
    ["a role", "DOMAIN CONTROLLER", ["DC-01"]],
    ["an address", address.value, [hub.label]],
  ])("narrows the list by %s", async (_case, typed, labels) => {
    renderPicker(recordedSystems);
    await screen.findAllByRole("option");

    await userEvent.type(search(), typed);

    expect(screen.getAllByRole("option").map((o) => o.querySelector("b")?.textContent)).toEqual(labels);
  });

  it("says when nothing matches the search", async () => {
    renderPicker(recordedSystems);
    await screen.findAllByRole("option");

    await userEvent.type(search(), "no-such-machine");

    expect(screen.getByText("No systems match.")).toBeInTheDocument();
  });

  it("leaves out the excluded systems and marks the selected one", async () => {
    const host = systemNamed("ESX-01");
    renderPicker(recordedSystems, { exclude: [hub.id], selected: host.id });
    await screen.findAllByRole("option");

    expect(screen.queryByRole("option", { name: new RegExp(`^${hub.label}\\b`) })).not.toBeInTheDocument();
    expect(optionFor(host.label)).toHaveAttribute("aria-selected", "true");
    expect(optionFor("DC-01")).toHaveAttribute("aria-selected", "false");
  });

  it("hands back the system picked", async () => {
    const onPick = renderPicker(recordedSystems);
    await screen.findAllByRole("option");

    await userEvent.click(optionFor(hub.label));

    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: hub.id, label: hub.label }));
  });

  it.each([
    [200, 200],
    [201, 200],
  ])("of %i systems lists the first %i until the search narrows them", async (count, shown) => {
    renderPicker(manySystems(count));

    expect(await screen.findAllByRole("option")).toHaveLength(shown);
  });

  it("finds a system beyond the first 200 by searching", async () => {
    renderPicker(manySystems(201));
    await screen.findAllByRole("option");

    await userEvent.type(search(), "WKS-200");

    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("puts the focus in the search box", async () => {
    renderPicker(recordedSystems);

    await screen.findAllByRole("option");

    expect(search()).toHaveFocus();
  });

  it("leaves the focus alone when asked to", async () => {
    renderPicker(recordedSystems, { autoFocus: false });

    await screen.findAllByRole("option");

    expect(search()).not.toHaveFocus();
  });
});
