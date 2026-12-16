import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { ActionCatalogPage } from "./ActionCatalogPage";
import { actionKey } from "./slug";
import actionTypes from "../test/fixtures/api/admin-action-types.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import { bodyOf, findToast } from "./adminTestKit";

const me = meAdmin as unknown as Me;
const firstType = nth(actionTypes, 0);
const subnetType = actionTypes.find((t) => t.target_kind === "subnet")!;

/** The catalog page over the recorded action types, accepting a save. */
function renderCatalog(extra: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /admin/action-types": actionTypes, "PUT /admin/action-types": actionTypes, ...extra });
  renderPage(<ActionCatalogPage />, { me, path: "/actions" });
  return api;
}

/** The table row showing `label`. */
function rowOf(label: string): HTMLElement {
  return screen.getByDisplayValue(label).closest("tr")!;
}

/** Click Save and return the rows sent. */
async function saveItems(api: ReturnType<typeof mockApi>) {
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.called("PUT /admin/action-types")).toHaveLength(1));
  return bodyOf(api.called("PUT /admin/action-types")[0]).items as Record<string, unknown>[];
}

/** Add a row with "Add action" and type its label. */
async function addAction(label: string) {
  await userEvent.click(screen.getByRole("button", { name: "Add action" }));
  const rows = screen.getAllByRole("row");
  const labelInput = nth(within(nth(rows, -1)).getAllByRole("textbox"), 1);
  await userEvent.type(labelInput, label, { delay: null });
}

describe("Admin Action catalog", () => {
  it("slugs keys the way the server does", () => {
    expect(actionKey("Block a URL!")).toBe("block_a_url");
    expect(actionKey("  Block -- a URL ")).toBe("block_a_url");
    expect(actionKey("block_ip_firewall")).toBe("block_ip_firewall");
  });

  it("refuses two new actions whose labels give the same key (regression: they merged silently)", async () => {
    const api = mockApi({ "GET /admin/action-types": actionTypes, "PUT /admin/action-types": actionTypes });
    renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    await screen.findByDisplayValue(firstType.label);
    await addAction("Block a URL");
    await addAction("Block a URL!");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Duplicate key block_a_url: two actions would share it. Give one of them its own key."),
    ).toBeInTheDocument();
    expect(api.called("PUT /admin/action-types")).toHaveLength(0);
  });

  it("refuses a new action whose label slugs to a saved action's key", async () => {
    const api = mockApi({ "GET /admin/action-types": actionTypes, "PUT /admin/action-types": actionTypes });
    renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    await screen.findByDisplayValue(firstType.label);
    await addAction(firstType.key.replace(/_/g, " "));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(new RegExp(`^Duplicate key ${firstType.key}:`))).toBeInTheDocument();
    expect(api.called("PUT /admin/action-types")).toHaveLength(0);
  });

  it("saves distinct new actions", async () => {
    const api = mockApi({ "GET /admin/action-types": actionTypes, "PUT /admin/action-types": actionTypes });
    renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    await screen.findByDisplayValue(firstType.label);
    await addAction("Block a URL");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called("PUT /admin/action-types")).toHaveLength(1));
    const body = api.called("PUT /admin/action-types")[0]?.body as { items: unknown[] } | undefined;
    expect(body?.items).toHaveLength(actionTypes.length + 1);
  });

  it("shows a load error instead of an endless spinner", async () => {
    mockApi({ "GET /admin/action-types": reply(500, { detail: "Database unavailable" }) });
    renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the action catalog");
  });

  it("shows a spinner while the catalog loads", async () => {
    renderCatalog();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByDisplayValue(firstType.label)).toBeInTheDocument();
  });

  it("loads the catalog again from the load error's Try again", async () => {
    let calls = 0;
    mockApi({
      "GET /admin/action-types": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : actionTypes),
    });
    renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByDisplayValue(firstType.label)).toBeInTheDocument();
  });

  it("names each inline-edit control after its action (regression: the table's inputs had no accessible name)", async () => {
    renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    const row = rowOf(firstType.label);

    expect(within(row).getByRole("textbox", { name: `Key of ${firstType.label}` })).toHaveValue(firstType.key);
    expect(within(row).getByRole("textbox", { name: `Label of ${firstType.label}` })).toHaveValue(firstType.label);
    expect(within(row).getByRole("textbox", { name: `Platform of ${firstType.label}` })).toHaveValue(
      firstType.platform,
    );
    expect(within(row).getByRole("combobox", { name: `Executor group of ${firstType.label}` })).toHaveValue(
      firstType.executor_group,
    );
    expect(within(row).getByRole("combobox", { name: `Target type of ${firstType.label}` })).toHaveValue(
      firstType.target_kind,
    );
  });

  it("names a new row's controls before it has a label", async () => {
    renderCatalog();
    await screen.findByDisplayValue(firstType.label);

    await userEvent.click(screen.getByRole("button", { name: "Add action" }));

    expect(screen.getByRole("textbox", { name: "Label of the new action" })).toHaveValue("");
  });

  it("keeps a saved action's key, and has no Remove for it", async () => {
    renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    const row = rowOf(firstType.label);
    expect(within(row).getByDisplayValue(firstType.key)).toBeDisabled();
    expect(within(row).queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("retires a saved action by unticking Enabled, and says the catalog was saved", async () => {
    const api = renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    await userEvent.click(within(rowOf(firstType.label)).getByRole("checkbox", { name: "Enabled" }));
    const items = await saveItems(api);
    expect(nth(items, 0)).toEqual({
      key: firstType.key,
      label: firstType.label,
      platform: firstType.platform,
      executor_group: firstType.executor_group,
      target_kind: firstType.target_kind,
      enabled: false,
      needs_customer_approval: false,
      contains_target: firstType.contains_target,
    });
    expect(nth(items, 0)).not.toHaveProperty("id");
    expect(await findToast("Action catalog saved")).toBeInTheDocument();
  });

  it("sends a new action with its label as the key when the key is blank", async () => {
    const api = renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    await addAction("Quarantine a mailbox");
    const row = nth(screen.getAllByRole("row"), -1);
    await userEvent.type(nth(within(row).getAllByRole("textbox"), 2), "Exchange Online", { delay: null });
    await userEvent.selectOptions(nth(within(row).getAllByRole("combobox"), 1), "email");
    expect(nth(await saveItems(api), -1)).toEqual({
      key: "Quarantine a mailbox",
      label: "Quarantine a mailbox",
      platform: "Exchange Online",
      executor_group: "gold",
      target_kind: "email",
      enabled: true,
      needs_customer_approval: false,
      contains_target: false,
    });
  });

  it("marks an action as needing the customer's approval, and saves it", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderCatalog();
    const box = await screen.findByRole("checkbox", { name: `Needs the customer's approval of ${firstType.label}` });

    await user.click(box);

    expect(nth(await saveItems(api), 0).needs_customer_approval).toBe(true);
  });

  it("says which actions contain their target, and saves a change", async () => {
    const user = userEvent.setup({ delay: null });
    const api = renderCatalog();
    const box = await screen.findByRole("checkbox", { name: `Contains the target of ${firstType.label}` });
    expect(box).toHaveProperty("checked", firstType.contains_target);

    await user.click(box);

    expect(nth(await saveItems(api), 0).contains_target).toBe(!firstType.contains_target);
  });

  it("cleans a typed key to lower-case letters, digits and underscores", async () => {
    renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    await userEvent.click(screen.getByRole("button", { name: "Add action" }));
    const key = nth(within(nth(screen.getAllByRole("row"), -1)).getAllByRole("textbox"), 0);
    await userEvent.type(key, "Block URL!", { delay: null });
    expect(key).toHaveValue("block_url_");
  });

  it("routes an action to another executor group", async () => {
    const api = renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    const group = within(rowOf(firstType.label)).getByDisplayValue(firstType.executor_group);
    await userEvent.clear(group);
    await userEvent.type(group, "netops", { delay: null });
    expect(nth(await saveItems(api), 0).executor_group).toBe("netops");
  });

  it("refuses a new action without a label", async () => {
    const api = renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    await userEvent.click(screen.getByRole("button", { name: "Add action" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await findToast("Every action needs a label")).toBeInTheDocument();
    expect(api.called("PUT /admin/action-types")).toHaveLength(0);
  });

  it("removes a new row before it is saved", async () => {
    renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    await addAction("Block a URL");
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getAllByRole("row")).toHaveLength(actionTypes.length + 1);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("discards the changes", async () => {
    renderCatalog();
    await screen.findByDisplayValue(firstType.label);
    await addAction("Block a URL");
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByDisplayValue("Block a URL")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps a saved target type the page has no name for", async () => {
    renderCatalog();
    await screen.findByDisplayValue(subnetType.label);
    expect(nth(within(rowOf(subnetType.label)).getAllByRole("combobox"), 1)).toHaveValue("subnet");
  });

  it("shows the server's refusal when saving fails", async () => {
    renderCatalog({ "PUT /admin/action-types": reply(422, { detail: "Executor group must not be blank" }) });
    await screen.findByDisplayValue(firstType.label);
    await addAction("Block a URL");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await findToast("Executor group must not be blank")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Block a URL")).toBeInTheDocument();
  });
});

describe("Admin Action catalog: refreshes", () => {
  it("regression: keeps an added row when the catalog reloads with another admin's change", async () => {
    let saved = actionTypes;
    mockApi({ "GET /admin/action-types": () => saved });
    const { client } = renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    await screen.findByDisplayValue(firstType.label);
    await addAction("Block a URL");

    saved = actionTypes.map((t, i) => (i === 0 ? { ...t, platform: `${t.platform} (edited)` } : t));
    await client.invalidateQueries({ queryKey: ["admin", "action-types"] }); // what a window-focus refetch does

    expect(screen.getByDisplayValue("Block a URL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("takes the saved catalog after a save, and nothing is left to save", async () => {
    // a server that keeps what was saved
    let saved = actionTypes;
    const api = mockApi({
      "GET /admin/action-types": () => saved,
      "PUT /admin/action-types": (call: { body: unknown }) => {
        const items = (call.body as { items: typeof actionTypes }).items;
        saved = items.map((x, i) => ({ ...nth(actionTypes, i), ...x }));
        return saved;
      },
    });
    renderPage(<ActionCatalogPage />, { me, path: "/actions" });
    await screen.findByDisplayValue(firstType.label);
    await userEvent.clear(screen.getByDisplayValue(firstType.platform));

    await saveItems(api);

    expect(await findToast("Action catalog saved")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
    expect(screen.queryByDisplayValue(firstType.platform)).not.toBeInTheDocument();
  });
});
