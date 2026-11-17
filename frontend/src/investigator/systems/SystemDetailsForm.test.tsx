import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, nth, reply, type ApiCall } from "../../test/render";
import type { SystemHub } from "@shared/types";
import { WS, mockSystemsApi, recordedHub, recordedSubnets, renderPanel } from "./systemsTestKit";

const hub = recordedHub;
const otherSubnet = recordedSubnets.find((n) => n.id !== hub.subnet_id && n.name)!;

/** The API with this hub as stored state: a PATCH changes what the next GET returns, and setting
 * the band by hand locks it, as the server does. */
function editableApi(start: SystemHub, routes: Record<string, unknown> = {}) {
  let current = start;
  const api = mockSystemsApi([], {
    "GET /systems/:id": () => current,
    "PATCH /systems/:id": (call: ApiCall) => {
      const body = call.body as Partial<SystemHub>;
      current = { ...current, ...body, band_locked: body.band_locked ?? (body.band ? true : current.band_locked) };
      return current;
    },
    ...routes,
  });
  return api;
}

async function openHub(start: SystemHub = hub, routes: Record<string, unknown> = {}) {
  const api = editableApi(start, routes);
  renderPanel({ open: start.id });
  await screen.findByRole("dialog", { name: `System ${start.label}` });
  return api;
}

/** The control under a visible field label in the details form. */
const field = (label: string) => screen.getByText(label, { selector: "label" }).parentElement!;
const textIn = (label: string) => within(field(label)).getByRole("textbox");
const selectIn = (label: string) => within(field(label)).getByRole("combobox");
const patches = (api: Awaited<ReturnType<typeof openHub>>) => api.called(`PATCH /systems/${hub.id}`);

describe("system details: saving", () => {
  it("saves only the fields that changed, and shows them as saved", async () => {
    const api = await openHub();
    await userEvent.clear(textIn("Name"));
    await userEvent.type(textIn("Name"), "WKS-FIN-07 (AP lead)");
    await userEvent.clear(textIn("Owner"));
    await userEvent.type(textIn("Owner"), "Finance ops");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(nth(patches(api), 0).body).toEqual({ label: "WKS-FIN-07 (AP lead)", owner: "Finance ops" });
    await waitFor(() => expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument());
  });

  it("saves once when Save is clicked again before the system reloads (regression: each click saved again)", async () => {
    const loads = vi
      .fn()
      .mockReturnValueOnce(hub)
      .mockReturnValue(new Promise(() => undefined));
    const api = await openHub(hub, { "GET /systems/:id": loads });
    await userEvent.clear(textIn("Owner"));
    await userEvent.type(textIn("Owner"), "Finance ops");
    const save = screen.getByRole("button", { name: "Save" });

    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(loads.mock.calls.length).toBeGreaterThan(1));
    fireEvent.click(save);

    expect(patches(api)).toHaveLength(1);
    expect(save).toBeDisabled();
  });

  it.each([
    ["Role", "Jump host", { role: "Jump host" }],
    ["Criticality", "high", { criticality: "high" }],
    ["Notes", "Reimaged on 22 September", { notes: "Reimaged on 22 September" }],
  ])("saves a new %s", async (label, typed, body) => {
    const api = await openHub();
    await userEvent.clear(textIn(label));
    await userEvent.type(textIn(label), typed);

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(patches(api)).toHaveLength(1));
    expect(nth(patches(api), 0).body).toEqual(body);
  });

  it.each([
    ["Kind", "Virtual machine", { kind: "vm" }],
    ["Device", "Firewall", { device_type: "firewall" }],
    ["Subnet", `${otherSubnet.name} · ${otherSubnet.cidr}`, { subnet_id: otherSubnet.id }],
    ["Subnet", "(none)", { subnet_id: null }],
  ])("saves a new %s picked from its menu (%s)", async (label, option, body) => {
    const api = await openHub();
    await userEvent.selectOptions(selectIn(label), option);

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(patches(api)).toHaveLength(1));
    expect(nth(patches(api), 0).body).toEqual(body);
  });

  it("lists a subnet without a name by its range", async () => {
    await openHub(hub, {
      "GET /workspaces/:ws/environment/subnets": [{ ...otherSubnet, name: "" }],
    });

    expect(within(selectIn("Subnet")).getByRole("option", { name: otherSubnet.cidr })).toBeInTheDocument();
  });

  it("says the subnets failed to load, rather than that the system has none", async () => {
    await openHub(hub, { "GET /workspaces/:ws/environment/subnets": reply(500, { detail: "Server error" }) });

    const error = await within(field("Subnet")).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the subnets");
    expect(error).toHaveTextContent("Server error");
    expect(within(field("Subnet")).queryByRole("option", { name: "(none)" })).not.toBeInTheDocument();
  });

  it("loads the subnets again on Try again and shows the system's subnet", async () => {
    const api = await openHub(hub, { "GET /workspaces/:ws/environment/subnets": failOnce(recordedSubnets) });
    const error = await within(field("Subnet")).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(selectIn("Subnet")).toHaveValue(hub.subnet_id));
    expect(api.called(`GET /workspaces/${WS}/environment/subnets`)).toHaveLength(2);
  });

  it.each([
    ["an empty name", "{Backspace}"],
    ["a name of only spaces", "   "],
  ])("will not save %s", async (_case, typed) => {
    await openHub();
    await userEvent.clear(textIn("Name"));

    await userEvent.type(textIn("Name"), typed);

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("puts the stored values back on Reset", async () => {
    const api = await openHub();
    await userEvent.type(textIn("Owner"), " and Payroll");

    await userEvent.click(screen.getByRole("button", { name: "Reset" }));

    expect(textIn("Owner")).toHaveValue(hub.owner);
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(patches(api)).toHaveLength(0);
  });

  it("keeps the changes and says why when the save fails", async () => {
    await openHub(hub, { "PATCH /systems/:id": reply(409, { detail: "Another system is already named WKS-FIN-03" }) });
    await userEvent.clear(textIn("Name"));
    await userEvent.type(textIn("Name"), "WKS-FIN-03");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Another system is already named WKS-FIN-03")).toBeInTheDocument();
    expect(textIn("Name")).toHaveValue("WKS-FIN-03");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("says who added the system and when it was first seen", async () => {
    await openHub();

    expect(screen.getByText(new RegExp(`^Added by ${hub.source}`))).toHaveTextContent(/· first seen/);
  });

  it("says 'someone' added a system with no source, and leaves out an unknown first sighting", async () => {
    await openHub({ ...hub, source: "", first_seen: null });

    expect(screen.getByText(/^Added by/)).toHaveTextContent(/^Added by someone$/);
  });
});

describe("system details: the space (band)", () => {
  it("says a space it worked out follows the subnets", async () => {
    await openHub();

    expect(field("Space")).toHaveTextContent("Follows the subnets and addresses until you set it here.");
    expect(screen.queryByRole("button", { name: "Make it automatic" })).not.toBeInTheDocument();
  });

  it("warns that setting the space by hand locks it, and saves it locked", async () => {
    const api = await openHub();

    await userEvent.click(within(field("Space")).getByRole("tab", { name: "Red" }));

    expect(screen.getByText("Setting the space by hand locks it.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(within(field("Space")).getByRole("tab", { name: "Red" })).toHaveAttribute("aria-selected", "true"),
    );
    expect(nth(patches(api), 0).body).toEqual({ band: "red" });
    expect(await screen.findByText(/Set by hand: stays put when subnets change/)).toBeInTheDocument();
  });

  it("makes a hand-set space automatic again, and says which space the subnets give", async () => {
    const api = await openHub(
      { ...hub, band: "red", band_locked: true },
      {
        "PATCH /systems/:id": { ...hub, band: "blue", band_locked: false },
      },
    );

    await userEvent.click(screen.getByRole("button", { name: "Make it automatic" }));

    expect(await screen.findByText(`${hub.label} follows the subnets again: blue space`)).toBeInTheDocument();
    expect(nth(patches(api), 0).body).toEqual({ band_locked: false });
  });

  it("offers to make the space automatic only while the stored space is shown", async () => {
    await openHub({ ...hub, band: "red", band_locked: true });

    await userEvent.click(within(field("Space")).getByRole("tab", { name: "Grey" }));

    expect(screen.queryByRole("button", { name: "Make it automatic" })).not.toBeInTheDocument();
    expect(field("Space")).toHaveTextContent("Set by hand: stays put when subnets change.");
  });

  it("makes the space automatic once when it is clicked again before the system reloads (regression: each click sent it again)", async () => {
    const locked = { ...hub, band: "red" as const, band_locked: true };
    const loads = vi
      .fn()
      .mockReturnValueOnce(locked)
      .mockReturnValue(new Promise(() => undefined));
    const api = await openHub(locked, {
      "GET /systems/:id": loads,
      "PATCH /systems/:id": { ...hub, band: "blue", band_locked: false },
    });
    const automatic = screen.getByRole("button", { name: "Make it automatic" });

    fireEvent.click(automatic);
    fireEvent.click(automatic);
    await waitFor(() => expect(loads.mock.calls.length).toBeGreaterThan(1));
    fireEvent.click(automatic);

    expect(patches(api)).toHaveLength(1);
    expect(automatic).toBeDisabled();
  });

  it("says why the space could not be made automatic", async () => {
    await openHub(
      { ...hub, band: "red", band_locked: true },
      {
        "PATCH /systems/:id": reply(403, { detail: "Viewers may not edit systems" }),
      },
    );

    await userEvent.click(screen.getByRole("button", { name: "Make it automatic" }));

    expect(await screen.findByText("Viewers may not edit systems")).toBeInTheDocument();
  });
});
