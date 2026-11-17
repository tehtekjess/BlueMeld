import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi } from "../../../test/render";
import { ObservablesTab } from "./ObservablesTab";
import { fakePanel, recordedBoard, renderInBoard, withPanel } from "../boardTestKit";
import recordedObservables from "../../../test/fixtures/api/investigation-observables.json";
import workspaceBoards from "../../../test/fixtures/api/workspace-investigations.json";
import type { InvestigationObservable } from "@shared/types";

type OtherBoard = InvestigationObservable["other_boards"][number];

const recorded = recordedObservables as unknown as InvestigationObservable[];
const wsId = recordedBoard.investigation.workspace_id;
/** The workspace's other boards, as a row's `other_boards` names them. */
const boards: OtherBoard[] = workspaceBoards
  .filter((b) => b.id !== recordedBoard.investigation.id)
  .map((b) => ({ id: b.id, number: b.number, title: b.title, status: b.raw_status }));
const [first, second] = boards as [OtherBoard, OtherBoard];

/** A recorded value seen on `count` other boards, of which the row names `named`. */
function seenOn(count: number, named: OtherBoard[]): InvestigationObservable {
  return { ...recorded[0]!, other_investigations: count, other_boards: named };
}

function renderRow(o: InvestigationObservable, opts: Parameters<typeof renderInBoard>[1] = {}) {
  mockApi({
    "GET /investigations/:id/observables": [o],
    "GET /investigations/:id/evidence": [],
    "GET /workspaces/:ws/systems": [],
  });
  return renderInBoard(withPanel(<ObservablesTab onAdd={vi.fn()} onFindings={vi.fn()} />, fakePanel()), opts);
}

const opener = (count: number) =>
  screen.findByRole("button", { name: `also on ${count} other boards: choose one to open` });

describe("Observables tab: the other boards a value is on", () => {
  it("goes to the one other board by a hop, which Alt+← undoes", async () => {
    const { ctx } = renderRow(seenOn(1, [first]));

    const link = await screen.findByRole("link", {
      name: `also on 1 other board: open #${first.number} ${first.title}`,
    });
    fireEvent.click(link);

    expect(link).toHaveAttribute("href", `/w/${wsId}/i/${first.id}`);
    expect(ctx.adjacency.hop).toHaveBeenCalledWith(first);
  });

  it("leaves a click with a modifier key to the browser, which opens the board in a new tab", async () => {
    const { ctx } = renderRow(seenOn(1, [first]));
    const link = await screen.findByRole("link", { name: /^also on 1 other board/ });
    const leftToBrowser: boolean[] = [];
    /** Stands in for the browser, which jsdom can't be: notes whether the click is still its to handle. */
    const browser = (e: Event): void => {
      leftToBrowser.push(!e.defaultPrevented);
      e.preventDefault();
    };
    window.addEventListener("click", browser);

    fireEvent.click(link, { ctrlKey: true });
    window.removeEventListener("click", browser);

    expect(leftToBrowser).toEqual([true]);
    expect(ctx.adjacency.hop).not.toHaveBeenCalled();
  });

  it("lists several other boards in a menu, each a link with its status", async () => {
    renderRow(seenOn(2, [first, second]));

    await userEvent.click(await opener(2));

    const link = screen.getByRole("link", { name: `#${second.number} ${second.title} ${second.status}` });
    expect(link).toHaveAttribute("href", `/w/${wsId}/i/${second.id}`);
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("hops to the board picked from the menu, and closes the menu", async () => {
    const { ctx } = renderRow(seenOn(2, [first, second]));
    await userEvent.click(await opener(2));

    await userEvent.click(screen.getByRole("link", { name: new RegExp(`^#${second.number} `) }));

    expect(ctx.adjacency.hop).toHaveBeenCalledWith(second);
    expect(screen.queryByRole("link", { name: new RegExp(`^#${first.number} `) })).not.toBeInTheDocument();
  });

  it("opens the menu and reaches its links from the keyboard", async () => {
    renderRow(seenOn(2, [first, second]));
    (await opener(2)).focus();

    await userEvent.keyboard("{Enter}");
    await userEvent.tab();

    expect(await opener(2)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: new RegExp(`^#${first.number} `) })).toHaveFocus();
  });

  it("ends a list shorter than the count with plain 'and N more' (regression: 'see Adjacent' promised boards Adjacent leaves out)", async () => {
    renderRow(seenOn(5, [first, second]));

    await userEvent.click(await opener(5));

    expect(screen.getByText("and 3 more")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^and 3 more/ })).not.toBeInTheDocument();
  });

  it("opens the menu fixed to the window, so the side pane can't clip it", async () => {
    renderRow(seenOn(2, [first, second]));

    await userEvent.click(await opener(2));

    expect(screen.getByRole("link", { name: new RegExp(`^#${first.number} `) }).closest(".menu")).toHaveClass(
      "menu-fixed",
    );
  });

  it("shows nothing for a value on no other board", async () => {
    renderRow(seenOn(0, []));

    await screen.findByTitle(recorded[0]!.value);

    expect(screen.queryByText(/other board/)).not.toBeInTheDocument();
  });
});
