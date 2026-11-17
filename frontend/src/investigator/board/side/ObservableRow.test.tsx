import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { held } from "../../../test/held";
import { latestToast, mockApi, reply } from "../../../test/render";
import { ObservablesTab } from "./ObservablesTab";
import {
  archivedBoard,
  closedPerms,
  fakePanel,
  readerPerms,
  recordedBoard,
  renderInBoard,
  withPanel,
} from "../boardTestKit";
import recordedObservables from "../../../test/fixtures/api/investigation-observables.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import type { InvestigationObservable } from "@shared/types";

const recorded = recordedObservables as unknown as InvestigationObservable[];
const host = recorded.find((o) => o.system && o.ioc === "unassessed")!;
const flagged = { ...host, ioc: "candidate" as const, ioc_by_role: "team" };
const cell = recordedBoard.labels.intel_cell;
const inv = recordedBoard.investigation;

function routes(list: unknown, extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/observables": list,
    "GET /investigations/:id/evidence": evidence,
    "GET /workspaces/:ws/systems": systems,
    ...extra,
  });
}

function renderTab(o: Parameters<typeof renderInBoard>[1] = {}) {
  return renderInBoard(withPanel(<ObservablesTab onAdd={vi.fn()} onFindings={vi.fn()} />, fakePanel()), o);
}

async function findRow(value: string): Promise<HTMLElement> {
  return (await screen.findByTitle(value, { exact: true })).closest("li") as HTMLElement;
}

describe("Observables tab: changing a value", () => {
  it("flags a value as an IOC candidate on a board where the Intel cell confirms", async () => {
    const api = routes([host], { "POST /observables/:id/ioc": host });
    const { ctx } = renderTab();

    await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: "Flag as IOC" }));

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent(`Flagged as an IOC candidate; the ${cell} confirms it`),
    );
    expect(api.called(`POST /observables/${host.id}/ioc`).map((c) => c.body)).toEqual([{ action: "flag", note: "" }]);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("flags a value as an IOC at once on a board where analysts' flags count at once", async () => {
    routes([host], { "POST /observables/:id/ioc": host });
    const flagsCount = { ...recordedBoard, settings: { ...recordedBoard.settings, ioc_mode: "review_cell" as const } };
    renderTab({ board: flagsCount });
    const flag = within(await findRow(host.value)).getByRole("button", { name: "Flag as IOC" });
    expect(flag).toHaveAttribute("title", "Flag as an IOC; it counts as one right away");

    await userEvent.click(flag);

    await waitFor(() => expect(latestToast()).toHaveTextContent("Flagged: it counts as an IOC now"));
  });

  it("removes the team's IOC flag", async () => {
    const api = routes([flagged], { "POST /observables/:id/ioc": flagged });
    renderTab();

    await userEvent.click(within(await findRow(flagged.value)).getByRole("button", { name: "Remove the IOC flag" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("IOC flag removed"));
    expect(api.called(`POST /observables/${flagged.id}/ioc`).map((c) => c.body)).toEqual([
      { action: "unflag", note: "" },
    ]);
  });

  it("toasts a refused flag and does not refresh", async () => {
    routes([host], { "POST /observables/:id/ioc": reply(403, { detail: "Only the team flags values" }) });
    const { ctx } = renderTab();

    await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: "Flag as IOC" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Only the team flags values"));
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("removes a value from the investigation", async () => {
    const api = routes([host], { "DELETE /investigations/:id/observables/:oid": {} });
    renderTab();

    await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`Removed ${host.value} from this investigation`));
    expect(api.called(`DELETE /investigations/${inv.id}/observables/${host.id}`)).toHaveLength(1);
  });

  it.each([
    ["Flag as IOC", host, "POST /observables/:id/ioc", `POST /observables/${host.id}/ioc`],
    ["Remove the IOC flag", flagged, "POST /observables/:id/ioc", `POST /observables/${host.id}/ioc`],
    [
      "Remove",
      host,
      "DELETE /investigations/:id/observables/:oid",
      `DELETE /investigations/${inv.id}/observables/${host.id}`,
    ],
    ["Mark common", host, "PATCH /observables/:id", `PATCH /observables/${host.id}`],
  ])(
    "sends %s once when it is clicked again before the board reloads (regression: each click sent it again)",
    async (name, o, route, path) => {
      const api = routes([o], { [route]: o });
      const changed = vi.fn(() => new Promise<void>(() => undefined));
      renderTab({ changed });
      const button = within(await findRow(o.value)).getByRole("button", { name });

      fireEvent.click(button);
      fireEvent.click(button);
      await waitFor(() => expect(changed).toHaveBeenCalled());
      fireEvent.click(button);

      expect(api.called(path)).toHaveLength(1);
      expect(button).toBeDisabled();
    },
  );

  it("shows the mark picked while it saves, not the old one (regression W2-FA-8)", async () => {
    const patch = held(host);
    routes([host], { "PATCH /investigations/:id/observables/:oid": patch.handler });
    renderTab();
    const mark = within(await findRow(host.value)).getByRole("combobox", { name: "Mark" });
    expect(mark).not.toHaveValue("derived");

    fireEvent.change(mark, { target: { value: "derived" } });

    expect(mark).toHaveValue("derived");
    patch.release(0);
  });

  it("changes how a value was seen (its mark)", async () => {
    const api = routes([host], { "PATCH /investigations/:id/observables/:oid": host });
    renderTab();

    await userEvent.selectOptions(within(await findRow(host.value)).getByRole("combobox", { name: "Mark" }), "derived");

    await waitFor(() =>
      expect(api.called(`PATCH /investigations/${inv.id}/observables/${host.id}`).map((c) => c.body)).toEqual([
        { mark: "derived" },
      ]),
    );
  });

  it.each([
    {
      what: "marks a value common",
      o: host,
      button: "Mark common",
      common: true,
      message: "Marked common: it no longer links boards",
    },
    {
      what: "unmarks a common value",
      o: { ...host, common: true },
      button: "Not common",
      common: false,
      message: "No longer marked common",
    },
  ])("lets a lead: $what", async ({ o, button, common, message }) => {
    const api = routes([o], { "PATCH /observables/:id": o });
    renderTab();

    await userEvent.click(within(await findRow(o.value)).getByRole("button", { name: button }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(message));
    expect(api.called(`PATCH /observables/${o.id}`).map((c) => c.body)).toEqual([{ common }]);
  });

  it.each([
    ["a lead", closedPerms()],
    ["the Intel cell", readerPerms()],
  ])(
    "lets %s mark a value common on a closed board, which changes how boards link, not its content",
    async (_who, perms) => {
      const api = routes([host], { "PATCH /observables/:id": host });
      renderTab({ perms });

      await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: "Mark common" }));

      await waitFor(() => expect(latestToast()).toHaveTextContent("Marked common: it no longer links boards"));
      expect(api.called(`PATCH /observables/${host.id}`).map((c) => c.body)).toEqual([{ common: true }]);
    },
  );

  it("offers no common mark while the incident is archived", async () => {
    routes([host]);
    renderTab({ board: archivedBoard() });

    expect(within(await findRow(host.value)).queryByRole("button", { name: "Mark common" })).not.toBeInTheDocument();
  });

  it("offers a team member who is not a lead no common mark", async () => {
    routes([host]);
    renderTab({ perms: { ...recordedBoard.permissions, lead: false } });

    expect(within(await findRow(host.value)).queryByRole("button", { name: "Mark common" })).not.toBeInTheDocument();
  });
});

describe("Observables tab: links to other values", () => {
  const other = recorded.find((o) => o.observable_id !== host.observable_id)!;
  const linked: InvestigationObservable = {
    ...host,
    relations: [
      { id: 7, verb: "resolves_to", direction: "out", other, evidence_ids: [], note: "Passive DNS" },
      { id: 8, verb: "parent_of", direction: "in", other, evidence_ids: [], note: "" },
    ],
  };

  it("lists how the value relates to others, both ways", async () => {
    routes([linked]);
    renderTab();

    const list = within(await findRow(host.value)).getByRole("list", {
      name: `How ${host.value} relates to other values`,
    });
    const [out, back] = within(list).getAllByRole("listitem");
    // the note shows with it, for the keyboard and screen readers too (not only as a tooltip)
    expect(out).toHaveTextContent(`resolves to ${other.value} (Passive DNS)`);
    expect(back).toHaveTextContent(`${other.value} is the parent of it`);
  });

  it("removes a link, and the board reloads", async () => {
    const api = routes([linked], { "DELETE /observable-relations/:id": { ok: true } });
    const { ctx } = renderTab();

    await userEvent.click(
      within(await findRow(host.value)).getByRole("button", {
        name: `Remove the link: ${host.value} resolves to ${other.value}`,
      }),
    );

    await waitFor(() => expect(latestToast()).toHaveTextContent("Removed the link"));
    expect(api.called("DELETE /observable-relations/7")).toHaveLength(1);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("links the value to another from its row, says so and reloads the board", async () => {
    const api = routes([host], {
      "GET /workspaces/:ws/observables": [{ ...other, investigations: 2 }],
      "POST /observables/:id/relations": { id: 9 },
    });
    const { ctx } = renderTab();
    await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: "Link…" }));
    const dialog = screen.getByRole("dialog", { name: `Link ${host.value} to another value` });

    await userEvent.type(within(dialog).getByRole("textbox", { name: "The other value" }), other.value.slice(0, 4));
    await userEvent.click(await within(dialog).findByRole("button", { name: new RegExp(other.value) }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Link them" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`Linked: ${host.value} resolves to ${other.value}`));
    expect(api.called(`POST /observables/${host.id}/relations`)[0]?.body).toEqual({
      to_id: other.id,
      verb: "resolves_to",
      note: "",
    });
    expect(ctx.changed).toHaveBeenCalled();
  });

  it.each([
    ["on a closed board", closedPerms()],
    ["to the Intel cell reading the board", readerPerms()],
  ])("offers no Link… and no remove %s", async (_case, perms) => {
    routes([linked]);
    renderTab({ perms });

    const row = await findRow(host.value);
    expect(within(row).queryByRole("button", { name: "Link…" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /^Remove the link/ })).not.toBeInTheDocument();
    expect(within(row).getByRole("list", { name: `How ${host.value} relates to other values` })).toBeInTheDocument();
  });
});
