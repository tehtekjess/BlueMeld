import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import suggestions from "../../test/fixtures/api/workspace-merge-suggestions.json";
import { WS, systemNamed } from "./systemsTestKit";
import { MergeSuggestionList } from "./MergeSuggestionList";

const pair = nth(suggestions, 0);
const [first, second] = pair.systems as [(typeof pair.systems)[0], (typeof pair.systems)[0]];
const listPath = `GET /workspaces/${WS}/systems/merge-suggestions`;

function renderList(
  list: unknown,
  routes: Record<string, unknown> = {},
  onOpen: ((id: string) => void) | undefined = vi.fn(),
) {
  const api = mockApi({ "GET /workspaces/:ws/systems/merge-suggestions": list, ...routes });
  renderPage(<MergeSuggestionList wsId={WS} onOpen={onOpen} />);
  return { api, onOpen };
}

async function openMerge(routes: Record<string, unknown> = {}, list: unknown = suggestions) {
  const out = renderList(list, routes);
  await userEvent.click(await screen.findByRole("button", { name: "Merge…" }));
  return out;
}

const mergeButton = () => screen.getByRole("button", { name: /^Merge \d+ into/ });

describe("merge suggestions", () => {
  it("says it is looking for duplicates while they load", () => {
    renderList(() => new Promise(() => undefined));

    expect(screen.getByText("Looking for duplicates…")).toBeInTheDocument();
  });

  it("shows a failed search with Try again, which runs it again", async () => {
    const { api } = renderList(
      vi
        .fn()
        .mockReturnValueOnce(reply(500, { detail: "Database is down" }))
        .mockReturnValue(suggestions),
    );
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not look for duplicates");
    expect(error).toHaveTextContent("Database is down");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "Merge…" })).toBeInTheDocument();
    expect(api.called(listPath)).toHaveLength(2);
  });

  it("says when there are no likely duplicates", async () => {
    renderList([]);

    expect(await screen.findByText("No likely duplicates")).toBeInTheDocument();
    expect(screen.getByText(/share a name, resolve to one another, or appear together/)).toBeInTheDocument();
  });

  it("lists each likely pair with the reasons it was suggested", async () => {
    renderList(suggestions);

    const item = (await screen.findByRole("button", { name: "Merge…" })).closest("li")!;

    expect(item).toHaveTextContent(`${first.label}and${second.label}`);
    expect(within(item).getByText(nth(pair.reasons, 0))).toBeInTheDocument();
  });

  it("opens a system of a pair", async () => {
    const { onOpen } = renderList(suggestions);

    await userEvent.click(await screen.findByRole("button", { name: second.label }));

    expect(onOpen).toHaveBeenCalledWith(second.id);
  });

  it("stays put when a system is clicked where nothing can open one", async () => {
    renderList(suggestions, {}, undefined);

    await userEvent.click(await screen.findByRole("button", { name: first.label }));

    expect(screen.getByRole("button", { name: "Merge…" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("keeps the first system of a pair by default and merges the other into it", async () => {
    const { api } = await openMerge({ "POST /systems/:id/merge": {} });
    expect(screen.getByRole("radio", { name: new RegExp(`^${first.label}`) })).toBeChecked();
    expect(screen.getByRole("radio", { name: new RegExp(`^${second.label}`) })).not.toBeChecked();

    await userEvent.click(mergeButton());

    expect(await screen.findByText(`${second.label} merged into ${first.label}`)).toBeInTheDocument();
    expect(nth(api.called(`POST /systems/${first.id}/merge`), 0).body).toEqual({ system_ids: [second.id] });
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    await waitFor(() => expect(api.called(listPath)).toHaveLength(2));
  });

  it("keeps the system picked instead", async () => {
    const { api } = await openMerge({ "POST /systems/:id/merge": {} });

    await userEvent.click(screen.getByRole("radio", { name: new RegExp(`^${second.label}`) }));

    expect(mergeButton()).toHaveAccessibleName(`Merge 1 into ${second.label}`);
    expect(screen.getByRole("radio", { name: `${second.label} keep` })).toBeChecked();
    await userEvent.click(mergeButton());
    await waitFor(() => expect(api.called(`POST /systems/${second.id}/merge`)).toHaveLength(1));
    expect(nth(api.called(`POST /systems/${second.id}/merge`), 0).body).toEqual({ system_ids: [first.id] });
  });

  it("merges every other system of a larger group into the one kept", async () => {
    const third = systemNamed("198.51.100.23");
    const group = [{ ...pair, systems: [...pair.systems, { id: third.id, label: third.label, band: third.band }] }];
    const { api } = await openMerge({ "POST /systems/:id/merge": {} }, group);

    await userEvent.click(screen.getByRole("button", { name: `Merge 2 into ${first.label}` }));

    expect(await screen.findByText(`${second.label}, ${third.label} merged into ${first.label}`)).toBeInTheDocument();
    expect(nth(api.called(`POST /systems/${first.id}/merge`), 0).body).toEqual({ system_ids: [second.id, third.id] });
  });

  it("keeps the dialog open and says why when the merge fails", async () => {
    await openMerge({ "POST /systems/:id/merge": reply(409, { detail: "One of these systems was merged already" }) });

    await userEvent.click(mergeButton());

    expect(await screen.findByText("One of these systems was merged already")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "System to keep" })).toBeInTheDocument();
  });

  it("merges nothing on Cancel", async () => {
    const { api } = await openMerge();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});
