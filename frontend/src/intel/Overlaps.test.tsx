import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_LABELS, makeMe, mockApi, nth, renderPage, reply } from "../test/render";
import { typeLabel } from "@shared/observables/labels";
import { Overlaps } from "./Overlaps";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import investigations from "../test/fixtures/api/workspace-investigations.json";
import type { InvestigationRef, Me, Overlap } from "@shared/types";

const me = meIntelLead as unknown as Me;
const rows: InvestigationRef[] = investigations.map(({ id, number, title }) => ({ id, number, title }));
const a = nth(rows, 0);
const b = nth(rows, 1);
const c = nth(rows, 2);
// The demo has no cross-team overlap, so this one is built from the demo's own boards.
const overlap: Overlap = {
  type: "ip",
  value: "203.0.113.44",
  ioc: true,
  workspaces: [
    {
      id: "ws_a",
      name: "Blue team 1",
      investigations: [a, b].map(({ id, number, title }) => ({ id, number, title })),
    },
    { id: "ws_b", name: "Blue team 2", investigations: [{ id: c.id, number: c.number, title: c.title }] },
  ],
};

describe("Overlaps pass-on", () => {
  it("does not post twice to boards that already have the note when a retry follows a partial failure (defect 13)", async () => {
    let closed = true;
    const api = mockApi({
      "GET /intel/overlaps": [overlap],
      "POST /intel/investigations/:id/cards": (_call: unknown, p: Record<string, string>) =>
        p.id === b.id && closed ? reply(409, { detail: "The board is closed" }) : { id: "card_x" },
    });
    renderPage(<Overlaps />, { me, path: "/overlaps" });
    fireEvent.click(await screen.findByRole("button", { name: /Post a note to these boards/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Post to 3 boards" }));

    expect(
      await screen.findByText(new RegExp(`Posted to 2 boards; failed on #${b.number} ${b.title}`)),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Failed: The board is closed")).toBeInTheDocument();
    const box = (inv: { number: number; title: string }) =>
      within(dialog)
        .getByText(new RegExp(`#${inv.number} ${inv.title}`))
        .closest("label")!
        .querySelector("input")!;
    expect(box(a)).not.toBeChecked();
    expect(box(a)).toBeDisabled();
    expect(box(c)).toBeDisabled();
    expect(box(b)).toBeChecked();

    closed = false; // the team reopens the board; retry
    fireEvent.click(within(dialog).getByRole("button", { name: "Post to 1 board" }));
    expect(await screen.findByText("Note posted to 3 boards")).toBeInTheDocument();
    for (const inv of [a, b, c])
      expect(api.called(`POST /intel/investigations/${inv.id}/cards`)).toHaveLength(inv === b ? 2 : 1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a load error instead of 'No overlaps' when the list fails", async () => {
    mockApi({ "GET /intel/overlaps": reply(500, { detail: "Server error" }) });
    renderPage(<Overlaps />, { me, path: "/overlaps" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the overlaps");
    expect(screen.queryByText("No overlaps across teams")).not.toBeInTheDocument();
  });
});

describe("Overlaps list", () => {
  const plain: Overlap = { ...overlap, type: "host", value: "WKS-FIN-07", ioc: false };
  const open = (routes: Record<string, unknown> = {}, user: Me = me) => {
    const api = mockApi({ "GET /intel/overlaps": [overlap, plain], ...routes });
    renderPage(<Overlaps />, { me: user, path: "/overlaps" });
    return api;
  };
  const shown = () =>
    screen
      .queryAllByRole("button", { name: "Post a note to these boards" })
      .map((b) => b.closest("article")!.querySelector("b")!.textContent);

  it("shows Loading while the overlaps load", async () => {
    open({ "GET /intel/overlaps": () => new Promise<never>(() => undefined) });

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("loads the overlaps again on Try again", async () => {
    let fail = true;
    const api = open({ "GET /intel/overlaps": () => (fail ? reply(500, { detail: "Server error" }) : [overlap]) });
    const error = await screen.findByTestId("load-error");

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(overlap.value)).toBeInTheDocument();
    expect(api.called("GET /intel/overlaps")).toHaveLength(2);
  });

  it("says there is no overlap, and what counts as one", async () => {
    open({ "GET /intel/overlaps": [] });

    expect(await screen.findByText("No overlaps across teams")).toBeInTheDocument();
    expect(screen.getByText(/two teams must have them on a board/)).toBeInTheDocument();
  });

  it("shows each value with its type, the teams it is in and their boards", async () => {
    open();

    const card = (await screen.findByText(overlap.value)).closest("article")!;
    expect(card).toHaveTextContent(typeLabel(overlap.type));
    expect(within(card).getByText("IOC")).toBeInTheDocument();
    expect(card).toHaveTextContent(`in 2 ${me.org.labels.workspaces.toLowerCase()}`);
    expect(within(card).getByRole("link", { name: `#${a.number} ${a.title}` })).toHaveAttribute("href", `/b/${a.id}`);
    expect(within(card).getByText(nth(overlap.workspaces, 1).name)).toBeInTheDocument();
  });

  it("says 'workspaces' when the organization has no word for them", async () => {
    open({}, makeMe({ org_roles: ["intel"], org: { labels: { ...DEFAULT_LABELS, workspace: "", workspaces: "" } } }));

    expect(await screen.findAllByText("in 2 workspaces")).toHaveLength(2);
    expect(screen.getByText(/in more than one workspace/)).toBeInTheDocument();
  });

  it("counts all overlaps and the IOCs among them, and shows only the IOCs on request", async () => {
    open();
    await screen.findByText(overlap.value);

    expect(screen.getByRole("tab", { name: "All (2)" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "IOCs (1)" }));

    expect(shown()).toEqual([overlap.value]);
  });

  it.each([
    ["part of a value, ignoring case", "wks-fin", [plain.value]],
    ["nothing but spaces", "   ", [overlap.value, plain.value]],
  ])("finds overlaps by %s", async (_case, search, values) => {
    open();
    await screen.findByText(overlap.value);

    fireEvent.change(screen.getByRole("textbox", { name: "Value" }), { target: { value: search } });

    expect(shown()).toEqual(values);
  });
});

describe("Overlaps pass-on note", () => {
  const untick = (dialog: HTMLElement, inv: InvestigationRef) =>
    fireEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(`#${inv.number} ${inv.title}`) }));
  /** Open the note for the IOC overlap. */
  async function openNote(routes: Record<string, unknown> = {}, o: Overlap = overlap) {
    const api = mockApi({ "GET /intel/overlaps": [o], ...routes });
    renderPage(<Overlaps />, { me, path: "/overlaps" });
    fireEvent.click(await screen.findByRole("button", { name: "Post a note to these boards" }));
    return { api, dialog: screen.getByRole("dialog") };
  }

  it("starts from a note that names the cell and the value, and says it is an IOC", async () => {
    const { dialog } = await openNote();

    expect(within(dialog).getByRole("textbox")).toHaveValue(
      `${me.org.labels.intel_cell}: ${overlap.value} (${typeLabel(overlap.type).toLowerCase()}) has also been seen elsewhere in the organization and is tracked as an IOC. Treat activity involving it as possibly linked, and tell us what you find.`,
    );
  });

  it("does not call a value that is not an IOC one", async () => {
    const { dialog } = await openNote({}, { ...overlap, ioc: false });

    expect(within(dialog).getByRole("textbox")).not.toHaveDisplayValue(/tracked as an IOC/);
  });

  it("warns when the note names a team", async () => {
    const { dialog } = await openNote();

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Blue team 2 saw this too." } });

    expect(within(dialog).getByText(/The note names a team/)).toBeInTheDocument();
  });

  it("posts the note to the boards left ticked, once each, and closes", async () => {
    const { api, dialog } = await openNote({ "POST /intel/investigations/:id/cards": { id: "card_x" } });
    untick(dialog, a);
    untick(dialog, b);

    fireEvent.click(within(dialog).getByRole("button", { name: "Post to 1 board" }));

    expect(await screen.findByText("Note posted to 1 board")).toBeInTheDocument();
    expect(api.called(`POST /intel/investigations/${c.id}/cards`)).toHaveLength(1);
    expect(api.calls.filter((x) => x.method === "POST")).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cannot post with no board ticked or an empty note", async () => {
    const { dialog } = await openNote();
    const post = () => within(dialog).getByRole("button", { name: /^Post to/ });

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "   " } });
    expect(post()).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Seen elsewhere." } });
    expect(post()).toBeEnabled();
    untick(dialog, a);
    untick(dialog, b);
    untick(dialog, c);

    expect(post()).toHaveTextContent("Post to 0 boards");
    expect(post()).toBeDisabled();
  });

  it("closes without posting on Cancel", async () => {
    const { api, dialog } = await openNote();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((x) => x.method === "POST")).toEqual([]);
  });
});
