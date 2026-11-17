import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, latestToast, mockApi, reply } from "../../../test/render";
import { LinkForm } from "./LinkForm";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import investigations from "../../../test/fixtures/api/workspace-investigations.json";

const inv = recordedBoard.investigation;
const others = investigations.filter((i) => i.id !== inv.id);
const target = others[0]!;
const second = others[1]!;
const merged = { ...others[2]!, raw_status: "merged", title: "Merged into another board" };
/** A board whose number appears in no other board's title, so a search by number finds it alone. */
const numbered = others.find((i) => others.every((o) => o === i || !o.title.includes(String(i.number))))!;

function renderForm(list: unknown = investigations, extra: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /workspaces/:ws/investigations": list,
    "POST /investigations/:id/links": {},
    ...extra,
  });
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderInBoard(<LinkForm invId={inv.id} wsId={inv.workspace_id} onClose={onClose} onSaved={onSaved} />);
  return { api, onClose, onSaved };
}

/** The listed boards, by title. */
function listed(): string[] {
  return screen.getAllByRole("button", { name: /^#\d+/ }).map((b) => b.querySelector(".grow")?.textContent ?? "");
}

function linked(api: ReturnType<typeof mockApi>) {
  return api.called(`POST /investigations/${inv.id}/links`).map((c) => c.body);
}

describe("Link another investigation", () => {
  it("lists the workspace's other live boards, not this one or a merged one", async () => {
    renderForm([...investigations, merged]);

    await screen.findByText(target.title);

    expect(listed()).toEqual(others.map((i) => i.title));
  });

  it.each([
    ["title, in any case", second, second.title.slice(0, 12).toLowerCase()],
    ["number", numbered, String(numbered.number)],
    ["#number", numbered, `#${numbered.number}`],
  ])("finds a board by %s", async (_by, board, query) => {
    renderForm();
    await screen.findByText(target.title);

    await userEvent.type(screen.getByPlaceholderText("Search by title or #"), query);

    expect(listed()).toEqual([board.title]);
  });

  it("cannot link until a board is picked", async () => {
    renderForm();

    await screen.findByText(target.title);

    expect(screen.getByRole("button", { name: "Link" })).toBeDisabled();
  });

  it("links a picked board as related, with the note", async () => {
    const { api, onClose, onSaved } = renderForm();
    await userEvent.click(await screen.findByText(target.title));
    await userEvent.type(screen.getByPlaceholderText("Why (optional)"), "Same actor infrastructure");

    await userEvent.click(screen.getByRole("button", { name: "Link" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(linked(api)).toEqual([{ to_id: target.id, relation: "related", note: "Same actor infrastructure" }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("links a board as the same campaign", async () => {
    const { api, onSaved } = renderForm();
    await userEvent.click(screen.getByRole("tab", { name: "Same campaign" }));
    await userEvent.click(await screen.findByText(second.title));

    await userEvent.click(screen.getByRole("button", { name: "Link" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(linked(api)).toEqual([{ to_id: second.id, relation: "same_campaign", note: "" }]);
  });

  it("stays open and toasts a refused link", async () => {
    const { onClose, onSaved } = renderForm(investigations, {
      "POST /investigations/:id/links": reply(409, { detail: "These boards are already linked" }),
    });
    await userEvent.click(await screen.findByText(target.title));

    await userEvent.click(screen.getByRole("button", { name: "Link" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("These boards are already linked"));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lists nothing while the workspace's boards load", () => {
    renderForm();

    expect(screen.queryByRole("button", { name: /^#\d+/ })).not.toBeInTheDocument();
  });

  it("says why the workspace's boards failed to load, instead of an empty list", async () => {
    renderForm(reply(500, { detail: "Database unavailable" }));

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the investigations");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByRole("button", { name: /^#\d+/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Link" })).toBeDisabled();
  });

  it("loads the workspace's boards again on Try again", async () => {
    const { api } = renderForm(failOnce(investigations));
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(target.title)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /workspaces/${inv.workspace_id}/investigations`)).toHaveLength(2);
  });
});
