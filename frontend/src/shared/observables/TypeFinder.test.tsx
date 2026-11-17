import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { mockApi, renderPage, reply } from "../../test/render";
import { customTypes, registerCustomTypes } from "./labels";
import { TypeFinder } from "./TypeFinder";

/** An address the finder guesses is an IPv4 address (then a file name, a username, a subject line). */
const ADDRESS = "203.0.113.44";

function setup(props: { value?: string; types?: string[]; current?: { type: string; subtype: string | null } } = {}) {
  const onPick = vi.fn();
  const onCancel = vi.fn();
  renderPage(<TypeFinder value={ADDRESS} onPick={onPick} onCancel={onCancel} {...props} />);
  return { onPick, onCancel, search: screen.getByRole("textbox", { name: "Find a type" }) };
}

const options = () => screen.getAllByRole("option");
const option = (name: string | RegExp) => screen.getByRole("option", { name });
const selected = () => options().find((o) => o.getAttribute("aria-selected") === "true");
const key = (target: HTMLElement, k: string) => fireEvent.keyDown(target, { key: k });

afterEach(() => registerCustomTypes([]));

describe("type finder: the list", () => {
  it("puts the best guesses first, the likeliest picked", () => {
    setup();

    expect(screen.getByText("Best guesses")).toBeInTheDocument();
    expect(options()[0]).toHaveAccessibleName("IPv4 · IP address");
    expect(selected()).toBe(options()[0]);
  });

  it("then lists every type once, in groups, without the types that are never kept", () => {
    setup();

    expect(screen.getByText("Hash")).toBeInTheDocument();
    expect(screen.getAllByRole("option", { name: /^IPv4/ })).toHaveLength(1);
    expect(option(/^SHA-256/)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /ISO 8601/ })).not.toBeInTheDocument();
  });

  it("names a subtype with its type only when they differ", () => {
    setup();

    expect(option("Port")).toBeInTheDocument();
    expect(option("Domain name · Domain")).toBeInTheDocument();
  });

  it("marks the value's current type", () => {
    setup({ current: { type: "ip", subtype: "ipv4" } });

    expect(within(option(/^IPv4/)).getByText("current")).toBeInTheDocument();
    expect(screen.getAllByText("current")).toHaveLength(1);
  });

  it("marks the organization's own types as custom", () => {
    registerCustomTypes([{ key: "x_mutex", label: "Mutex" }]);

    setup();

    expect(within(option(/^Mutex/)).getByText("custom")).toBeInTheDocument();
  });

  it("offers only the types it is given, with no way to add one", () => {
    setup({ types: ["domain", "host"] });

    expect(options().map((o) => o.textContent)).toEqual([
      "Hostname",
      "Internal FQDN · Hostname",
      "Domain name · Domain",
    ]);
    expect(screen.getByPlaceholderText("Find a type")).toBeInTheDocument();
    expect(screen.queryByText(/No type fits/)).not.toBeInTheDocument();
  });

  it("invites naming a new type when nothing is typed yet", () => {
    setup();

    expect(screen.getByText("No type fits? Type a name to add one for everyone.")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Find a type, or name a new one")).toBeInTheDocument();
  });
});

describe("type finder: searching", () => {
  it("lists the types whose names match, and offers the name as a new type", () => {
    const { search } = setup();

    fireEvent.change(search, { target: { value: "sha" } });

    expect(options().map((o) => o.textContent)).toEqual([
      "SHA-1 · Hash",
      "SHA-256 · Hash",
      "SHA-512 · Hash",
      "Add the type shafor everyone",
    ]);
    expect(screen.getByText("New type")).toBeInTheDocument();
  });

  it("matches a type by its key", () => {
    const { search } = setup();

    fireEvent.change(search, { target: { value: "cmdline" } });

    expect(option("Command line")).toBeInTheDocument();
  });

  it("does not offer a name that is already a type's", () => {
    const { search } = setup();

    fireEvent.change(search, { target: { value: "  ip   ADDRESS " } });

    expect(screen.queryByRole("option", { name: /^Add the type/ })).not.toBeInTheDocument();
  });

  it.each([
    ["one character", "q", "No type matches."],
    ["no match among the types it is given", "pipe", "No type matches."],
  ])("says so when nothing matches: %s", (_name, text, message) => {
    const { search } = setup({ types: ["ip"] });

    fireEvent.change(search, { target: { value: text } });

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("offers a name of two characters, its spaces tidied", () => {
    const { search } = setup();

    fireEvent.change(search, { target: { value: "  qz  " } });

    expect(option(/^Add the type qz for everyone$/)).toBeInTheDocument();
  });
});

describe("type finder: picking", () => {
  it("picks a type on click, with the value in that type's form", () => {
    const { onPick } = setup({ value: "Evil.COM." });

    fireEvent.click(option(/^Domain name/));

    expect(onPick).toHaveBeenCalledWith({ type: "domain", subtype: "fqdn", value: "evil.com" });
  });

  it("refuses the IP type for a value that is no address, with the server's message", async () => {
    const { onPick } = setup({ value: "10.4.2.300" });

    fireEvent.click(option(/^IPv4/));

    expect(await screen.findByText("10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range")).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("moves through the list with the arrows and picks with Enter", () => {
    const { onPick, search } = setup();

    key(search, "ArrowDown");
    key(search, "ArrowDown");
    key(search, "ArrowUp");
    key(search, "Enter");

    expect(onPick).toHaveBeenCalledWith({ type: "file", subtype: "filename", value: ADDRESS });
  });

  it("stops at the top of the list", () => {
    const { search } = setup();

    key(search, "ArrowUp");

    expect(selected()).toBe(options()[0]);
  });

  it("stops at the bottom of the list", () => {
    const { search } = setup({ types: ["ip"] });

    key(search, "ArrowDown");
    key(search, "ArrowDown");
    key(search, "ArrowDown");

    expect(selected()).toHaveAccessibleName("CIDR range · IP address");
  });

  it("follows the mouse", () => {
    setup();

    fireEvent.mouseEnter(option(/^SHA-256/));

    expect(selected()).toBe(option(/^SHA-256/));
  });

  it("starts again from the top after a new search", () => {
    const { search } = setup();
    key(search, "ArrowDown");

    fireEvent.change(search, { target: { value: "ip" } });

    expect(selected()).toBe(options()[0]);
  });

  it("does nothing on Enter when nothing matches", () => {
    const { onPick, search } = setup({ types: ["ip"] });
    fireEvent.change(search, { target: { value: "zz" } });

    key(search, "Enter");

    expect(onPick).not.toHaveBeenCalled();
  });

  it("closes on Escape and leaves other keys alone", () => {
    const { onCancel, onPick, search } = setup();

    key(search, "Tab");
    key(search, "Escape");

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("type finder: a new type", () => {
  it("adds the type for everyone and picks it", async () => {
    const api = mockApi({ "POST /observable-types": { key: "x_named_pipe", label: "Named pipe" } });
    const { onPick, search } = setup({ value: "  \\\\.\\pipe\\msagent_4f " });
    fireEvent.change(search, { target: { value: "Named   pipe" } });

    fireEvent.click(option(/^Add the type Named pipe for/));

    await waitFor(() =>
      expect(onPick).toHaveBeenCalledWith({
        type: "x_named_pipe",
        subtype: "custom",
        value: "\\\\.\\pipe\\msagent_4f",
      }),
    );
    expect(api.called("POST /observable-types")[0]?.body).toEqual({ label: "Named pipe" });
    expect(customTypes()).toEqual([{ key: "x_named_pipe", label: "Named pipe" }]);
  });

  it("adds the type with Enter", async () => {
    const api = mockApi({ "POST /observable-types": { key: "x_mutex", label: "Mutex" } });
    const { onPick, search } = setup();
    fireEvent.change(search, { target: { value: "Mutex" } });

    key(search, "ArrowDown");
    key(search, "Enter");

    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(api.called("POST /observable-types")).toHaveLength(1);
  });

  it("waits for the server, and adds the type only once however often it is asked", async () => {
    let answer: (v: unknown) => void = () => undefined;
    const api = mockApi({ "POST /observable-types": () => new Promise((done) => (answer = done)) });
    const { onPick, search } = setup();
    fireEvent.change(search, { target: { value: "Mutex" } });
    fireEvent.click(option(/^Add the type/));
    expect(await screen.findByText(/Adding…/)).toBeInTheDocument();
    expect(search).toBeDisabled();

    key(search, "Enter");
    answer({ key: "x_mutex", label: "Mutex" });

    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(api.called("POST /observable-types")).toHaveLength(1);
    expect(search).toBeEnabled();
  });

  it("points to the built-in type the server says already has the name", async () => {
    const builtin = { type: "timestamp", subtype: "epoch", label: "Unix epoch" };
    mockApi({
      "POST /observable-types": reply(409, {
        detail: { message: `There is already a type called ${builtin.label}`, builtin },
      }),
    });
    const { onPick, search } = setup();
    fireEvent.change(search, { target: { value: "unix epoch" } });

    fireEvent.click(option(/^Add the type/));

    expect(
      await screen.findByText(`There is already a type called ${builtin.label}: pick it from the list`),
    ).toBeInTheDocument();
    expect(search).toHaveValue(builtin.label);
    expect(onPick).not.toHaveBeenCalled();
  });

  it.each([
    [409, { message: "There is already a type called Mutex" }, "There is already a type called Mutex"],
    [422, "Name the type (at least two characters)", "Name the type (at least two characters)"],
    [500, "Database is down", "Database is down"],
  ])("shows a %i refusal and picks nothing", async (status, detail, message) => {
    mockApi({ "POST /observable-types": reply(status, { detail }) });
    const { onPick, search } = setup();
    fireEvent.change(search, { target: { value: "Mutex" } });

    fireEvent.click(option(/^Add the type/));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
    expect(search).toHaveValue("Mutex");
  });
});
