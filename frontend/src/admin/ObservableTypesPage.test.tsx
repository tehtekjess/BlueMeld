import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { ObservableTypesPage } from "./ObservableTypesPage";
import meAdmin from "../test/fixtures/api/me-admin.json";
import { customTypes, typeLabel } from "@shared/observables/labels";
import type { Me } from "@shared/types";
import { bodyOf, findToast } from "./adminTestKit";

const me = meAdmin as unknown as Me;

describe("Admin Observable types", () => {
  const mutex = { key: "x_mutex", label: "Mutex", created_at: "2026-09-01T00:00:00Z", uses: 2 };

  it("says a type already exists when the server returns the existing one (regression: it said Added)", async () => {
    mockApi({
      "GET /observable-types": [mutex],
      "POST /observable-types": { ...mutex, uses: undefined, created: false },
    });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    await userEvent.type(await screen.findByRole("textbox", { name: "New type name" }), "mutex", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    expect(await screen.findByText("Mutex already exists")).toBeInTheDocument();
    expect(screen.queryByText(/^Added mutex/i)).not.toBeInTheDocument();
  });

  it("says Added for a new type", async () => {
    const pipe = { key: "x_named_pipe", label: "Named pipe", created_at: "2026-09-02T00:00:00Z" };
    mockApi({ "GET /observable-types": [mutex], "POST /observable-types": { ...pipe, created: true } });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    await userEvent.type(await screen.findByRole("textbox", { name: "New type name" }), "Named pipe", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    expect(await screen.findByText("Added Named pipe")).toBeInTheDocument();
  });

  it("shows a load error instead of an endless spinner", async () => {
    mockApi({ "GET /observable-types": reply(500, { detail: "Database unavailable" }) });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the observable types");
  });
  const pipe = { key: "x_named_pipe", label: "Named pipe", created_at: "2026-09-02T00:00:00Z", uses: 0 };

  /** The page over `types`, accepting every change. */
  function renderTypes(types: unknown[] = [mutex, pipe], extra: Record<string, unknown> = {}) {
    const api = mockApi({
      "GET /observable-types": types,
      "POST /observable-types": { ...pipe, created: true },
      "PATCH /observable-types/:key": {},
      "DELETE /observable-types/:key": {},
      ...extra,
    });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    return api;
  }

  it("shows a spinner while the types load", async () => {
    renderTypes();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByDisplayValue(mutex.label)).toBeInTheDocument();
  });

  it("loads the types again from the load error's Try again", async () => {
    let calls = 0;
    mockApi({
      "GET /observable-types": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : [mutex]),
    });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByDisplayValue(mutex.label)).toBeInTheDocument();
  });

  it("says how custom types get added when there are none", async () => {
    renderTypes([]);
    expect(await screen.findByText(/No custom types yet\. People add them from the tag menu/)).toBeInTheDocument();
  });

  it("says the types are shared with the organization's review cell", async () => {
    renderTypes();
    expect(
      await screen.findByText(new RegExp(`Every team and the ${me.org.labels.intel_cell} share them`)),
    ).toBeInTheDocument();
  });

  it.each([
    ["x", false],
    [" x ", false],
    ["xy", true],
  ])("offers Add type for the name %j: %s", async (name, enabled) => {
    renderTypes();
    await userEvent.type(await screen.findByRole("textbox", { name: "New type name" }), name, { delay: null });
    expect(screen.getByRole("button", { name: "Add type" })).toHaveProperty("disabled", !enabled);
  });

  it("sends the trimmed name and clears the box", async () => {
    const api = renderTypes();
    const box = await screen.findByRole("textbox", { name: "New type name" });
    await userEvent.type(box, "  Named pipe ", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    expect(await findToast("Added Named pipe")).toBeInTheDocument();
    expect(bodyOf(api.called("POST /observable-types")[0])).toEqual({ label: "Named pipe" });
    expect(box).toHaveValue("");
  });

  it("lists the type it added at once (regression KD-35)", async () => {
    let saved = [mutex];
    mockApi({
      "GET /observable-types": () => saved,
      "POST /observable-types": () => {
        saved = [mutex, pipe];
        return { ...pipe, created: true };
      },
    });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    await userEvent.type(await screen.findByRole("textbox", { name: "New type name" }), pipe.label, { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    await findToast(`Added ${pipe.label}`);

    expect(await screen.findByRole("textbox", { name: `Name of ${pipe.label}` })).toBeInTheDocument();
    expect(customTypes()).toContainEqual({ key: pipe.key, label: pipe.label });
  });

  it("adds once when Add type is clicked again after another change finished (regression: one busy slot for the whole page)", async () => {
    const api = renderTypes([mutex, pipe], { "POST /observable-types": () => new Promise(() => undefined) });
    await userEvent.type(await screen.findByRole("textbox", { name: "New type name" }), "Registry key", {
      delay: null,
    });
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    await userEvent.click(screen.getByRole("button", { name: `Delete ${pipe.label}` }));
    expect(await findToast(`Deleted ${pipe.label}`)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Add type" }));

    expect(api.called("POST /observable-types")).toHaveLength(1);
  });

  it("keeps the name and says why when adding fails", async () => {
    renderTypes([mutex], { "POST /observable-types": reply(422, { detail: "That name is a built-in type" }) });
    const box = await screen.findByRole("textbox", { name: "New type name" });
    await userEvent.type(box, "IP address", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    expect(await findToast("That name is a built-in type")).toBeInTheDocument();
    expect(box).toHaveValue("IP address");
  });

  it("renames a type once its name is changed", async () => {
    const api = renderTypes();
    const name = await screen.findByRole("textbox", { name: `Name of ${mutex.label}` });
    expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, "Mutant ", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(await findToast("Renamed to Mutant")).toBeInTheDocument();
    expect(bodyOf(api.called(`PATCH /observable-types/${mutex.key}`)[0])).toEqual({ label: "Mutant" });
  });

  it("shows the new name after renaming, in the list and in the tag menus (regression KD-35)", async () => {
    let saved = [mutex];
    mockApi({
      "GET /observable-types": () => saved,
      "PATCH /observable-types/:key": () => {
        saved = [{ ...mutex, label: "Mutant" }];
        return {};
      },
    });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    const name = await screen.findByRole("textbox", { name: `Name of ${mutex.label}` });
    await userEvent.clear(name);
    await userEvent.type(name, "Mutant", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    await findToast("Renamed to Mutant");

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Name of Mutant" })).toHaveValue("Mutant"));
    expect(typeLabel(mutex.key)).toBe("Mutant");
  });

  it("keeps the new name when renaming fails", async () => {
    renderTypes([mutex], { "PATCH /observable-types/:key": reply(409, { detail: "Another type has that name" }) });
    const name = await screen.findByRole("textbox", { name: `Name of ${mutex.label}` });
    await userEvent.type(name, "es", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(await findToast("Another type has that name")).toBeInTheDocument();
    expect(name).toHaveValue(`${mutex.label}es`);
  });

  it("deletes a type nothing uses, and refuses one still on a board", async () => {
    const api = renderTypes();
    const used = await screen.findByRole("button", { name: `Delete ${mutex.label}` });
    expect(used).toBeDisabled();
    expect(used).toHaveAttribute("title", "Retype or remove the observables that use it first");
    await userEvent.click(screen.getByRole("button", { name: `Delete ${pipe.label}` }));
    expect(await findToast(`Deleted ${pipe.label}`)).toBeInTheDocument();
    expect(api.called(`DELETE /observable-types/${pipe.key}`)).toHaveLength(1);
    expect(within(used.closest("tr")!).getByText(String(mutex.uses))).toBeInTheDocument();
  });
});

describe("Admin Observable types: typing while a change is in flight", () => {
  const mutex = { key: "x_mutex", label: "Mutex", created_at: "2026-09-01T00:00:00Z", uses: 2 };

  it("regression: a name typed while a type was being added stays in the box", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const pipe = { key: "x_named_pipe", label: "Named pipe", created_at: "2026-09-02T00:00:00Z" };
    const api = mockApi({
      "GET /observable-types": [mutex],
      "POST /observable-types": async () => {
        await held;
        return { ...pipe, created: true };
      },
    });
    renderPage(<ObservableTypesPage />, { me, path: "/observable-types" });
    const box = await screen.findByRole("textbox", { name: "New type name" });
    fireEvent.change(box, { target: { value: "Named pipe" } });
    fireEvent.click(screen.getByRole("button", { name: "Add type" }));
    await waitFor(() => expect(api.called("POST /observable-types")).toHaveLength(1));
    fireEvent.change(box, { target: { value: "Mailslot" } });
    release();

    expect(await findToast("Added Named pipe")).toBeInTheDocument();
    expect(box).toHaveValue("Mailslot");
  });
});
