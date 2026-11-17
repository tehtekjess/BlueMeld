import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, latestToast, mockApi, nth, reply, type ApiCall } from "../../test/render";
import { EVIDENCE_TYPE_LABEL } from "@shared/format";
import { ALL_TYPES, typeLabel } from "@shared/observables/labels";
import { INHERITED_NOT_LOADED, type RawField, type TemplateRow } from "./fields";
import {
  attachment,
  attr,
  base,
  card,
  openEditor,
  phishing,
  renderTemplates,
  resolvedPhishing,
  saveButton,
  selectLevel,
  templateRoutes,
  templates,
} from "./templatesTestKit";

const pending = () => new Promise<never>(() => undefined);
const fieldOf = (row: TemplateRow, key: string): RawField => row.fields.find((f) => f.key === key)!;
const source = fieldOf(base, "source");
const support = base.fields.find((f) => f.kind === "support")!;
const sender = resolvedPhishing.fields.find((f) => f.key === "sender")!;
const ipType = ALL_TYPES.find((t) => t.key === "ip")!;

const keys = () => screen.getAllByRole("textbox", { name: "Field key" }).map((b) => (b as HTMLInputElement).value);
const expand = (key: string) => fireEvent.click(within(card(key)).getByRole("button", { name: "Expand" }));
const setMode = (mode: HTMLElement, value: "inherit" | "set" | "clear") =>
  fireEvent.change(mode, { target: { value } });
const options = (select: HTMLElement) =>
  within(select)
    .getAllByRole("option")
    .map((o) => o.textContent);
/** Replace one stored field of the base template. */
const withBaseField = (f: RawField) =>
  templates.map((t) => (t.attack_id ? t : { ...t, fields: [...t.fields.filter((x) => x.key !== f.key), f] }));

/** Add a field and give it a key; the new card is open. */
function addField(key: string) {
  fireEvent.click(screen.getByRole("button", { name: "New field" }));
  fireEvent.change(nth(screen.getAllByRole("textbox", { name: "Field key" }), -1), { target: { value: key } });
  return card(key);
}

/** Save the level and return the fields sent. */
async function saved(api: ReturnType<typeof mockApi>, id = "base"): Promise<RawField[]> {
  fireEvent.click(saveButton());
  await waitFor(() => expect(api.called(`PUT /intel/ttp-templates/${id}`)).toHaveLength(1));
  return (api.called(`PUT /intel/ttp-templates/${id}`)[0]!.body as { fields: RawField[] }).fields;
}

describe("Template fields: the base template", () => {
  it("shows each field's name, kind and requirement", async () => {
    await openEditor();

    expect(keys()).toEqual(base.fields.map((f) => f.key));
    expect(card("source")).toHaveTextContent(`${source.label}Systemrequired`);
    expect(card(support.key)).toHaveTextContent("Events or evidence");
    expect(within(card("source")).queryByText("new here")).not.toBeInTheDocument();
  });

  it("opens a field's attributes, only those of its kind, and closes them", async () => {
    await openEditor();

    expand("source");
    expect(within(card("source")).getByRole("textbox", { name: "Label" })).toHaveValue(source.label);
    expect(within(card("source")).getByText("System role")).toBeInTheDocument();
    expect(within(card("source")).queryByText("Minimum")).not.toBeInTheDocument();

    fireEvent.click(within(card("source")).getByRole("button", { name: "Collapse" }));
    expect(within(card("source")).queryByRole("textbox", { name: "Label" })).not.toBeInTheDocument();
  });

  it("offers Default and Set here, but not Clear, on the base", async () => {
    await openEditor();

    expand("source");

    expect(options(attr(card("source"), "Help").mode)).toEqual(["Default", "Set here"]);
  });

  it("saves the edited level, then reads Saved", async () => {
    const api = await openEditor();
    expand("source");
    fireEvent.change(within(card("source")).getByRole("textbox", { name: "Label" }), {
      target: { value: "Origin system" },
    });
    expect(saveButton()).toHaveTextContent("Save");

    const fields = await saved(api);

    expect(fields).toEqual(base.fields.map((f) => (f.key === "source" ? { ...f, label: "Origin system" } : f)));
    await waitFor(() =>
      expect(latestToast()).toHaveTextContent("Base template saved; new and returned reports use it"),
    );
    expect(saveButton()).toHaveTextContent("Saved");
  });

  it("keeps the edits and shows why when saving is refused", async () => {
    await openEditor({ "PUT /intel/ttp-templates/:id": reply(422, { detail: [{ msg: "Label is too long" }] }) });
    expand("source");
    fireEvent.change(within(card("source")).getByRole("textbox", { name: "Label" }), { target: { value: "X" } });

    fireEvent.click(saveButton());

    await waitFor(() => expect(latestToast()).toHaveTextContent("Label is too long"));
    expect(saveButton()).toHaveTextContent("Save");
    expect(within(card("source")).getByRole("textbox", { name: "Label" })).toHaveValue("X");
  });

  it("discards the edits", async () => {
    await openEditor();
    expand("source");
    fireEvent.change(within(card("source")).getByRole("textbox", { name: "Label" }), { target: { value: "X" } });

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(within(card("source")).getByRole("textbox", { name: "Label" })).toHaveValue(source.label);
    expect(saveButton()).toHaveTextContent("Saved");
  });

  it("turns a typed key into a lower-case key without spaces", async () => {
    await openEditor();

    fireEvent.click(screen.getByRole("button", { name: "New field" }));
    fireEvent.change(nth(screen.getAllByRole("textbox", { name: "Field key" }), -1), {
      target: { value: "Sender  Address" },
    });

    expect(keys()).toContain("sender_address");
  });

  it("adds an open observable field, named by its key until it has a label", async () => {
    const api = await openEditor();

    const c = addField("lure");

    expect(c).toHaveTextContent("lureObservable");
    expect(within(c).getByText("Observable types")).toBeInTheDocument();
    expect(nth(await saved(api), -1)).toEqual({
      key: "lure",
      kind: "observable",
      requirement: "recommended",
      types: [],
    });
  });

  it("needs a key for every field", async () => {
    await openEditor();

    fireEvent.click(screen.getByRole("button", { name: "New field" }));

    expect(screen.getByText("Every field needs a key.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("refuses two fields with the same key", async () => {
    await openEditor();

    addField("source");

    expect(screen.getByText("Duplicate field source.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("needs options for a choice field", async () => {
    const api = await openEditor();
    const c = addField("severity");

    fireEvent.change(within(c).getByRole("combobox", { name: "Kind" }), { target: { value: "enum" } });
    expect(screen.getByText("Severity: a choice field needs options.")).toBeInTheDocument();
    setMode(attr(c, "Options").mode, "set");
    fireEvent.change(within(c).getByRole("textbox", { name: "Options" }), { target: { value: "High\nLow" } });

    expect(screen.queryByText(/a choice field needs options/)).not.toBeInTheDocument();
    expect(nth(await saved(api), -1)).toMatchObject({ key: "severity", kind: "enum", options: ["High", "Low"] });
  });

  it("needs an events-or-evidence field on the base template", async () => {
    await openEditor();

    fireEvent.click(within(card(support.key)).getByRole("button", { name: "Delete field" }));

    expect(screen.getByText('The base template needs an "events or evidence" (support) field.')).toBeVisible();
    expect(saveButton()).toBeDisabled();
  });

  it("moves fields up and down, but not past either end", async () => {
    const api = await openEditor();
    const last = nth(base.fields, -1).key;
    expect(within(card("source")).getByRole("button", { name: "Move up" })).toBeDisabled();
    expect(within(card(last)).getByRole("button", { name: "Move down" })).toBeDisabled();

    fireEvent.click(within(card(last)).getByRole("button", { name: "Move up" }));
    fireEvent.click(within(card("source")).getByRole("button", { name: "Move down" }));

    expect(keys()).toEqual(["target", "source", last, nth(base.fields, 2).key]);
    expect((await saved(api)).map((f) => f.key)).toEqual(keys());
  });

  it("goes back to the default, and sets an attribute again from empty", async () => {
    const api = await openEditor();
    expand("source");
    const help = attr(card("source"), "Help");

    setMode(help.mode, "inherit");
    expect(help.row).toHaveTextContent("not set");
    setMode(help.mode, "set");
    expect(within(help.row).getByRole("textbox", { name: "Help" })).toHaveValue("");
    setMode(help.mode, "inherit");

    expect(fieldOf({ ...base, fields: await saved(api) }, "source")).not.toHaveProperty("help");
  });

  it("edits yes-or-no, number, role and requirement attributes", async () => {
    const api = await openEditor();
    expand("source");
    expand(support.key);
    const several = attr(card("source"), "Several values");
    setMode(several.mode, "set");
    fireEvent.click(within(several.row).getByRole("checkbox", { name: "yes" }));
    expect(within(several.row).getByRole("checkbox", { name: "no" })).not.toBeChecked();
    fireEvent.change(within(card("source")).getByRole("combobox", { name: "System role" }), {
      target: { value: "target" },
    });
    fireEvent.change(within(card("source")).getByRole("combobox", { name: "Requirement" }), {
      target: { value: "recommended" },
    });
    const min = within(card(support.key)).getByRole("spinbutton", { name: "Minimum" });
    fireEvent.change(min, { target: { value: "" } });
    expect(min).toHaveValue(0);
    fireEvent.change(min, { target: { value: "3" } });

    const fields = { ...base, fields: await saved(api) };

    expect(fieldOf(fields, "source")).toMatchObject({ multiple: false, role: "target", requirement: "recommended" });
    expect(fieldOf(fields, support.key)).toMatchObject({ min: 3 });
    expect(within(card("source")).queryByText("required")).not.toBeInTheDocument();
  });

  it("picks observable types, then subtypes of those types", async () => {
    const api = await openEditor();
    const c = addField("sender_ip");
    setMode(attr(c, "Subtypes").mode, "set");
    expect(attr(c, "Subtypes").row).toHaveTextContent("Pick observable types first.");

    fireEvent.click(within(attr(c, "Observable types").row).getByRole("checkbox", { name: ipType.label }));
    const subtype = nth(ipType.subtypes, 0);
    fireEvent.click(
      within(attr(c, "Subtypes").row).getByRole("checkbox", { name: `${ipType.label}: ${subtype.label}` }),
    );
    setMode(attr(c, "IOC hint").mode, "set");

    expect(nth(await saved(api), -1)).toMatchObject({ types: ["ip"], subtypes: [subtype.key], ioc: true });
    expect(within(card("sender_ip")).getByText("IOC hint", { selector: ".badge" })).toBeInTheDocument();
  });

  it("unticks a type", async () => {
    const api = await openEditor();
    const c = addField("sender_ip");
    const types = attr(c, "Observable types").row;
    fireEvent.click(within(types).getByRole("checkbox", { name: ipType.label }));

    fireEvent.click(within(types).getByRole("checkbox", { name: ipType.label }));

    expect(within(types).getByRole("checkbox", { name: ipType.label })).not.toBeChecked();
    expect(nth(await saved(api), -1)).toMatchObject({ types: [] });
  });

  it("trims autofill words and drops blank lines when the box is left", async () => {
    const api = await openEditor();
    const c = addField("sender");
    setMode(attr(c, "Autofill context words").mode, "set");
    const box = within(c).getByRole("textbox", { name: "Autofill context words" });

    fireEvent.change(box, { target: { value: "from\n  \n sender " } });
    fireEvent.blur(box);

    expect(box).toHaveValue("from\nsender");
    expect(nth(await saved(api), -1)).toMatchObject({ context: ["from", "sender"] });
  });

  it("offers evidence types for an evidence field", async () => {
    await openEditor();
    const c = addField("gateway_log");

    fireEvent.change(within(c).getByRole("combobox", { name: "Kind" }), { target: { value: "evidence" } });

    const types = attr(c, "Evidence types").row;
    expect(
      within(types)
        .getAllByRole("checkbox")
        .map((b) => b.closest("label")!.textContent.trim()),
    ).toEqual(Object.values(EVIDENCE_TYPE_LABEL));
    expect(within(c).queryByText("Observable types")).not.toBeInTheDocument();
  });

  it("flags a stored value the editor does not know", async () => {
    const odd: RawField = {
      key: "odd",
      label: "Odd",
      kind: "observable",
      requirement: "recommended",
      types: ["made_up"],
    };
    await openEditor({ "GET /ttp-templates": withBaseField(odd) });

    expand("odd");

    expect(within(attr(card("odd"), "Observable types").row).getByText("made_up")).toHaveAttribute(
      "title",
      "Not a known value; the server may reject it",
    );
  });

  it("marks a field with the IOC hint", async () => {
    const hinted: RawField = { ...source, key: "c2", label: "C2", kind: "observable", types: ["ip"], ioc: true };
    await openEditor({ "GET /ttp-templates": withBaseField(hinted) });

    expect(within(card("c2")).getByText("IOC hint")).toBeInTheDocument();
  });

  it("takes a newer stored copy when nothing is being edited", async () => {
    const newer = {
      ...base,
      updated_at: "2026-10-03T09:00:00Z",
      fields: [...base.fields, { ...source, key: "relay" }],
    };
    let calls = 0;
    mockApi(templateRoutes({ "GET /ttp-templates": () => (++calls > 1 ? [newer, ...templates.slice(1)] : templates) }));
    const { client } = renderTemplates();
    await screen.findByRole("heading", { name: "Base template" });

    await act(() => client.invalidateQueries()); // a live update: another analyst saved the base

    await waitFor(() => expect(keys()).toContain("relay"));
  });

  it("keeps unsaved edits when a newer stored copy arrives", async () => {
    const newer = {
      ...base,
      updated_at: "2026-10-03T09:00:00Z",
      fields: [...base.fields, { ...source, key: "relay" }],
    };
    let calls = 0;
    const api = mockApi(
      templateRoutes({ "GET /ttp-templates": () => (++calls > 1 ? [newer, ...templates.slice(1)] : templates) }),
    );
    const { client } = renderTemplates();
    await screen.findByRole("heading", { name: "Base template" });
    addField("mine");

    await act(() => client.invalidateQueries());

    await waitFor(() => expect(api.called("GET /ttp-templates")).toHaveLength(2));
    expect(keys()).toContain("mine");
    expect(keys()).not.toContain("relay");
  });
});

describe("Template fields: a technique override", () => {
  /** Open the sub-technique's override, once what it inherits has loaded. */
  async function openOverride(over: Record<string, unknown> = {}) {
    const api = await openEditor(over);
    selectLevel(attachment.attack_id!);
    await screen.findByRole("combobox", { name: "Override an inherited field" });
    return api;
  }
  const overrideMenu = () => screen.getByRole("combobox", { name: "Override an inherited field" });
  const removeMenu = () => screen.getByRole("combobox", { name: "Remove an inherited field" });

  it("marks the override's own fields as new here", async () => {
    await openOverride();

    expect(within(card(nth(attachment.fields, 0).key)).getByText("new here")).toBeInTheDocument();
  });

  it("offers the inherited fields it does not touch yet", async () => {
    await openOverride();

    expect(options(overrideMenu())).toEqual([
      "Override an inherited field…",
      ...resolvedPhishing.fields.map((f) => `${f.label} (${f.key})`),
    ]);
  });

  it("overrides an inherited field, inheriting every attribute it does not set", async () => {
    await openOverride();

    fireEvent.change(overrideMenu(), { target: { value: "sender" } });

    const c = card("sender");
    expect(c).toHaveTextContent("overrides 0 attributes");
    expect(within(c).getByRole("button", { name: "Stop overriding" })).toBeInTheDocument();
    expect(attr(c, "Label").row).toHaveTextContent(sender.label);
    expect(attr(c, "Observable types").row).toHaveTextContent(sender.types!.map(typeLabel).join(", "));
    expect(attr(c, "IOC hint").row).toHaveTextContent("yes");
    expect(attr(c, "Required group").row).toHaveTextContent("not set on the parent");
    expect(options(attr(c, "Label").mode)).toEqual(["Inherit", "Set here", "Clear"]);
    expect(options(overrideMenu())).not.toContain(`${sender.label} (sender)`);
  });

  it("sets an inherited attribute here, starting from the inherited value", async () => {
    const api = await openOverride();
    fireEvent.change(overrideMenu(), { target: { value: "sender" } });
    const requirement = attr(card("sender"), "Requirement");

    setMode(requirement.mode, "set");
    const select = within(requirement.row).getByRole("combobox", { name: "Requirement" });
    expect(select).toHaveValue(sender.requirement);
    fireEvent.change(select, { target: { value: "recommended" } });

    expect(card("sender")).toHaveTextContent("overrides 1 attribute");
    expect(card("sender")).not.toHaveTextContent("overrides 1 attributes");
    expect(await saved(api, attachment.attack_id!)).toEqual([
      ...attachment.fields,
      { key: "sender", requirement: "recommended" },
    ]);
  });

  it("clears an inherited attribute", async () => {
    const api = await openOverride();
    fireEvent.change(overrideMenu(), { target: { value: "target" } });
    const help = attr(card("target"), "Help");

    setMode(help.mode, "clear");

    expect(help.row).toHaveTextContent("cleared: the inherited value is dropped");
    expect(nth(await saved(api, attachment.attack_id!), -1)).toEqual({ key: "target", help: null });
  });

  it("stops overriding a field", async () => {
    await openOverride();
    fireEvent.change(overrideMenu(), { target: { value: "sender" } });

    fireEvent.click(within(card("sender")).getByRole("button", { name: "Stop overriding" }));

    expect(keys()).not.toContain("sender");
    expect(saveButton()).toHaveTextContent("Saved");
  });

  it("removes an inherited field", async () => {
    const api = await openOverride();

    fireEvent.change(removeMenu(), { target: { value: "subject" } });

    const subject = resolvedPhishing.fields.find((f) => f.key === "subject")!;
    expect(screen.getByText(/Removes the inherited field/)).toHaveTextContent(
      `Removes the inherited field ${subject.label} (subject)`,
    );
    expect(nth(await saved(api, attachment.attack_id!), -1)).toEqual({ key: "subject", remove: true });
  });

  it("keeps an inherited field it was removing", async () => {
    await openOverride();
    fireEvent.change(removeMenu(), { target: { value: "subject" } });

    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));

    expect(screen.queryByText(/Removes the inherited field/)).not.toBeInTheDocument();
    expect(saveButton()).toHaveTextContent("Saved");
  });

  it("asks for a kind when a new field has none to inherit", async () => {
    await openOverride();
    const c = addField("lure");

    setMode(attr(c, "Kind").mode, "inherit");

    expect(screen.getByText("Lure: pick a kind.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("does not ask for a kind, nor save, before the inherited form has loaded", async () => {
    await openEditor({
      "GET /ttp-templates/resolve": (c: { query: URLSearchParams }) =>
        c.query.get("attack_id") === "T1566" ? pending() : resolvedPhishing,
    });
    selectLevel(attachment.attack_id!);
    const c = addField("lure");

    setMode(attr(c, "Kind").mode, "inherit");

    expect(screen.queryByText("Lure: pick a kind.")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Override an inherited field" })).not.toBeInTheDocument();
    expect(screen.getByText(INHERITED_NOT_LOADED)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  /** The parent level's resolution answered by `parent`; every other level resolves as the parent. */
  const parentRoute = (parent: (call: ApiCall, params: Record<string, string>) => unknown) => ({
    "GET /ttp-templates/resolve": (call: ApiCall, params: Record<string, string>) =>
      call.query.get("attack_id") === phishing.attack_id ? parent(call, params) : resolvedPhishing,
  });

  it("says the inherited fields could not be loaded, and does not save without them", async () => {
    await openEditor(parentRoute(() => reply(500, { detail: "Server error" })));
    selectLevel(attachment.attack_id!);

    const error = await screen.findByTestId("load-error");
    expect(within(error).getByText("Could not load the inherited fields")).toBeInTheDocument();
    expect(within(error).getByText("Server error")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Override an inherited field" })).not.toBeInTheDocument();
    setMode(attr(addField("lure"), "Kind").mode, "inherit");
    expect(screen.getByText(INHERITED_NOT_LOADED)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("loads the inherited fields again on Try again", async () => {
    const api = await openEditor(parentRoute(failOnce(resolvedPhishing)));
    selectLevel(attachment.attack_id!);
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("combobox", { name: "Override an inherited field" })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    const parentCalls = api.called("GET /ttp-templates/resolve").map((c) => c.query.get("attack_id"));
    expect(parentCalls.filter((id) => id === phishing.attack_id)).toHaveLength(2);
  });
});

describe("Template fields: cards and saves keep up with the editing", () => {
  const isOpen = (key: string) => within(card(key)).queryByRole("button", { name: "Collapse" }) !== null;

  it("regression: an open card stays open as it moves, and the card it passes stays closed", async () => {
    await openEditor();
    expand("source");

    fireEvent.click(within(card("source")).getByRole("button", { name: "Move down" }));

    expect(keys().slice(0, 2)).toEqual(["target", "source"]);
    expect(isOpen("source")).toBe(true);
    expect(isOpen("target")).toBe(false);
  });

  it("regression: removing a field leaves the other cards open or closed as they were", async () => {
    await openEditor();
    expand("target");

    fireEvent.click(within(card("source")).getByRole("button", { name: "Delete field" }));

    expect(isOpen("target")).toBe(true);
  });

  it("regression: keeps a field edited while the level was being saved", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const api = await openEditor({
      "PUT /intel/ttp-templates/:id": async (call: ApiCall) => {
        await held;
        return { attack_id: null, fields: (call.body as { fields: RawField[] }).fields };
      },
    });
    fireEvent.change(within(card("source")).getByRole("textbox", { name: "Field key" }), { target: { value: "src" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(api.called("PUT /intel/ttp-templates/base")).toHaveLength(1));
    fireEvent.change(within(card("src")).getByRole("textbox", { name: "Field key" }), { target: { value: "src2" } });
    act(() => release());

    await waitFor(() => expect(latestToast()).toHaveTextContent("Base template saved"));
    expect(keys()[0]).toBe("src2");
    expect(saveButton()).toBeEnabled();
  });
});
