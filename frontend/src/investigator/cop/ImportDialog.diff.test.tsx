import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { makeMe, mockApi, nth, renderPage, reply } from "../../test/render";
import recorded from "../../test/fixtures/api/workspace-cop-diff.json";
import type { CopDiff, DiffRow } from "../data";
import { ImportDialog } from "./ImportDialog";

/** What the dialog posts to …/import. */
interface ImportBody {
  cop_system_ids?: string[];
  overwrite_local?: string[];
  mark_only?: boolean;
}

const WS = nth(makeMe().workspaces, 0).id;
const rows = recorded.systems as DiffRow[];
const [r0, r1, r2] = rows as [DiffRow, DiffRow, DiffRow];
/** New: an adversary server in the DMZ zone. */
const adversary: DiffRow = {
  ...r0,
  status: "new",
  band: "red",
  layer: "red_infra",
  zone: "dmz",
  subnet: null, // outside the network: in none of its subnets
  system_id: undefined,
  matches_system: null,
  changes: [],
};
/** New in the release, but one of the team's systems shares an identifier with it. */
const linked: DiffRow = {
  ...r1,
  status: "new",
  system_id: undefined,
  matches_system: { id: r1.system_id!, label: r1.label },
};
/** Changed: a new role the team had edited, an owner that had none, and a field without a label. */
const changed: DiffRow = {
  ...r2,
  status: "changed",
  changes: [
    { field: "role", release: "Hypervisor", last_import: "VMware host", local: "ESX lab", locally_edited: true },
    { field: "owner", release: "IT ops", last_import: null, local: "", locally_edited: false },
    { field: "device_type", release: "server", last_import: "", local: "", locally_edited: false },
  ],
};
const same = rows.slice(3);
const release = recorded.release;
const IMPORT = `POST /workspaces/${WS}/cop/releases/${release.id}/import`;

function diffOf(systems: DiffRow[] = [adversary, linked, changed, ...same]): CopDiff {
  const count = (status: DiffRow["status"]) => systems.filter((r) => r.status === status).length;
  return {
    ...(recorded as CopDiff),
    systems,
    counts: { new: count("new"), changed: count("changed"), same: count("same") },
  };
}

function setup(routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /workspaces/:ws/cop/releases/:rid/diff": diffOf(),
    "POST /workspaces/:ws/cop/releases/:rid/import": { created: 1, linked: 1, updated: 1, kept_local: 1 },
    ...routes,
  });
  const onClose = vi.fn();
  renderPage(<ImportDialog wsId={WS} releaseId={release.id} onClose={onClose} />);
  return { api, onClose };
}

const loaded = () => screen.findByText("New to your map");
const item = (label: string) => screen.getByText(label, { selector: "b" }).closest("li")!;
const box = (label: string) => within(item(label)).getByRole("checkbox");
const group = (title: string) => screen.getByText(title).closest("label")!;
const body = (api: ReturnType<typeof mockApi>) => nth(api.called(IMPORT), 0).body as ImportBody;
const select = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });

describe("COP import dialog: the diff", () => {
  it("shows a spinner and nothing to import while the diff loads", () => {
    setup({ "GET /workspaces/:ws/cop/releases/:rid/diff": () => new Promise(() => undefined) });

    expect(screen.getByRole("heading", { name: "COP release" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 0 systems" })).toBeDisabled();
  });

  it("shows a failed load with a way to try again", async () => {
    let answer: unknown = reply(404, { detail: "This release was withdrawn" });
    setup({ "GET /workspaces/:ws/cop/releases/:rid/diff": () => answer });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the release");
    expect(screen.getByTestId("load-error")).toHaveTextContent("This release was withdrawn");
    answer = diffOf();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await loaded()).toBeInTheDocument();
  });

  it("heads the diff with the release and how many systems are new, changed, and the same", async () => {
    setup();
    await loaded();

    expect(screen.getByRole("heading", { name: `COP release v${release.number}` })).toBeInTheDocument();
    expect(screen.getByText(release.title)).toBeInTheDocument();
    expect(screen.getByText(release.note)).toBeInTheDocument();
    expect(screen.getByText("2 new")).toBeInTheDocument();
    expect(screen.getByText("1 changed")).toBeInTheDocument();
    expect(screen.getByText(`${same.length} same`)).toBeInTheDocument();
  });

  it("groups the systems by status, with new and changed ones ticked", async () => {
    setup();
    await loaded();

    expect(within(group("New to your map")).getByText("2")).toBeInTheDocument();
    expect(within(group("Changed since your last import")).getByText("1")).toBeInTheDocument();
    expect(within(group("Already up to date")).getByText(String(same.length))).toBeInTheDocument();
    expect(
      [box(adversary.label), box(linked.label), box(changed.label)].map((b) => (b as HTMLInputElement).checked),
    ).toEqual([true, true, true]);
    expect(box(nth(same, 0).label)).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Import 3 systems" })).toBeEnabled();
  });

  it("names a layer other than the baseline and shows the zone", async () => {
    setup();
    await loaded();

    expect(within(item(adversary.label)).getByText("Adversary infrastructure")).toBeInTheDocument();
    expect(within(item(adversary.label)).getByText("dmz")).toBeInTheDocument();
    expect(within(item(linked.label)).queryByText("Baseline network")).not.toBeInTheDocument();
  });

  it("shows a layer it has no name for as it is", async () => {
    setup({ "GET /workspaces/:ws/cop/releases/:rid/diff": diffOf([{ ...adversary, layer: "partner_feed" }, linked]) });
    await loaded();

    expect(within(item(adversary.label)).getByText("partner_feed")).toBeInTheDocument();
    expect(
      within(screen.getByRole("combobox", { name: "Layer" })).getByRole("option", { name: "partner_feed" }),
    ).toBeVisible();
  });

  it("lists a system's other identifiers, without repeating its name", async () => {
    setup();
    await loaded();

    expect(within(item(linked.label)).getByText(nth(linked.identifiers, 1).value)).toBeInTheDocument();
    expect(within(item(linked.label)).getAllByText(linked.label)).toHaveLength(1);
  });

  it("says which of the team's systems a new one links to", async () => {
    setup();
    await loaded();

    expect(within(item(linked.label)).getByText(`Links to your system ${linked.label}`)).toBeInTheDocument();
    expect(within(item(adversary.label)).queryByText(/Links to your system/)).not.toBeInTheDocument();
  });

  it("lists each changed field's old and new value, and the team's edit that is kept", async () => {
    setup();
    await loaded();

    const lines = within(item(changed.label))
      .getAllByRole("listitem")
      .map((li) => li.textContent);

    expect(lines).toEqual([
      "Role: VMware host → Hypervisoryour edit “ESX lab” is kept",
      "Owner: — → IT ops",
      "device_type: — → server",
    ]);
  });

  it("imports the ticked systems, keeping the team's edits", async () => {
    const { api, onClose } = setup();
    await loaded();

    fireEvent.click(screen.getByRole("button", { name: "Import 3 systems" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(body(api)).toEqual({
      cop_system_ids: [adversary.cop_system_id, linked.cop_system_id, changed.cop_system_id],
      overwrite_local: [],
    });
    expect(
      await screen.findByText("Imported: 1 added, 1 linked to systems you had, 1 fields updated, 1 local edit kept"),
    ).toBeInTheDocument();
  });

  it("takes the release's value for a field the team edited when asked to", async () => {
    const { api } = setup();
    await loaded();

    fireEvent.click(screen.getByRole("checkbox", { name: "Overwrite role" }));
    fireEvent.click(screen.getByRole("button", { name: "Import 3 systems" }));

    await waitFor(() => expect(api.called(IMPORT)).toHaveLength(1));
    expect(body(api).overwrite_local).toEqual(["role"]);
  });

  it("drops the overwrite when the edited system is no longer imported", async () => {
    const { api } = setup();
    await loaded();
    fireEvent.click(screen.getByRole("checkbox", { name: "Overwrite role" }));

    fireEvent.click(box(changed.label));

    expect(screen.queryByRole("checkbox", { name: "Overwrite role" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Import 2 systems" }));
    await waitFor(() => expect(api.called(IMPORT)).toHaveLength(1));
    expect(body(api)).toEqual({ cop_system_ids: [adversary.cop_system_id, linked.cop_system_id], overwrite_local: [] });
  });

  it("unticks and ticks a whole group", async () => {
    setup();
    await loaded();
    const newGroup = within(group("New to your map")).getByRole("checkbox");

    fireEvent.click(newGroup);
    expect([box(adversary.label), box(linked.label)].map((b) => (b as HTMLInputElement).checked)).toEqual([
      false,
      false,
    ]);
    expect(screen.getByRole("button", { name: "Import 1 system" })).toBeInTheDocument();

    fireEvent.click(newGroup);
    expect(screen.getByRole("button", { name: "Import 3 systems" })).toBeInTheDocument();
  });

  it("imports a system that is already up to date when it is ticked", async () => {
    const { api } = setup();
    await loaded();

    fireEvent.click(box(nth(same, 0).label));
    fireEvent.click(screen.getByRole("button", { name: "Import 4 systems" }));

    await waitFor(() => expect(api.called(IMPORT)).toHaveLength(1));
    expect(body(api).cop_system_ids).toContain(nth(same, 0).cop_system_id);
  });

  it.each<[string, string, string]>([
    ["Layer", "red_infra", "Adversary infrastructure"],
    ["Zone", "dmz", "dmz"],
  ])("narrows the import to one %s and says how many ticked rows it hides", async (name, value, option) => {
    const { api } = setup();
    await loaded();
    expect(within(screen.getByRole("combobox", { name })).getByRole("option", { name: option })).toBeVisible();

    select(name, value);

    expect(screen.queryByText(linked.label, { selector: "b" })).not.toBeInTheDocument();
    expect(screen.getByText(/^1 picked/)).toHaveTextContent(
      "1 picked (2 more hidden by the filters; only the rows shown are imported)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Import 1 system" }));
    await waitFor(() => expect(api.called(IMPORT)).toHaveLength(1));
    expect(body(api).cop_system_ids).toEqual([adversary.cop_system_id]);
  });

  it("offers no layer or zone filter when every system is in one layer and no zone", async () => {
    setup({ "GET /workspaces/:ws/cop/releases/:rid/diff": diffOf([linked, changed, ...same]) });
    await loaded();

    expect(screen.queryByRole("combobox", { name: "Layer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Zone" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Subnet" })).toBeInTheDocument();
  });

  it("says when nothing matches the filters, and offers only to mark the release imported", async () => {
    setup();
    await loaded();

    select("Zone", "dmz");
    select("Subnet", changed.subnet!);

    expect(screen.getByText("Nothing matches these filters")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark as imported" })).toBeInTheDocument();
  });

  it("stays open with the reason when the import fails", async () => {
    const { onClose } = setup({
      "POST /workspaces/:ws/cop/releases/:rid/import": reply(409, { detail: "The release was withdrawn" }),
    });
    await loaded();

    fireEvent.click(screen.getByRole("button", { name: "Import 3 systems" }));

    expect(await screen.findByText("The release was withdrawn")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 3 systems" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers to mark a release with no systems as imported (regression KD-41)", async () => {
    const empty: CopDiff = { ...diffOf([]), release: { ...release, layers: ["actor_ttps"] } };
    const { api, onClose } = setup({ "GET /workspaces/:ws/cop/releases/:rid/diff": empty });

    fireEvent.click(await screen.findByRole("button", { name: "Mark as imported" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(body(api)).toEqual({ mark_only: true });
    expect(screen.queryByRole("button", { name: "Import 0 systems" })).not.toBeInTheDocument();
  });
});
