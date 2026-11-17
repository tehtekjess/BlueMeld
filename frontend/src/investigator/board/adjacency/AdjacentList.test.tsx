import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, reply } from "../../../test/render";
import { AdjacentList } from "./AdjacentList";
import { fakePanel, readerPerms, renderInBoard, withPanel } from "../boardTestKit";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";

const near = nth(adjacent, 0);
const other = { id: near.investigation.id, number: near.investigation.number, title: near.investigation.title };
const sharedSystem = nth(near.shared_systems, 0);
const ioc = observables.find((o) => o.ioc === "yes")!;
const linked = {
  ...near,
  linked: "same_campaign",
  shared_observables: [{ id: ioc.id, type: ioc.type, value: ioc.value, ioc: ioc.ioc }],
};

function renderList(o: Parameters<typeof renderInBoard>[1] = {}) {
  const onClose = vi.fn();
  const panel = fakePanel();
  return { ...renderInBoard(withPanel(<AdjacentList onClose={onClose} />, panel), o), onClose, panel };
}

async function findItem(): Promise<HTMLElement> {
  return (await screen.findByText(other.title)).closest("li") as HTMLElement;
}

describe("Adjacent investigations: the list", () => {
  it("shows a spinner while the list loads", () => {
    mockApi({ "GET /investigations/:id/adjacent": adjacent });
    renderList();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Adjacent investigations" })).toBeInTheDocument();
  });

  it("shows a load error, and Try again loads the list", async () => {
    mockApi({ "GET /investigations/:id/adjacent": reply(500, { detail: "Database is down" }) });
    renderList();
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the adjacent boards");
    mockApi({ "GET /investigations/:id/adjacent": adjacent });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await findItem()).toBeInTheDocument();
  });

  it("says when no other board shares a system or an observable", async () => {
    mockApi({ "GET /investigations/:id/adjacent": [] });
    renderList();

    expect(await screen.findByText("Nothing adjacent")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Adjacent investigations (0)" })).toBeInTheDocument();
  });

  it("shows each board with its status, overlap score and shared values", async () => {
    mockApi({ "GET /investigations/:id/adjacent": [linked] });
    renderList();
    const item = await findItem();

    expect(screen.getByRole("heading", { name: "Adjacent investigations (1)" })).toBeInTheDocument();
    expect(within(item).getByText(`#${other.number}`)).toBeInTheDocument();
    expect(within(item).getByText(near.investigation.status)).toBeInTheDocument();
    expect(within(item).getByTitle("Overlap score")).toHaveTextContent(String(near.score));
    expect(within(item).getByRole("button", { name: sharedSystem.label })).toBeInTheDocument();
    expect(within(item).getByTitle(ioc.value)).toBeInTheDocument();
    expect(within(item).getByText("linked: same campaign")).toBeInTheDocument();
  });

  it("opens a shared system's hub, closing the list first", async () => {
    mockApi({ "GET /investigations/:id/adjacent": adjacent });
    const { onClose, panel } = renderList();

    await userEvent.click(within(await findItem()).getByRole("button", { name: sharedSystem.label }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panel.open).toHaveBeenCalledWith(sharedSystem.id);
  });
});

describe("Adjacent investigations: acting on a board", () => {
  it.each([
    ["Hop", "hop", [other]],
    ["Peek", "peek", [other.id]],
    ["Link", "link", [other.id]],
    ["Consolidate…", "consolidate", [other]],
  ] as const)("%s closes the list and acts on the other board", async (button, action, args) => {
    mockApi({ "GET /investigations/:id/adjacent": adjacent });
    const { ctx, onClose } = renderList();

    await userEvent.click(within(await findItem()).getByRole("button", { name: button }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ctx.adjacency[action]).toHaveBeenCalledWith(...args);
  });

  it("offers no Link to a board already linked", async () => {
    mockApi({ "GET /investigations/:id/adjacent": [linked] });
    renderList();

    expect(within(await findItem()).getByRole("button", { name: "Link" })).toBeDisabled();
  });

  it("lets the Intel cell hop, peek and link, but not consolidate", async () => {
    mockApi({ "GET /investigations/:id/adjacent": adjacent });
    renderList({ perms: readerPerms() });
    const item = await findItem();

    expect(
      within(item)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([sharedSystem.label, "Hop", "Peek", "Link"]);
  });

  it("lets a reader outside the team and the Intel cell only hop and peek", async () => {
    mockApi({ "GET /investigations/:id/adjacent": adjacent });
    renderList({ perms: readerPerms({ intel: false }) });
    const item = await findItem();

    expect(
      within(item)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([sharedSystem.label, "Hop", "Peek"]);
  });
});
