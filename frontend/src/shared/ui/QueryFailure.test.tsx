import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { failOnce, mockApi, renderPage, reply } from "../../test/render";
import workspaceSample from "../../test/fixtures/api/workspaces.json";
import { api } from "../api";
import type { Workspace } from "../types";
import { QueryFailure } from "./QueryFailure";

const workspaces = workspaceSample as unknown as Workspace[];
const route = "GET /workspaces";
const pending = () => new Promise<never>(() => undefined);

/** A search box that works without the workspaces, with their failure under it. */
function Picker(): ReactElement {
  const q = useQuery({ queryKey: ["workspaces"], queryFn: () => api.get<Workspace[]>("/workspaces") });
  return (
    <div>
      <input aria-label="Workspace" />
      <QueryFailure query={q} errorTitle="Could not load the workspaces" />
      {q.data && <p>{q.data.length} to pick from</p>}
    </div>
  );
}

describe("QueryFailure", () => {
  it("shows nothing while the query loads", () => {
    mockApi({ [route]: pending });

    renderPage(<Picker />);

    expect(screen.getByRole("textbox", { name: "Workspace" })).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("shows the load error with its title and reason beside the control when the query fails", async () => {
    mockApi({ [route]: reply(500, { detail: "Database unavailable" }) });

    renderPage(<Picker />);

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the workspaces");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.getByRole("textbox", { name: "Workspace" })).toBeInTheDocument();
  });

  it("loads again on Try again, and then shows nothing", async () => {
    const calls = mockApi({ [route]: failOnce(workspaces) });
    renderPage(<Picker />);
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(`${workspaces.length} to pick from`)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(calls.called(route)).toHaveLength(2);
  });
});
