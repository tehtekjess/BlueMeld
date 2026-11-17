import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { Versions } from "./Versions";
import { analyst, findToast, lead, lookups, never } from "./intelTestKit";
import versionSample from "../test/fixtures/api/intel-versions.json";
import replaySample from "../test/fixtures/api/intel-version-replay.json";
import workspaceSample from "../test/fixtures/api/workspaces.json";
import actorSample from "../test/fixtures/api/threat-actors.json";
import type { Me, Version } from "@shared/types";

const versions = versionSample as unknown as Version[];
const pending = versions.filter((v) => v.state === "pending");
const accepted = versions.filter((v) => v.state === "accepted");
const red = versions.find((v) => v.tlp === "RED")!;
const curated = actorSample.find((a) => a.curation === "curated" && !a.is_default)!;
const otherWorkspace = nth(workspaceSample, 1);

// States the demo has no version in, derived from the recorded ones.
const returned: Version = {
  ...nth(pending, 0),
  state: "returned",
  returned_at: nth(pending, 0).created_at,
  return_feedback: "Name the file share",
};
const recalled: Version = { ...nth(accepted, 0), state: "recalled", recall_reason: "Wrong actor" };

function open(me: Me = lead, routes: Record<string, unknown> = {}) {
  const api = mockApi({ ...lookups, "GET /versions": versions, ...routes });
  renderPage(<Versions />, { me, path: "/versions" });
  return api;
}

const tab = (name: RegExp) => screen.getByRole("tab", { name });
const rowOf = (v: Version) => screen.getByText(v.key).closest("tr")!;
const bodyRows = () => screen.getAllByRole("row").slice(1);

describe("Intel versions", () => {
  it("shows a spinner while the versions load", () => {
    open(lead, { "GET /versions": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows a load error, and Try again asks again", async () => {
    const api = open(lead, { "GET /versions": reply(500, { detail: "Server error" }) });

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the versions");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called("GET /versions")).toHaveLength(2);
  });

  it("shows a load error in place of the workspace filter when the workspaces fail to load", async () => {
    open(lead, { "GET /workspaces": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent(`Could not load the ${lead.org.labels.workspaces.toLowerCase()}`);
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByRole("combobox", { name: "Workspace" })).not.toBeInTheDocument();
  });

  it("loads the workspace filter again on Try again", async () => {
    const api = open(lead, { "GET /workspaces": failOnce(workspaceSample) });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    const filter = await screen.findByRole("combobox", { name: "Workspace" });
    expect(within(filter).getByRole("option", { name: otherWorkspace.name })).toBeInTheDocument();
    expect(api.called("GET /workspaces")).toHaveLength(2);
  });

  it("shows a load error in place of the actor filter when the actors fail to load", async () => {
    open(lead, { "GET /threat-actors": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(screen.queryByRole("combobox", { name: "Threat actor" })).not.toBeInTheDocument();
  });

  it("opens on the versions awaiting Management, with a count per state", async () => {
    open();

    expect(await screen.findByText(nth(pending, 0).key)).toBeInTheDocument();
    expect(tab(/^Awaiting Management/)).toHaveAttribute("aria-selected", "true");
    expect(within(tab(/^Awaiting Management/)).getByText(String(pending.length))).toBeInTheDocument();
    expect(within(tab(/^Accepted/)).getByText(String(accepted.length))).toBeInTheDocument();
    expect(within(tab(/^Returned/)).getByText("0")).toBeInTheDocument();
    expect(within(tab(/^All/)).getByText(String(versions.length))).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(pending.length);
    expect(screen.queryByText(nth(accepted, 0).key)).not.toBeInTheDocument();
  });

  it.each([
    ["Accepted", accepted.length],
    ["All", versions.length],
  ])("lists only the %s versions when that tab is picked", async (name, n) => {
    open();
    await screen.findByText(nth(pending, 0).key);

    fireEvent.click(tab(new RegExp(`^${name}`)));

    expect(bodyRows()).toHaveLength(n);
    expect(screen.getByText(nth(accepted, -1).key)).toBeInTheDocument();
  });

  it.each(["Returned", "Recalled"])("says so when no version is %s", async (name) => {
    open();
    await screen.findByText(nth(pending, 0).key);

    fireEvent.click(tab(new RegExp(`^${name}`)));

    expect(screen.getByText("No versions in this state")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("says so when there are no versions at all", async () => {
    open(lead, { "GET /versions": [] });

    expect(await screen.findByText("No versions in this state")).toBeInTheDocument();
    expect(within(tab(/^All/)).getByText("0")).toBeInTheDocument();
  });

  it("names the workspace from the workspace list when the row does not carry it", async () => {
    expect(nth(pending, 0).workspace_name).toBeUndefined();
    const named = { ...nth(pending, 1), workspace_name: "Red cell" };
    open(lead, { "GET /versions": [nth(pending, 0), named] });

    const first = await screen.findByText(nth(pending, 0).key);
    const ws = workspaceSample.find((w) => w.id === nth(pending, 0).workspace_id)!;
    await waitFor(() => expect(within(first.closest("tr")!).getByText(ws.name)).toBeInTheDocument());
    expect(within(rowOf(named)).getByText("Red cell")).toBeInTheDocument();
  });

  it("shows each row's change note, marking and state", async () => {
    open();

    const row = (await screen.findByText(red.key)).closest("tr")!;
    expect(within(row).getByText(red.change_note)).toBeInTheDocument();
    expect(within(row).getByText("TLP:RED")).toBeInTheDocument();
    expect(within(row).getByText("awaiting decision")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: new RegExp(red.title) })).toHaveAttribute(
      "href",
      `/versions/${red.id}`,
    );
  });

  it("sends the workspace filter as workspace_id", async () => {
    const api = open();
    await screen.findByText(nth(pending, 0).key);

    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), { target: { value: otherWorkspace.id } });

    await expect.poll(() => api.called("GET /versions").at(-1)?.query.get("workspace_id")).toBe(otherWorkspace.id);
  });

  it("sends the actor filter as actor_id", async () => {
    const api = open();
    await screen.findByText(nth(pending, 0).key);
    const picker = screen.getByRole("combobox", { name: "Threat actor" });
    await within(picker).findByRole("option", { name: new RegExp(curated.name) });

    fireEvent.change(picker, { target: { value: curated.id } });

    await expect.poll(() => api.called("GET /versions").at(-1)?.query.get("actor_id")).toBe(curated.id);
  });

  it("shows when Management accepted a version, and who did", async () => {
    const v = nth(accepted, 0);
    open(lead, { "GET /versions": [v] });

    fireEvent.click(tab(/^All/));

    const row = (await screen.findByText(v.key)).closest("tr")!;
    expect(within(row).getByText(/^Accepted /)).toBeInTheDocument();
    expect(within(row).getByText(v.accepted_by_name!)).toBeInTheDocument();
  });

  it.each([
    ["returned", returned, /Returned .*: Name the file share/],
    ["recalled", recalled, /Recalled: Wrong actor/],
  ])("shows Management's decision on a %s version", async (_state, v, text) => {
    open(lead, { "GET /versions": [v] });

    fireEvent.click(tab(/^All/));

    const row = (await screen.findByText(v.key)).closest("tr")!;
    expect(within(row).getByText(text)).toBeInTheDocument();
  });

  it("shows a state it does not know by the API's name", async () => {
    const odd = { ...nth(pending, 0), state: "withdrawn" } as unknown as Version;
    open(lead, { "GET /versions": [odd] });

    fireEvent.click(tab(/^All/));

    const row = (await screen.findByText(odd.key)).closest("tr")!;
    expect(within(row).getByText("withdrawn")).toBeInTheDocument();
  });

  it("offers Recall to the lead on pending and accepted versions only", async () => {
    // the returned and recalled variants stand in for the first pending and first accepted version
    const rows = [returned, ...pending.slice(1), recalled, ...accepted.slice(1)];
    open(lead, { "GET /versions": rows });

    fireEvent.click(tab(/^All/));

    expect(await screen.findAllByRole("button", { name: "Recall" })).toHaveLength(rows.length - 2);
    expect(within(rowOf(returned)).queryByRole("button", { name: "Recall" })).not.toBeInTheDocument();
    expect(within(rowOf(recalled)).queryByRole("button", { name: "Recall" })).not.toBeInTheDocument();
  });

  it("offers no Recall to an analyst", async () => {
    open(analyst);
    await screen.findByText(nth(pending, 0).key);

    expect(screen.queryByRole("button", { name: "Recall" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Replay" })).toHaveLength(pending.length);
  });

  it("recalls a version with the reason, tells the lead, and reloads the list", async () => {
    const v = nth(pending, 0);
    const api = open(lead, { "POST /intel/versions/:id/recall": {} });
    await screen.findByText(v.key);

    fireEvent.click(within(rowOf(v)).getByRole("button", { name: "Recall" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(`Recall v${v.number}`)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Recall version" })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "The actor is wrong" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Recall version" }));

    expect(await findToast(`v${v.number} recalled; Management has been notified`)).toBeInTheDocument();
    expect(api.called(`POST /intel/versions/${v.id}/recall`).map((c) => c.body)).toEqual([
      { reason: "The actor is wrong" },
    ]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await expect.poll(() => api.called("GET /versions").length).toBeGreaterThan(1);
  });

  it("keeps the recall dialog open with the reason when the recall is refused", async () => {
    const v = nth(pending, 0);
    open(lead, { "POST /intel/versions/:id/recall": reply(409, { detail: "Management already decided" }) });
    await screen.findByText(v.key);
    fireEvent.click(within(rowOf(v)).getByRole("button", { name: "Recall" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "The actor is wrong" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Recall version" }));

    expect(await findToast("Management already decided")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox")).toHaveValue("The actor is wrong");
    expect(within(dialog).getByRole("button", { name: "Recall version" })).toBeEnabled();
  });

  it("closes the recall dialog on Cancel without recalling", async () => {
    const v = nth(pending, 0);
    const api = open();
    await screen.findByText(v.key);
    fireEvent.click(within(rowOf(v)).getByRole("button", { name: "Recall" }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("replays a version from its row, and Close ends the replay", async () => {
    const v = nth(pending, 0);
    const api = open(lead, { "GET /versions/:id/replay": { ...replaySample, steps: [] } });
    await screen.findByText(v.key);

    fireEvent.click(within(rowOf(v)).getByRole("button", { name: "Replay" }));

    const overlay = screen.getByRole("dialog", { name: `Replay: ${v.title} · v${v.number}` });
    expect(await within(overlay).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(`GET /versions/${v.id}/replay`)).toHaveLength(1);
    fireEvent.click(within(overlay).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says why a replay could not be compiled", async () => {
    const v = nth(pending, 0);
    open(lead, { "GET /versions/:id/replay": reply(404, { detail: "Version not found" }) });
    await screen.findByText(v.key);

    fireEvent.click(within(rowOf(v)).getByRole("button", { name: "Replay" }));

    expect(await within(screen.getByRole("dialog")).findByText("Version not found")).toBeInTheDocument();
  });

  it("names the version's marking in the export dialog", async () => {
    open();
    await screen.findByText(red.key);

    fireEvent.click(within(rowOf(red)).getByRole("button", { name: "Export" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Export version")).toBeInTheDocument();
    expect(within(dialog).getByText(/carries the version's TLP marking \(TLP:RED\)/)).toBeInTheDocument();
  });

  it("names no marking in the export dialog when the version has none", async () => {
    const unmarked = { ...nth(pending, 0), tlp: "" };
    open(lead, { "GET /versions": [unmarked] });
    await screen.findByText(unmarked.key);

    fireEvent.click(within(rowOf(unmarked)).getByRole("button", { name: "Export" }));

    expect(
      within(screen.getByRole("dialog")).getByText(
        "Every export carries the version's TLP marking. Exports are audited.",
      ),
    ).toBeInTheDocument();
    expect(within(rowOf(unmarked)).queryByText(/^TLP:/)).not.toBeInTheDocument();
  });

  it.each([
    ["PDF report", "pdf"],
    ["STIX 2.1 bundle", "stix"],
    ["Standalone HTML replay", "html"],
  ])("exports the version as a %s", async (label, format) => {
    const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined); // the browser's download
    const api = open(lead, { "GET /versions/:id/export": { ok: true } });
    await screen.findByText(red.key);
    fireEvent.click(within(rowOf(red)).getByRole("button", { name: "Export" }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: label }));

    await expect.poll(() => api.called(`GET /versions/${red.id}/export`)).toHaveLength(1);
    expect(api.called(`GET /versions/${red.id}/export`)[0]!.query.get("format")).toBe(format);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("button", { name: label })).toBeEnabled());
  });

  it("exports a format once while it downloads, even after another format finished (regression: one busy slot for every format)", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined); // the browser's download
    const api = open(lead, {
      "GET /versions/:id/export": (call: ApiCall) =>
        call.query.get("format") === "pdf" ? new Promise(() => undefined) : { ok: true },
    });
    await screen.findByText(red.key);
    fireEvent.click(within(rowOf(red)).getByRole("button", { name: "Export" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "PDF report" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Word document" }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Word document" })).toBeEnabled());

    fireEvent.click(within(dialog).getByRole("button", { name: "PDF report" }));

    const formats = api.called(`GET /versions/${red.id}/export`).map((c) => c.query.get("format"));
    expect(formats).toEqual(["pdf", "docx"]);
  });

  it("tells the reader when an export fails", async () => {
    open(lead, { "GET /versions/:id/export": reply(403, { detail: "Exports are not allowed for this marking" }) });
    await screen.findByText(red.key);
    fireEvent.click(within(rowOf(red)).getByRole("button", { name: "Export" }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Word document" }));

    expect(await findToast("Exports are not allowed for this marking")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
