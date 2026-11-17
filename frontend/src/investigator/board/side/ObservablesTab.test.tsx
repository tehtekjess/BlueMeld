import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, reply } from "../../../test/render";
import { ObservablesTab } from "./ObservablesTab";
import { reveal } from "../page/reveal";
import { TagMenu } from "../tag/TagMenu";
import { closedPerms, fakePanel, recordedBoard, renderInBoard, withPanel } from "../boardTestKit";
import recordedObservables from "../../../test/fixtures/api/investigation-observables.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import type { InvestigationObservable } from "@shared/types";

const cell = recordedBoard.labels.intel_cell;

function obs(o: Partial<InvestigationObservable>): InvestigationObservable {
  return {
    id: "obs_x",
    observable_id: "obs_x",
    type: "ip",
    subtype: "ipv4",
    label: "IPv4",
    value: "198.51.100.1",
    ioc: "unassessed",
    ioc_by_role: null,
    ioc_note: "",
    common: false,
    first_seen: "2026-09-20T10:00:00Z",
    mark: "observed",
    evidence_ids: [],
    note: "",
    added_at: "2026-09-20T10:00:00Z",
    other_investigations: 0,
    other_boards: [],
    system: null,
    relations: [],
    ...o,
  };
}

const decided = obs({ id: "obs_c2", observable_id: "obs_c2", value: "203.0.113.44", ioc: "yes", ioc_by_role: "intel" });
const rejected = obs({
  id: "obs_cdn",
  observable_id: "obs_cdn",
  value: "198.51.100.23",
  ioc: "no",
  ioc_by_role: "intel",
});
const flagged = obs({
  id: "obs_flag",
  observable_id: "obs_flag",
  value: "198.51.100.77",
  ioc: "candidate",
  ioc_by_role: "team",
});
const plain = obs({ id: "obs_new", observable_id: "obs_new", value: "198.51.100.78" });

function row(value: string) {
  return screen.getByText(value).closest("li") as HTMLElement;
}

describe("IOC flags follow one rule: Intel's yes or no is theirs to change (defect 66)", () => {
  it("Observables tab: no flag controls on a value the Intel cell decided, and says why", async () => {
    mockApi({
      "GET /investigations/:id/observables": [decided, rejected, flagged, plain],
      "GET /investigations/:id/evidence": [],
      "GET /workspaces/:ws/systems": [],
    });
    renderInBoard(<ObservablesTab onAdd={vi.fn()} onFindings={vi.fn()} />);
    await screen.findByText(decided.value);
    for (const v of [decided.value, rejected.value]) {
      expect(within(row(v)).queryByRole("button", { name: /IOC flag|Flag as IOC/ })).not.toBeInTheDocument();
      expect(within(row(v)).getByText(`set by the ${cell}`)).toHaveAttribute(
        "title",
        `The ${cell} set this IOC decision; ask them to change it`,
      );
    }
    expect(within(row(flagged.value)).getByRole("button", { name: "Remove the IOC flag" })).toBeInTheDocument();
    expect(within(row(plain.value)).getByRole("button", { name: "Flag as IOC" })).toBeInTheDocument();
  });

  it("tag menu: no IOC row on a chip the Intel cell decided, and I explains instead of flagging", async () => {
    const api = mockApi({
      "GET /investigations/:id/observables": [rejected],
      "GET /investigations/:id/cards": [],
      "GET /workspaces/:ws/observables/index": { items: [] },
      "GET /workspaces/:ws/cop/lookup": [],
      "POST /observables/:id/ioc": reply(403, { detail: "refused" }),
    });
    renderInBoard(
      <TagMenu
        req={{
          text: rejected.value,
          rect: { left: 10, right: 100, top: 10, bottom: 30 },
          chip: {
            type: "ip",
            subtype: "ipv4",
            value: rejected.value,
            start: 0,
            end: rejected.value.length,
            source: "auto",
            confirmed: true,
            observable_id: rejected.id,
            ioc: "no",
          },
        }}
        onClose={vi.fn()}
      />,
    );
    const menu = await screen.findByRole("dialog", { name: "Tag as an observable" });
    expect(
      await within(menu).findByText(`Not an IOC: The ${cell} set this IOC decision; ask them to change it.`),
    ).toBeInTheDocument();
    expect(within(menu).queryByText(/IOC flag|Flag as IOC/)).not.toBeInTheDocument();
    fireEvent.keyDown(menu, { key: "i" });
    expect(await screen.findByText(`The ${cell} set this IOC decision; ask them to change it`)).toBeInTheDocument();
    expect(api.called(`POST /observables/${rejected.id}/ioc`)).toEqual([]);
  });

  it("tag menu: a team-flagged chip still offers 'Remove the IOC flag'", async () => {
    const api = mockApi({
      "GET /investigations/:id/observables": [flagged],
      "GET /investigations/:id/cards": [],
      "GET /workspaces/:ws/observables/index": { items: [] },
      "GET /workspaces/:ws/cop/lookup": [],
      "POST /observables/:id/ioc": flagged,
    });
    renderInBoard(
      <TagMenu
        req={{
          text: flagged.value,
          rect: { left: 10, right: 100, top: 10, bottom: 30 },
          chip: {
            type: "ip",
            subtype: "ipv4",
            value: flagged.value,
            start: 0,
            end: flagged.value.length,
            source: "auto",
            confirmed: true,
            observable_id: flagged.id,
            ioc: "candidate",
          },
        }}
        onClose={vi.fn()}
      />,
    );
    const menu = await screen.findByRole("dialog", { name: "Tag as an observable" });
    fireEvent.click(await within(menu).findByText("Remove the IOC flag"));
    await waitFor(() =>
      expect(
        api.called(`POST /observables/${flagged.id}/ioc`).map((c) => (c.body as { action: string }).action),
      ).toEqual(["unflag"]),
    );
  });
});

const recorded = recordedObservables as unknown as InvestigationObservable[];
const host = recorded.find((o) => o.system && o.ioc === "unassessed")!;
const account = recorded.find((o) => o.type === "user")!;
const shared = recorded.find((o) => o.other_investigations > 0)!;
const decidedIoc = recorded.find((o) => o.ioc === "yes")!;

function routes(list: unknown = recorded, extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /investigations/:id/observables": list,
    "GET /investigations/:id/evidence": evidence,
    "GET /workspaces/:ws/systems": systems,
    ...extra,
  });
}

function renderTab(o: Parameters<typeof renderInBoard>[1] = {}) {
  const panel = fakePanel();
  const onAdd = vi.fn();
  const onFindings = vi.fn();
  const ui = withPanel(<ObservablesTab onAdd={onAdd} onFindings={onFindings} />, panel);
  return { ...renderInBoard(ui, o), panel, onAdd, onFindings };
}

async function findRow(value: string): Promise<HTMLElement> {
  return (await screen.findByTitle(value, { exact: true })).closest("li") as HTMLElement;
}

describe("Observables tab: the list", () => {
  it("shows a spinner while the observables load", () => {
    routes();
    renderTab();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error instead of 'No observables yet'", async () => {
    routes(reply(500, { detail: "Database is down" }));
    renderTab();

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the observables");
    expect(screen.queryByText("No observables yet")).not.toBeInTheDocument();
  });

  it("says what an observable is and how to tag one when there are none", async () => {
    routes([]);
    renderTab();

    const empty = (await screen.findByText("No observables yet")).closest<HTMLElement>(".empty")!;
    expect(empty).toHaveTextContent("Observable: a value you found and tagged on the board");
    expect(empty).toHaveTextContent("Click one, or select text and press I, to tag it.");
    expect(within(empty).getByRole("button", { name: "Observable" })).toHaveClass("term");
  });

  it("offers Add findings to the team when there are none", async () => {
    routes([]);
    const { onFindings } = renderTab();

    await userEvent.click(await screen.findByRole("button", { name: "Add findings" }));

    expect(onFindings).toHaveBeenCalledTimes(1);
  });

  it("offers no Add findings on a closed board", async () => {
    routes([]);
    renderTab({ perms: closedPerms() });

    await screen.findByText("No observables yet");

    expect(screen.queryByRole("button", { name: "Add findings" })).not.toBeInTheDocument();
  });

  it("filters by value", async () => {
    routes();
    renderTab();
    await findRow(host.value);

    await userEvent.type(screen.getByRole("textbox", { name: "Filter observables" }), shared.value.slice(0, 10));

    expect(screen.getByTitle(shared.value)).toBeInTheDocument();
    expect(screen.queryByTitle(host.value)).not.toBeInTheDocument();
  });

  it("filters by type", async () => {
    routes();
    renderTab();
    await findRow(host.value);

    await userEvent.type(screen.getByRole("textbox", { name: "Filter observables" }), account.label.toUpperCase());

    expect(screen.getByTitle(account.value)).toBeInTheDocument();
    expect(screen.queryByTitle(host.value)).not.toBeInTheDocument();
  });

  it("clears a filter that hides the value a coach answer opens, and keeps one that doesn't", async () => {
    routes([host, decidedIoc, flagged]);
    renderTab();
    await findRow(host.value);
    const filter = screen.getByRole("textbox", { name: "Filter observables" });
    await userEvent.type(filter, flagged.value);
    await userEvent.click(screen.getByRole("checkbox", { name: "IOCs" }));
    const targets = { focusCard: vi.fn(), openTtp: vi.fn(), setTab: vi.fn() };

    act(() => reveal(targets, { kind: "observable", id: flagged.id }));

    expect(filter).toHaveValue(flagged.value);
    act(() => reveal(targets, { kind: "observable", id: host.id }));
    expect(filter).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "IOCs" })).not.toBeChecked();
    expect(screen.getByTitle(host.value)).toBeInTheDocument();
  });

  it("shows only IOCs and IOC candidates on request", async () => {
    routes([host, decidedIoc, flagged]);
    renderTab();
    await findRow(host.value);

    await userEvent.click(screen.getByRole("checkbox", { name: "IOCs" }));

    expect(screen.getByTitle(decidedIoc.value)).toBeInTheDocument();
    expect(screen.getByTitle(flagged.value)).toBeInTheDocument();
    expect(screen.queryByTitle(host.value)).not.toBeInTheDocument();
  });

  it("says a value is on other boards too", async () => {
    routes([shared]);
    renderTab();

    expect(
      within(await findRow(shared.value)).getByText(`also on ${shared.other_investigations} other board`),
    ).toBeInTheDocument();
  });

  it("opens the system a value names", async () => {
    routes([host]);
    const { panel } = renderTab();

    await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: host.system!.label }));

    expect(panel.open).toHaveBeenCalledWith(host.system!.id);
  });

  it("shows the card behind a value's evidence", async () => {
    routes([host]);
    const { ctx } = renderTab();
    const n = evidence.findIndex((e) => e.id === nth(host.evidence_ids, 0)) + 1;

    await userEvent.click(within(await findRow(host.value)).getByRole("button", { name: `E${n}` }));

    expect(ctx.focusCard).toHaveBeenCalledWith(nth(evidence, n - 1).card_id);
  });

  it("lets the team add a value by hand, anchored to the Add button", async () => {
    routes();
    const { onAdd } = renderTab();
    const add = screen.getByRole("button", { name: /^Add/ });

    await userEvent.click(add);

    expect(onAdd).toHaveBeenCalledWith(add);
  });

  it("is read-only on a closed board: no Add, flag, removal, or mark to change", async () => {
    routes([host]);
    renderTab({ perms: closedPerms() });
    const row = await findRow(host.value);

    expect(screen.queryByRole("button", { name: /^Add/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Flag as IOC" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("combobox", { name: "Mark" })).not.toBeInTheDocument();
    expect(within(row).getByText(host.mark)).toBeInTheDocument();
  });
});
