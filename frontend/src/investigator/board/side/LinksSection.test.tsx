import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { LinksSection } from "./LinksSection";
import { archivedBoard, readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import type { BoardHeader } from "@shared/types";

type BoardLink = BoardHeader["links"][number];

const otherInv = nth(adjacent, 0).investigation;
const other = { id: otherInv.id, number: otherInv.number, title: otherInv.title, status: otherInv.status };
const outbound: BoardLink = {
  id: 1,
  relation: "same_campaign",
  direction: "out",
  note: "",
  created_by_kind: "user",
  other,
};
const inbound: BoardLink = { ...outbound, id: 2, relation: "related", direction: "in" };
const duplicate: BoardLink = { ...outbound, id: 3, relation: "duplicate_of" };
const unreadable: BoardLink = {
  ...outbound,
  id: 4,
  relation: "related",
  other: { id: null, number: null, title: "A board in another workspace", status: null },
};

function withLinks(...links: BoardLink[]): BoardHeader {
  return { ...recordedBoard, links };
}

function row(name: RegExp | string): HTMLElement {
  return screen.getByText(name).closest("li") as HTMLElement;
}

describe("Summary tab: links to other investigations", () => {
  it("lists a link with its relation and a way to the other board", () => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(outbound) });

    const link = screen.getByRole("link", { name: `#${other.number} ${other.title}` });

    expect(link).toHaveAttribute("href", `/w/${recordedBoard.investigation.workspace_id}/i/${other.id}`);
    expect(within(link.closest("li") as HTMLElement).getByText("same campaign")).toBeInTheDocument();
  });

  it("names a board the reader cannot open without linking to it", () => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(unreadable) });

    expect(screen.getByText(unreadable.other.title)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("removes the team's own link and refreshes the board", async () => {
    const api = mockApi({ "DELETE /links/:id": {} });
    const { ctx } = renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(outbound) });

    await userEvent.click(screen.getByRole("button", { name: "Remove the link" }));

    await waitFor(() => expect(ctx.changed).toHaveBeenCalled());
    expect(api.called(`DELETE /links/${outbound.id}`)).toHaveLength(1);
  });

  it("offers neither Link nor removal while the incident is archived", () => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />, { board: { ...archivedBoard(), links: [outbound] } });

    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
  });

  it("removes once on a double click (regression: the second click got 'not found')", async () => {
    const api = mockApi({ "DELETE /links/:id": () => new Promise(() => undefined) });
    renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(outbound) });

    await userEvent.dblClick(screen.getByRole("button", { name: "Remove the link" }));

    expect(api.called(`DELETE /links/${outbound.id}`)).toHaveLength(1);
  });

  it("toasts a refused removal", async () => {
    mockApi({ "DELETE /links/:id": reply(403, { detail: "Only the team removes its links" }) });
    const { ctx } = renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(outbound) });

    await userEvent.click(screen.getByRole("button", { name: "Remove the link" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Only the team removes its links"));
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it.each([
    ["a link the other board made", inbound, "related"],
    ["a duplicate-of link (from a merge)", duplicate, "duplicate of"],
  ])("offers no removal of %s", (_what, link, relation) => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(link) });

    expect(row(relation)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
  });

  it("offers a reader outside the team no removal", () => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />, { board: withLinks(outbound), perms: readerPerms() });

    expect(screen.getByRole("link", { name: `#${other.number} ${other.title}` })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove the link" })).not.toBeInTheDocument();
  });

  it("points to Adjacent when there are no links", () => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />);

    expect(screen.getByText(/show under Adjacent \(N\); link the ones that belong together/)).toBeInTheDocument();
  });

  it.each([
    ["the team", recordedBoard.permissions],
    ["the Intel cell", readerPerms()],
  ])("offers %s Link, which opens the link form", async (_who, perms) => {
    mockApi({});
    const onLink = vi.fn();
    renderInBoard(<LinksSection onLink={onLink} />, { perms });

    await userEvent.click(screen.getByRole("button", { name: "Link" }));

    expect(onLink).toHaveBeenCalledTimes(1);
  });

  it("offers no Link to a reader outside the team and the Intel cell", () => {
    mockApi({});
    renderInBoard(<LinksSection onLink={vi.fn()} />, { perms: readerPerms({ intel: false }) });

    expect(screen.queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
  });
});
