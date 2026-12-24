// The line a board's stream shows when it overlaps another board: what it offers, and when it offers nothing.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { BoardHeader, Card } from "@shared/types";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import { archivedBoard, recordedBoard } from "../boardTestKit";
import {
  boardLoaded,
  boardWith,
  card,
  giveLayout,
  inv,
  mockBoard,
  openBoard,
  readOnlyBoard,
} from "../page/pageTestKit";

const other = adjacent[0]!.investigation;
const fs01 = systems.find((s) => s.label === "FS-01")!;
const notice = card({
  id: "crd_deconfliction",
  kind: "system",
  author_role: "system",
  body: `Shares FS-01 with #${other.number} ${other.title}`,
  meta: {
    type: "deconfliction",
    match_id: other.id,
    match_number: other.number,
    match_title: other.title,
    shared_systems: [fs01.id, "sys_gone"],
  },
});

async function open(cards: Card[], o: { board?: BoardHeader; extra?: Record<string, unknown> } = {}) {
  const api = mockBoard({ cards, ...o });
  openBoard();
  await boardLoaded();
  return api;
}

function stream(): HTMLElement {
  return screen.getByRole("region", { name: "Stream" });
}

beforeEach(giveLayout);

describe("Stream: deconfliction notices", () => {
  it("shows the shared systems and the ways to the other board", async () => {
    await open([notice]);

    expect(await within(stream()).findByText(fs01.label)).toBeInTheDocument();
    expect(
      within(stream())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(expect.arrayContaining(["Hop", "Peek", "Link", "Consolidate"]));
  });

  it("links the other board once when Link is clicked twice (regression: each click posted a link)", async () => {
    const api = await open([notice], {
      extra: { "POST /investigations/:id/links": () => new Promise(() => undefined) },
    });
    const link = await within(stream()).findByRole("button", { name: "Link" });

    fireEvent.click(link);
    fireEvent.click(link);

    expect(api.called(`POST /investigations/${inv.id}/links`)).toHaveLength(1);
  });

  it("offers no Link once the boards are linked (regression: each click linked them again)", async () => {
    const linked = boardWith({
      links: [
        {
          id: 1,
          relation: "related",
          direction: "out",
          note: "",
          created_by_kind: "user",
          other: { id: other.id, number: other.number, title: other.title, status: "open" },
        },
      ],
    });

    await open([notice], { board: linked });

    expect(await within(stream()).findByRole("button", { name: "Hop" })).toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
  });

  it("offers no Link and no Consolidate while the incident is archived, but still the ways to look", async () => {
    await open([notice], { board: archivedBoard() });

    expect(await within(stream()).findByRole("button", { name: "Hop" })).toBeInTheDocument();
    expect(within(stream()).getByRole("button", { name: "Peek" })).toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Consolidate" })).not.toBeInTheDocument();
  });

  it("offers no Consolidate without the right to merge", async () => {
    await open([notice], { board: boardWith({ permissions: { can_merge: false } }) });

    expect(within(stream()).getByRole("button", { name: "Hop" })).toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Consolidate" })).not.toBeInTheDocument();
  });

  it.each([
    ["outside the team", notice, readOnlyBoard()],
    ["when the other board is unknown", { ...notice, meta: { type: "deconfliction" } }, recordedBoard],
    [
      "when it names the board it is on (regression: Hop went from #1 to #1 after a consolidation)",
      { ...notice, meta: { ...notice.meta, match_id: inv.id } },
      recordedBoard,
    ],
  ])("offers nothing %s", async (_when, c, board) => {
    await open([c], { board });

    expect(within(stream()).queryByRole("button", { name: "Hop" })).not.toBeInTheDocument();
  });
});
