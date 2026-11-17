import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { latestToast, mockApi, nth, renderPage, reply, type ApiCall } from "../../test/render";
import canned from "../../test/fixtures/api/intel-canned-questions.json";
import questionBank from "../../test/fixtures/api/intel-question-bank.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import type { Me } from "@shared/types";
import { Libraries } from "../Libraries";
import { DATA_SOURCES } from "./lists";

const me = meIntelLead as unknown as Me;
const pending = () => new Promise<never>(() => undefined);
/** The demo records no data-source catalog, so two entries are built here in the API's shape. */
const dataSources = [
  {
    id: 1,
    platform: "Microsoft Defender",
    data_category: "Process creation",
    description: "EDR process events",
    notes: "",
    enabled: true,
  },
  {
    id: 2,
    platform: "Zeek",
    data_category: "Network connections",
    description: "conn.log",
    notes: "Core taps only",
    enabled: false,
  },
];
/** PUT {path}: the server stores the items and returns them. */
const store = (call: ApiCall) => (call.body as { items: unknown[] }).items;

/** Open the Libraries page on a list tab. */
async function openTab(tab: string, routes: Record<string, unknown>) {
  const api = mockApi({ "GET /ttp-templates": [], ...routes });
  const out = renderPage(<Libraries />, { me, path: "/libraries" });
  fireEvent.click(await screen.findByRole("tab", { name: tab }));
  return { api, ...out };
}

const rows = () => screen.getByRole("table").querySelectorAll<HTMLElement>("tbody tr");
const save = () => screen.getByRole("button", { name: "Save" });
const sent = (api: ReturnType<typeof mockApi>, path: string) =>
  (api.called(`PUT ${path}`)[0]!.body as { items: unknown[] }).items;

describe("Library lists", () => {
  it("shows Loading while a list loads", async () => {
    await openTab("Question bank", { "GET /intel/question-bank": pending });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("says a list is empty", async () => {
    await openTab("Canned questions", { "GET /intel/canned-questions": [] });

    expect(await screen.findByText("Empty")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("shows each list's columns and its hint", async () => {
    await openTab("Data sources", { "GET /intel/data-sources": dataSources });

    await waitFor(() => expect(rows()).toHaveLength(dataSources.length));
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual([...DATA_SOURCES.columns.map((c) => c.label), ""]);
    expect(screen.getByText(DATA_SOURCES.hint)).toBeInTheDocument();
    expect(within(nth([...rows()], 1)).getByRole("checkbox", { name: "On" })).not.toBeChecked();
  });

  it("saves every row of the edited list, then has nothing to save", async () => {
    const { api } = await openTab("Canned questions", {
      "GET /intel/canned-questions": canned,
      "PUT /intel/canned-questions": store,
    });
    await waitFor(() => expect(rows()).toHaveLength(canned.length));
    expect(save()).toBeDisabled();

    fireEvent.change(within(nth([...rows()], 0)).getByRole("textbox"), {
      target: { value: "What did the proxy log?" },
    });
    fireEvent.click(save());

    await waitFor(() => expect(latestToast()).toHaveTextContent("Saved"));
    expect(sent(api, "/intel/canned-questions")).toEqual(
      canned.map((c, i) => (i === 0 ? { ...c, text: "What did the proxy log?" } : c)),
    );
    expect(save()).toBeDisabled();
  });

  it("refuses to save a question with a placeholder the coach can't fill, and says which it fills", async () => {
    const { api } = await openTab("Question bank", {
      "GET /intel/question-bank": questionBank,
      "PUT /intel/question-bank": store,
    });
    await waitFor(() => expect(rows()).toHaveLength(questionBank.length));
    const question = within(nth([...rows()], 0)).getAllByRole("textbox")[1]!;

    fireEvent.change(question, { target: { value: "What does {hostname} do?" } });
    fireEvent.click(save());

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach can't fill {hostname}. It fills {host}"));
    expect(api.called("PUT /intel/question-bank")).toHaveLength(0);
    fireEvent.change(question, { target: { value: "What does {host} do?" } });
    fireEvent.click(save());
    await waitFor(() => expect(latestToast()).toHaveTextContent("Saved"));
  });

  it("turns a question off and removes another", async () => {
    const { api } = await openTab("Question bank", {
      "GET /intel/question-bank": questionBank,
      "PUT /intel/question-bank": store,
    });
    await waitFor(() => expect(rows()).toHaveLength(questionBank.length));

    fireEvent.click(within(nth([...rows()], 0)).getByRole("checkbox", { name: "On" }));
    fireEvent.click(within(nth([...rows()], 1)).getByRole("button", { name: "Remove row" }));
    fireEvent.click(save());

    await waitFor(() => expect(api.called("PUT /intel/question-bank")).toHaveLength(1));
    expect(sent(api, "/intel/question-bank")).toEqual([
      { ...nth(questionBank, 0), enabled: false },
      ...questionBank.slice(2),
    ]);
  });

  it("adds a blank row with the list's defaults", async () => {
    const { api } = await openTab("Data sources", {
      "GET /intel/data-sources": dataSources,
      "PUT /intel/data-sources": store,
    });
    await waitFor(() => expect(rows()).toHaveLength(dataSources.length));

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(save());

    await waitFor(() => expect(api.called("PUT /intel/data-sources")).toHaveLength(1));
    expect(nth(sent(api, "/intel/data-sources"), -1)).toEqual(DATA_SOURCES.blank);
  });

  it("keeps the edits and shows why when saving is refused", async () => {
    await openTab("Canned questions", {
      "GET /intel/canned-questions": canned,
      "PUT /intel/canned-questions": reply(422, { detail: [{ msg: "A question cannot be empty" }] }),
    });
    await waitFor(() => expect(rows()).toHaveLength(canned.length));
    fireEvent.change(within(nth([...rows()], 0)).getByRole("textbox"), { target: { value: "" } });

    fireEvent.click(save());

    await waitFor(() => expect(latestToast()).toHaveTextContent("A question cannot be empty"));
    expect(save()).toBeEnabled();
    expect(within(nth([...rows()], 0)).getByRole("textbox")).toHaveValue("");
  });

  it.each([
    ["any text column, ignoring case", "BEHAVIOR: EXFIL", ["behavior: exfil-like"]],
    ["no on/off column", "true", []],
  ])("filters on %s", async (_case, filter, kinds) => {
    await openTab("Question bank", { "GET /intel/question-bank": questionBank });
    await waitFor(() => expect(rows()).toHaveLength(questionBank.length));

    fireEvent.change(screen.getByPlaceholderText("Filter"), { target: { value: filter } });

    expect([...rows()].map((r) => r.querySelector<HTMLInputElement>("input:not([type=checkbox])")!.value)).toEqual(
      questionBank.filter((q) => kinds.includes(q.trigger_kind)).map((q) => q.trigger_kind),
    );
  });

  it("takes a newer copy of the list when nothing is being edited", async () => {
    let calls = 0;
    const { client } = await openTab("Canned questions", {
      "GET /intel/canned-questions": () => (++calls > 1 ? canned.slice(1) : canned),
    });
    await waitFor(() => expect(rows()).toHaveLength(canned.length));

    await act(() => client.invalidateQueries()); // a live update: another analyst saved the list

    await waitFor(() => expect(rows()).toHaveLength(canned.length - 1));
    expect(save()).toBeDisabled();
  });

  it("keeps unsaved edits when a newer copy of the list arrives", async () => {
    let calls = 0;
    const { api, client } = await openTab("Canned questions", {
      "GET /intel/canned-questions": () => (++calls > 1 ? canned.slice(1) : canned),
    });
    await waitFor(() => expect(rows()).toHaveLength(canned.length));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await act(() => client.invalidateQueries());

    await waitFor(() => expect(api.called("GET /intel/canned-questions")).toHaveLength(2));
    expect(rows()).toHaveLength(canned.length + 1);
    expect(save()).toBeEnabled();
  });
});

describe("Library lists: edits made while a save is in flight", () => {
  it("regression: keeps what was typed after Save, and still has it to save", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const { api } = await openTab("Canned questions", {
      "GET /intel/canned-questions": canned,
      "PUT /intel/canned-questions": async (call: ApiCall) => {
        await held;
        return store(call);
      },
    });
    await waitFor(() => expect(rows()).toHaveLength(canned.length));
    const first = () => within(nth([...rows()], 0)).getByRole("textbox");
    fireEvent.change(first(), { target: { value: "What did the proxy log?" } });
    fireEvent.click(save());
    await waitFor(() => expect(api.called("PUT /intel/canned-questions")).toHaveLength(1));
    fireEvent.change(first(), { target: { value: "What did the proxy log, and when?" } });
    act(() => release());

    await waitFor(() => expect(latestToast()).toHaveTextContent("Saved"));
    expect(first()).toHaveValue("What did the proxy log, and when?");
    expect(save()).toBeEnabled();
  });
});
