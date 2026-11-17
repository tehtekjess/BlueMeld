import { describe, expect, it } from "vitest";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { failOnce, mockApi, nth, renderPage, reply } from "../../test/render";
import workspaceSample from "../../test/fixtures/api/workspaces.json";
import { api } from "../api";
import type { Workspace } from "../types";
import { Empty } from "./Empty";
import { QueryState } from "./QueryState";
import { QueryView } from "./QueryView";

const workspaces = workspaceSample as unknown as Workspace[];
const first = nth(workspaces, 0);
const route = "GET /workspaces";
const pending = () => new Promise<never>(() => undefined);

function useWorkspaceList() {
  return useQuery({ queryKey: ["workspaces"], queryFn: () => api.get<Workspace[]>("/workspaces") });
}

/** The workspaces as a list, with an empty state unless `noEmpty`. */
function WorkspaceList({ noEmpty = false }: { noEmpty?: boolean }): ReactElement {
  return (
    <QueryView
      query={useWorkspaceList()}
      errorTitle="Could not load the workspaces"
      loadingLabel="Loading the workspaces…"
      empty={noEmpty ? undefined : <Empty title="No workspaces yet" />}
    >
      {(rows) => (
        <ul aria-label="Workspaces">
          {rows.map((w) => (
            <li key={w.id}>{w.name}</li>
          ))}
          {!rows.length && <li>none</li>}
        </ul>
      )}
    </QueryView>
  );
}

/** The workspaces, counted as empty when there are fewer than two. */
function TwoOrMore(): ReactElement {
  return (
    <QueryView
      query={useWorkspaceList()}
      errorTitle="Could not load the workspaces"
      empty={<Empty title="Too few" />}
      isEmpty={(rows) => rows.length < 2}
    >
      {(rows) => <p>{rows.length} workspaces</p>}
    </QueryView>
  );
}

/** A header that renders before the data, with the query's state under it. */
function WithHeader(): ReactElement {
  const q = useWorkspaceList();
  return (
    <section>
      <h2>Workspaces</h2>
      <QueryState query={q} errorTitle="Could not load the workspaces" />
      {q.data && <p>{q.data.length} loaded</p>}
    </section>
  );
}

describe("QueryView", () => {
  it("shows Loading while the query loads", () => {
    mockApi({ [route]: pending });

    renderPage(<WorkspaceList />);

    expect(screen.getByText("Loading the workspaces…")).toBeInTheDocument();
  });

  it("renders the data once it loads", async () => {
    mockApi({ [route]: workspaces });

    renderPage(<WorkspaceList />);

    const list = await screen.findByRole("list", { name: "Workspaces" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(workspaces.length);
    expect(list).toHaveTextContent(first.name);
  });

  it("shows the load error with its title and reason, not the empty state, when the query fails", async () => {
    mockApi({ [route]: reply(500, { detail: "Database unavailable" }) });

    renderPage(<WorkspaceList />);

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the workspaces");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("No workspaces yet")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading the workspaces…")).not.toBeInTheDocument();
  });

  it("loads again on Try again, and shows the data when it succeeds", async () => {
    const calls = mockApi({ [route]: failOnce(workspaces) });
    renderPage(<WorkspaceList />);
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(first.name)).toBeInTheDocument();
    expect(calls.called(route)).toHaveLength(2);
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("keeps the load error when Try again fails too", async () => {
    const calls = mockApi({ [route]: reply(500, { detail: "Still down" }) });
    renderPage(<WorkspaceList />);
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => calls.called(route)).toHaveLength(2);
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Still down");
  });

  it("shows the empty state for an empty list", async () => {
    mockApi({ [route]: [] });

    renderPage(<WorkspaceList />);

    expect(await screen.findByText("No workspaces yet")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("gives the empty list to its children when it has no empty state", async () => {
    mockApi({ [route]: [] });

    renderPage(<WorkspaceList noEmpty />);

    expect(await screen.findByText("none")).toBeInTheDocument();
  });

  it.each([
    [1, "Too few"],
    [2, "2 workspaces"],
  ])("uses the given test of emptiness (%i rows)", async (count, shown) => {
    mockApi({ [route]: workspaces.slice(0, count) });

    renderPage(<TwoOrMore />);

    expect(await screen.findByText(shown)).toBeInTheDocument();
  });

  it("keeps showing the data it had when a refetch fails", async () => {
    let answer: unknown = workspaces;
    mockApi({ [route]: () => answer });
    const { client } = renderPage(<WorkspaceList />);
    await screen.findByText(first.name);
    answer = reply(500, { detail: "Database unavailable" });

    await act(() => client.refetchQueries({ queryKey: ["workspaces"] }));

    expect(screen.getByText(first.name)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });
});

describe("QueryState", () => {
  it("shows Loading under content that renders before the data", () => {
    mockApi({ [route]: pending });

    renderPage(<WithHeader />);

    expect(screen.getByRole("heading", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows the load error, with Try again reloading", async () => {
    mockApi({ [route]: failOnce(workspaces) });
    renderPage(<WithHeader />);
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(`${workspaces.length} loaded`)).toBeInTheDocument();
  });

  it("shows nothing once the data is there", async () => {
    mockApi({ [route]: workspaces });

    renderPage(<WithHeader />);

    expect(await screen.findByText(`${workspaces.length} loaded`)).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });
});
