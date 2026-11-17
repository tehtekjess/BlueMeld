import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, latestToast, mockApi, nth, reply } from "../../test/render";
import { fmtTime } from "@shared/format";
import { typeLabel } from "@shared/observables/labels";
import {
  attachment,
  base,
  openEditor,
  phishing,
  renderTemplates,
  resolvedBase,
  resolvedPhishing,
  saveButton,
  selectLevel,
  templateRoutes,
  templates,
  techniques,
} from "./templatesTestKit";

const pending = () => new Promise<never>(() => undefined);
/** Longer than the technique picker waits for typing to stop. */
const TYPING_SETTLED_MS = 1000;
const list = () => screen.getByRole("complementary");
const listed = () =>
  within(list())
    .getAllByRole("button", { name: /fields?|unsaved/ })
    .map((b) => b.textContent);
const heading = () => screen.getByRole("heading", { level: 2 });
const oneField = templates.find((t) => t.fields.length === 1)!;
/** A technique with no stored override, and a sub-technique with none. */
const fresh = techniques.find((t) => !t.is_subtechnique && !templates.some((r) => r.attack_id === t.attack_id))!;
const freshSub = techniques.find((t) => t.is_subtechnique && !templates.some((r) => r.attack_id === t.attack_id))!;

/** Open the technique picker and type a search. */
function searchTechniques(text: string) {
  fireEvent.click(screen.getByRole("button", { name: "New override" }));
  fireEvent.change(screen.getByPlaceholderText("Search ATT&CK by ID or name"), { target: { value: text } });
  return within(screen.getByRole("dialog"));
}

describe("TTP templates: states", () => {
  it("shows Loading while the templates load", async () => {
    mockApi(templateRoutes({ "GET /ttp-templates": pending }));
    renderTemplates();

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, and loads again on Try again", async () => {
    let fail = true;
    const api = mockApi(
      templateRoutes({ "GET /ttp-templates": () => (fail ? reply(500, { detail: "Server error" }) : templates) }),
    );
    renderTemplates();
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the TTP templates");

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "Base template" })).toBeInTheDocument();
    expect(api.called("GET /ttp-templates")).toHaveLength(2);
  });

  it("asks to pick a template when none is stored", async () => {
    mockApi(templateRoutes({ "GET /ttp-templates": [] }));
    renderTemplates();

    expect(await screen.findByText("Pick a template")).toBeInTheDocument();
    expect(within(list()).queryAllByRole("listitem")).toEqual([]);
  });
});

describe("TTP templates: the list", () => {
  it("lists the base template and each override with its number of fields", async () => {
    await openEditor();

    expect(listed()).toHaveLength(templates.length);
    expect(nth(listed(), 0)).toBe(`Base template  · ${base.fields.length} fields`);
    expect(listed()).toContain(`${oneField.attack_id} ${oneField.name} · 1 field`);
  });

  it.each([
    ["ID", attachment.attack_id!.toLowerCase(), [attachment]],
    ["name", "SPEARPHISHING", templates.filter((t) => t.name.toLowerCase().includes("spearphishing"))],
  ])("finds overrides by %s", async (_by, search, rows) => {
    await openEditor();

    fireEvent.change(screen.getByRole("textbox", { name: "Technique" }), { target: { value: search } });

    expect(listed()).toEqual(rows.map((r) => `${r.attack_id} ${r.name} · ${r.fields.length} fields`));
  });

  it("ignores a search of only spaces", async () => {
    await openEditor();

    fireEvent.change(screen.getByRole("textbox", { name: "Technique" }), { target: { value: "   " } });

    expect(listed()).toHaveLength(templates.length);
  });
});

describe("TTP templates: a level", () => {
  it("opens on the base template, saved, with its chain", async () => {
    await openEditor();

    expect(screen.getByText(/Every TTP report starts from these fields/)).toHaveTextContent(
      `saved ${fmtTime(base.updated_at)}`,
    );
    expect(await screen.findByText(/^Chain:/)).toHaveTextContent("Chain: base");
    expect(saveButton()).toHaveTextContent("Saved");
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Delete override" })).not.toBeInTheDocument();
  });

  it("shows a sub-technique's parent and the chain it resolves through", async () => {
    await openEditor();

    selectLevel(attachment.attack_id!);

    expect(heading()).toHaveTextContent(`${attachment.attack_id} ${attachment.name}`);
    expect(screen.getByText(/Inherits from/)).toHaveTextContent(`Inherits from ${phishing.attack_id}.`);
    expect(await screen.findByText(/^Chain:/)).toHaveTextContent(`Chain: base → T1566 → T1566.001`);
    expect(screen.getByRole("button", { name: "Delete override" })).toBeInTheDocument();
  });

  it("says a top-level technique inherits from the base template", async () => {
    await openEditor();

    selectLevel(phishing.attack_id!);

    expect(screen.getByText(/Inherits from/)).toHaveTextContent("Inherits from the base template.");
  });

  it("says when the base template has no fields", async () => {
    await openEditor({ "GET /ttp-templates": templates.map((t) => (t.attack_id ? t : { ...t, fields: [] })) });

    expect(screen.getByText("No fields at this level")).toBeInTheDocument();
    expect(screen.getByText("Add the fields every report needs.")).toBeInTheDocument();
  });

  it("says when an override has no fields of its own", async () => {
    const emptied = templates.map((t) => (t.attack_id === phishing.attack_id ? { ...t, fields: [] } : t));
    await openEditor({ "GET /ttp-templates": emptied });

    selectLevel(phishing.attack_id!);

    expect(screen.getByText("This technique uses its parent's form unchanged.", { exact: false })).toBeVisible();
  });
});

describe("TTP templates: the resolved form", () => {
  const fieldRow = (key: string) => within(screen.getByRole("dialog")).getByText(key).closest("tr")!;

  it("shows the saved form a report on the technique gets", async () => {
    await openEditor();
    selectLevel(attachment.attack_id!);
    await screen.findByText(/^Chain:/);

    fireEvent.click(screen.getByRole("button", { name: "Resolved form" }));

    const d = screen.getByRole("dialog");
    expect(within(d).getByRole("heading")).toHaveTextContent(
      `Resolved form: ${attachment.attack_id} ${attachment.name}`,
    );
    expect(d).toHaveTextContent("Chain: base → T1566 → T1566.001 · tactics: initial-access");
    expect(within(d).queryByText(/Includes your unsaved changes/)).not.toBeInTheDocument();
    expect(fieldRow("attachment_hash")).toHaveTextContent(
      `Observablerequiredone of “attachment”${typeLabel("hash")}only md5, sha1, sha256IOC hint`,
    );
    expect(fieldRow("recipients")).toHaveTextContent("several");
    expect(fieldRow("message")).toHaveTextContent("Email, Logat least 1");
    expect(fieldRow("source")).toHaveTextContent("Where the behavior came from.");
    expect(fieldRow("source")).toHaveTextContent("role: source");
  });

  it("shows the form with unsaved changes, computed here", async () => {
    await openEditor();
    selectLevel(phishing.attack_id!);
    fireEvent.click(nth(screen.getAllByRole("button", { name: "Delete field" }), 0)); // sender

    fireEvent.click(screen.getByRole("button", { name: "Resolved form" }));

    const d = screen.getByRole("dialog");
    expect(within(d).getByText(/Includes your unsaved changes/)).toBeInTheDocument();
    expect(within(d).queryByText("sender")).not.toBeInTheDocument();
    expect(within(d).getByText("recipients")).toBeInTheDocument();
  });

  it("shows Loading while the form resolves", async () => {
    await openEditor({ "GET /ttp-templates/resolve": pending });

    fireEvent.click(screen.getByRole("button", { name: "Resolved form" }));

    expect(within(screen.getByRole("dialog")).getByText("Loading…")).toBeInTheDocument();
  });

  it("shows why the form could not be resolved", async () => {
    await openEditor({ "GET /ttp-templates/resolve": reply(500, { detail: "The template chain is broken" }) });

    fireEvent.click(screen.getByRole("button", { name: "Resolved form" }));

    const error = await within(screen.getByRole("dialog")).findByTestId("load-error");
    expect(within(error).getByText("Could not resolve")).toBeInTheDocument();
    expect(within(error).getByText("The template chain is broken")).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("resolves the form again on Try again", async () => {
    const api = await openEditor({ "GET /ttp-templates/resolve": failOnce(resolvedBase) });
    fireEvent.click(screen.getByRole("button", { name: "Resolved form" }));
    const error = await within(screen.getByRole("dialog")).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(screen.getByRole("dialog")).findByText(/^Chain: base/)).toBeInTheDocument();
    expect(api.called("GET /ttp-templates/resolve")).toHaveLength(2);
  });

  it("lists the chain without tactics when the technique has none", async () => {
    await openEditor({ "GET /ttp-templates/resolve": { ...resolvedPhishing, tactics: [] } });
    await screen.findByText(/^Chain:/);

    fireEvent.click(screen.getByRole("button", { name: "Resolved form" }));

    expect(screen.getByRole("dialog")).toHaveTextContent("Chain: base → T1566");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("tactics:");
  });
});

describe("TTP templates: new overrides", () => {
  it("asks for two characters before searching", async () => {
    const api = await openEditor();
    vi.useFakeTimers(); // the picker waits for typing to stop before it searches

    const picker = searchTechniques("T");
    await act(() => vi.advanceTimersByTime(TYPING_SETTLED_MS));
    vi.useRealTimers();

    expect(picker.getByText("Type at least two characters.")).toBeInTheDocument();
    expect(api.called("GET /techniques")).toEqual([]);
  });

  it("searches ATT&CK once two characters are typed, showing at most 30 results", async () => {
    const api = await openEditor();

    const picker = searchTechniques("T1");

    expect(await picker.findByText(nth(techniques, 0).name)).toBeInTheDocument();
    expect(nth(api.called("GET /techniques"), 0).query.get("q")).toBe("T1");
    expect(picker.getAllByRole("button", { name: /^T\d{4}/ })).toHaveLength(30);
  });

  it("starts an unsaved override for a technique that has none, inheriting from the base", async () => {
    await openEditor();
    const picker = searchTechniques("T1");

    fireEvent.click(await picker.findByRole("button", { name: `${fresh.attack_id} ${fresh.name}` }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(nth(listed(), 0)).toBe(`${fresh.attack_id} ${fresh.name} unsaved`);
    expect(heading()).toHaveTextContent(`${fresh.attack_id} ${fresh.name}`);
    expect(screen.getByText(/Inherits from/)).toHaveTextContent("Inherits from the base template.");
    expect(screen.getByText("No fields at this level")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete override" })).not.toBeInTheDocument();
  });

  it("says which technique a sub-technique inherits from", async () => {
    await openEditor({ "GET /techniques": [freshSub] });
    const picker = searchTechniques(freshSub.attack_id);

    const row = await picker.findByRole("button", { name: new RegExp(freshSub.name) });
    expect(row).toHaveTextContent(`(inherits from ${freshSub.parent_id})`);
    fireEvent.click(row);

    expect(screen.getByText(/Inherits from/)).toHaveTextContent(`Inherits from ${freshSub.parent_id}.`);
  });

  it("opens the stored override when the picked technique has one", async () => {
    await openEditor({ "GET /techniques": techniques.filter((t) => t.attack_id === phishing.attack_id) });
    const picker = searchTechniques("phish");

    fireEvent.click(await picker.findByRole("button", { name: `${phishing.attack_id} ${phishing.name}` }));

    expect(heading()).toHaveTextContent(`${phishing.attack_id} ${phishing.name}`);
    expect(within(list()).queryByText("unsaved")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete override" })).toBeInTheDocument();
  });

  it("saves the new override's fields under its technique", async () => {
    const api = await openEditor();
    const picker = searchTechniques("T1");
    fireEvent.click(await picker.findByRole("button", { name: `${fresh.attack_id} ${fresh.name}` }));
    fireEvent.click(screen.getByRole("button", { name: "New field" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Field key" }), { target: { value: "encoding" } });

    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent(`${fresh.attack_id} saved; new and returned reports use it`),
    );
    expect(api.called(`PUT /intel/ttp-templates/${fresh.attack_id}`)[0]?.body).toEqual({
      fields: [{ key: "encoding", kind: "observable", requirement: "recommended", types: [] }],
    });
  });

  it("says when the technique search fails (regression KD-26)", async () => {
    await openEditor({ "GET /techniques": reply(500, { detail: "Server error" }) });

    const picker = searchTechniques("T1");

    const error = await picker.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not search ATT&CK");
    expect(error).toHaveTextContent("Server error");
  });

  it("searches again on Try again (regression KD-26)", async () => {
    const api = await openEditor({ "GET /techniques": failOnce(techniques) });
    const picker = searchTechniques("T1");
    const error = await picker.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await picker.findByText(nth(techniques, 0).name)).toBeInTheDocument();
    expect(api.called("GET /techniques")).toHaveLength(2);
  });

  it("closes the picker without picking", async () => {
    await openEditor();
    searchTechniques("T1");

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(heading()).toHaveTextContent("Base template");
  });
});

describe("TTP templates: deleting an override", () => {
  it("deletes a sub-technique's override after confirming, and goes back to the base", async () => {
    const api = await openEditor();
    selectLevel(attachment.attack_id!);

    fireEvent.click(screen.getByRole("button", { name: "Delete override" }));
    const d = screen.getByRole("dialog");
    expect(d).toHaveTextContent(`${attachment.attack_id} reports fall back to ${phishing.attack_id}.`);
    fireEvent.click(within(d).getByRole("button", { name: "Delete override" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Override deleted"));
    expect(api.called(`DELETE /intel/ttp-templates/${attachment.attack_id}`)).toHaveLength(1);
    expect(await screen.findByRole("heading", { name: "Base template" })).toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /ttp-templates")).toHaveLength(2));
  });

  it("says a top-level technique's reports fall back to the base template", async () => {
    await openEditor();
    selectLevel(phishing.attack_id!);

    fireEvent.click(screen.getByRole("button", { name: "Delete override" }));

    expect(screen.getByRole("dialog")).toHaveTextContent(
      `${phishing.attack_id} reports fall back to the base template.`,
    );
  });

  it("keeps the dialog open with the reason when deleting fails", async () => {
    await openEditor({ "DELETE /intel/ttp-templates/:id": reply(409, { detail: "Reports are being written on it" }) });
    selectLevel(attachment.attack_id!);
    fireEvent.click(screen.getByRole("button", { name: "Delete override" }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete override" }));

    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(
      "Reports are being written on it",
    );
    expect(screen.getByRole("heading", { name: `${attachment.attack_id} ${attachment.name}` })).toBeInTheDocument();
  });
});
