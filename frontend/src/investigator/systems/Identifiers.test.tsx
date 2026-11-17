import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { nth, reply } from "../../test/render";
import type { IocState } from "@shared/types";
import { hubOf, mockSystemsApi, recordedHub, renderPanel, systemNamed } from "./systemsTestKit";

const hub = recordedHub;
const hostname = hub.identifiers.find((i) => i.type === "host")!;
const address = hub.identifiers.find((i) => i.type === "ip")!;
// another system, and one of its identifiers that someone types into this system
const other = systemNamed("FS-01");
const taken = nth(other.identifiers, 0);
const conflict = reply(409, {
  message: `${taken.value} already identifies ${other.label}`,
  system: { id: other.id, label: other.label },
  value: taken.value,
  observable_id: taken.observable_id,
  offer: "merge",
});

const valueBox = () => screen.getByRole("textbox", { name: "Identifier value" });
const typeMenu = () => screen.getByRole("combobox", { name: "Identifier type" });
const addButton = () => screen.getByRole("button", { name: "Add" });

async function openHub(routes: Record<string, unknown> = {}, s = hub) {
  const api = mockSystemsApi([s, hubOf(other)], routes);
  renderPanel({ open: s.id });
  await screen.findByRole("dialog", { name: `System ${s.label}` });
  return api;
}

describe("identifiers: the list", () => {
  it("lists each identifier with its type and a way to remove it", async () => {
    await openHub();

    const row = screen.getByTitle(hostname.value).closest("li")!;

    expect(row).toHaveTextContent("Hostname");
    expect(within(row).getByRole("button", { name: `Remove ${hostname.value}` })).toBeInTheDocument();
    expect(screen.getByTitle(address.value).closest("li")).toHaveTextContent("IPv4");
    expect(screen.queryByText("IOC")).not.toBeInTheDocument();
  });

  it.each<[IocState, string]>([
    ["yes", "IOC"],
    ["candidate", "IOC?"],
  ])("marks an identifier whose IOC status is %s as %s", async (ioc, badge) => {
    await openHub({}, { ...hub, identifiers: [{ ...hostname, ioc }] });

    expect(within(screen.getByTitle(hostname.value).closest("li")!).getByText(badge)).toBeInTheDocument();
  });

  it("asks for an identifier when the system has none", async () => {
    await openHub({}, { ...hub, identifiers: [] });

    expect(screen.getByText(/No identifiers yet: add a hostname or an address/)).toBeInTheDocument();
  });

  it("removes an identifier", async () => {
    const api = await openHub({ "DELETE /systems/:id/identifiers/:oid": {} });

    await userEvent.click(screen.getByRole("button", { name: `Remove ${address.value}` }));

    await waitFor(() =>
      expect(api.called(`DELETE /systems/${hub.id}/identifiers/${address.observable_id}`)).toHaveLength(1),
    );
  });

  it("removes it once when Remove is clicked again before the system reloads (regression: the second click got a 404)", async () => {
    const loads = vi
      .fn()
      .mockReturnValueOnce(hub)
      .mockReturnValue(new Promise(() => undefined));
    const api = await openHub({ "GET /systems/:id": loads, "DELETE /systems/:id/identifiers/:oid": {} });
    const remove = screen.getByRole("button", { name: `Remove ${address.value}` });

    fireEvent.click(remove);
    await waitFor(() => expect(loads.mock.calls.length).toBeGreaterThan(1));
    fireEvent.click(remove);

    expect(api.called(`DELETE /systems/${hub.id}/identifiers/${address.observable_id}`)).toHaveLength(1);
    expect(remove).toBeDisabled();
  });

  it("says why an identifier could not be removed", async () => {
    await openHub({
      "DELETE /systems/:id/identifiers/:oid": reply(409, { detail: "A system keeps at least one identifier" }),
    });

    await userEvent.click(screen.getByRole("button", { name: `Remove ${address.value}` }));

    expect(await screen.findByText("A system keeps at least one identifier")).toBeInTheDocument();
  });
});

describe("identifiers: adding one", () => {
  it("adds an identifier with the type guessed from its value, then clears the box", async () => {
    const api = await openHub({ "POST /systems/:id/identifiers": {} });
    await userEvent.type(valueBox(), "10.4.2.18");
    expect(typeMenu()).toHaveValue("ip");

    await userEvent.click(addButton());

    await waitFor(() => expect(valueBox()).toHaveValue(""));
    expect(nth(api.called(`POST /systems/${hub.id}/identifiers`), 0).body).toEqual({ type: "ip", value: "10.4.2.18" });
  });

  it("keeps a value typed while the add was under way (regression W2-FA class: the box was emptied)", async () => {
    let release!: (v: unknown) => void;
    await openHub({ "POST /systems/:id/identifiers": () => new Promise((r) => (release = r)) });
    fireEvent.change(valueBox(), { target: { value: "10.4.2.18" } });

    fireEvent.keyDown(valueBox(), { key: "Enter" });
    fireEvent.change(valueBox(), { target: { value: "10.4.2.19" } }); // the next one, typed meanwhile
    await act(() => {
      release({});
      return Promise.resolve();
    });

    expect(valueBox()).toHaveValue("10.4.2.19");
  });

  it("adds the trimmed value when Enter is pressed", async () => {
    const api = await openHub({ "POST /systems/:id/identifiers": {} });

    await userEvent.type(valueBox(), "  wks-fin-07.corp.example  {Enter}");

    await waitFor(() => expect(api.called(`POST /systems/${hub.id}/identifiers`)).toHaveLength(1));
    expect(nth(api.called(`POST /systems/${hub.id}/identifiers`), 0).body).toEqual({
      type: "domain",
      value: "wks-fin-07.corp.example",
    });
  });

  it("adds once when Enter is pressed twice (regression: the key didn't wait for the add)", async () => {
    const api = await openHub({ "POST /systems/:id/identifiers": () => new Promise(() => undefined) });
    fireEvent.change(valueBox(), { target: { value: "10.4.2.18" } });

    fireEvent.keyDown(valueBox(), { key: "Enter" });
    fireEvent.keyDown(valueBox(), { key: "Enter" });

    expect(api.called(`POST /systems/${hub.id}/identifiers`)).toHaveLength(1);
  });

  it("removes an identifier once on a double click (regression: the second click was refused)", async () => {
    const api = await openHub({ "DELETE /systems/:id/identifiers/:oid": () => new Promise(() => undefined) });

    await userEvent.dblClick(screen.getByRole("button", { name: `Remove ${address.value}` }));

    expect(api.called(`DELETE /systems/${hub.id}/identifiers/${address.observable_id}`)).toHaveLength(1);
  });

  it.each([[""], ["   "]])("adds nothing for %j", async (typed) => {
    const api = await openHub({ "POST /systems/:id/identifiers": {} });

    await userEvent.type(valueBox(), `${typed}{Enter}`);

    expect(addButton()).toBeDisabled();
    expect(api.called(`POST /systems/${hub.id}/identifiers`)).toHaveLength(0);
  });

  it("keeps a type picked by hand until the identifier is added, then guesses again", async () => {
    const api = await openHub({ "POST /systems/:id/identifiers": {} });
    await userEvent.selectOptions(typeMenu(), "MAC address");
    await userEvent.type(valueBox(), "10.4.2.19");
    expect(typeMenu()).toHaveValue("mac");
    await userEvent.click(addButton());
    await waitFor(() => expect(valueBox()).toHaveValue(""));

    await userEvent.type(valueBox(), "10.4.2.20");

    expect(typeMenu()).toHaveValue("ip");
    expect(nth(api.called(`POST /systems/${hub.id}/identifiers`), 0).body).toEqual({ type: "mac", value: "10.4.2.19" });
  });

  it("refuses an IP address that is no address before sending it, and keeps what was typed", async () => {
    const api = await openHub({ "POST /systems/:id/identifiers": {} });
    await userEvent.selectOptions(typeMenu(), "IP address");
    await userEvent.type(valueBox(), "10.4.2.300");

    await userEvent.click(addButton());

    expect(await screen.findByText("10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range")).toBeInTheDocument();
    expect(api.called(`POST /systems/${hub.id}/identifiers`)).toHaveLength(0);
    expect(valueBox()).toHaveValue("10.4.2.300");
  });

  it("says why an identifier was refused and keeps what was typed", async () => {
    await openHub({
      "POST /systems/:id/identifiers": reply(422, {
        detail: [{ loc: ["body", "value"], msg: "Value is not a valid IP address", type: "value_error" }],
      }),
    });
    await userEvent.type(valueBox(), "10.4.2.999");

    await userEvent.click(addButton());

    expect(await screen.findByText("Value is not a valid IP address")).toBeInTheDocument();
    expect(valueBox()).toHaveValue("10.4.2.999");
  });
});

describe("identifiers: one that already names another system", () => {
  async function typeTaken(routes: Record<string, unknown> = {}) {
    const api = await openHub({ "POST /systems/:id/identifiers": conflict, ...routes });
    await userEvent.type(valueBox(), taken.value);
    await userEvent.click(addButton());
    await screen.findByText(/already identifies/);
    return api;
  }

  it("offers to merge the other system in", async () => {
    await typeTaken();

    const offer = screen.getByText(/already identifies/).closest<HTMLElement>("div.callout")!;

    expect(offer).toHaveTextContent(`${taken.value} already identifies ${other.label}. If they are the same machine`);
    expect(within(offer).getByRole("button", { name: `Merge ${other.label} into this system` })).toBeInTheDocument();
  });

  it("merges the other system into this one", async () => {
    const api = await typeTaken({ "POST /systems/:id/merge": {} });

    await userEvent.click(screen.getByRole("button", { name: `Merge ${other.label} into this system` }));

    expect(await screen.findByText(`${other.label} merged into ${hub.label}`)).toBeInTheDocument();
    expect(nth(api.called(`POST /systems/${hub.id}/merge`), 0).body).toEqual({ system_ids: [other.id] });
    expect(screen.queryByText(/already identifies/)).not.toBeInTheDocument();
    expect(valueBox()).toHaveValue("");
  });

  it("adds nothing on Enter while the merge is in flight (regression: Enter sent the identifier again)", async () => {
    const api = await typeTaken({ "POST /systems/:id/merge": () => new Promise(() => undefined) });

    fireEvent.click(screen.getByRole("button", { name: `Merge ${other.label} into this system` }));
    fireEvent.keyDown(valueBox(), { key: "Enter" });

    expect(api.called(`POST /systems/${hub.id}/identifiers`)).toHaveLength(1);
  });

  it("keeps the offer and says why when the merge fails", async () => {
    await typeTaken({ "POST /systems/:id/merge": reply(403, { detail: "Only a lead may merge systems" }) });

    await userEvent.click(screen.getByRole("button", { name: `Merge ${other.label} into this system` }));

    expect(await screen.findByText("Only a lead may merge systems")).toBeInTheDocument();
    expect(screen.getByText(/already identifies/)).toBeInTheDocument();
  });

  it("opens the other system instead", async () => {
    await typeTaken();

    await userEvent.click(screen.getByRole("button", { name: `Open ${other.label}` }));

    expect(await screen.findByRole("dialog", { name: `System ${other.label}` })).toBeInTheDocument();
  });

  it("drops the offer on Cancel, keeping what was typed", async () => {
    await typeTaken();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(/already identifies/)).not.toBeInTheDocument();
    expect(valueBox()).toHaveValue(taken.value);
  });

  it("drops the offer once the value is edited", async () => {
    await typeTaken();

    await userEvent.type(valueBox(), "x");

    expect(screen.queryByText(/already identifies/)).not.toBeInTheDocument();
  });
});
