import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { makeMe, mockApi, nth, renderPage, reply } from "../test/render";
import { TasksPage } from "./TasksPage";
import { AssistancePage } from "./AssistancePage";
import { ThreadPage } from "./ThreadPage";
import { BoardPage } from "./BoardPage";
import tasks from "../test/fixtures/api/gold-tasks-all.json";
import meGold from "../test/fixtures/api/me-gold.json";
import board from "../test/fixtures/api/investigation.json";
import cards from "../test/fixtures/api/investigation-cards.json";
import events from "../test/fixtures/api/investigation-events.json";
import type { ActionRequest, Me } from "@shared/types";

const gold = meGold as unknown as Me;
// a network engineer: an executor group, no Gold role, no workspace
const executor = makeMe({
  org_roles: [],
  roles: [],
  workspaces: [],
  executor_groups: ["netops"],
  apps: ["gold"],
  org: gold.org,
});
const done = nth(tasks as unknown as ActionRequest[], 0);
const task: ActionRequest = {
  ...done,
  status: "approved",
  executor_group: "netops",
  executed_at: null,
  executed_by_name: null,
  outcome: null,
  investigation: { ...done.investigation!, id: board.investigation.id },
};
const broken = reply(500, { detail: "Internal Server Error" });

describe("Gold tasks", () => {
  it("lists recorded outcomes under Completed", async () => {
    mockApi({ "GET /gold/tasks": tasks });
    renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    await waitFor(() => expect(screen.getByRole("tab", { name: /Completed/ })).toHaveTextContent(String(tasks.length)));
    expect(screen.getByText("No tasks waiting")).toBeInTheDocument();
  });

  it("shows a load error instead of 'No tasks waiting' when the tasks fail to load (regression)", async () => {
    mockApi({ "GET /gold/tasks": broken });
    renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load your tasks");
    expect(screen.queryByText("No tasks waiting")).not.toBeInTheDocument();
  });
});

describe("Gold assistance", () => {
  it("shows a load error instead of 'No open questions' when the queue fails to load (regression)", async () => {
    mockApi({ "GET /gold/assistance": broken });
    renderPage(<AssistancePage />, { me: gold, path: "/" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the questions");
    expect(screen.queryByText("No open questions")).not.toBeInTheDocument();
  });

  it("says 'Question not found' to someone the queue is refused to", async () => {
    mockApi({ "GET /gold/assistance": reply(403, { detail: "Gold team only" }) });
    renderPage(<ThreadPage />, { me: executor, path: "/assistance/:id", url: "/assistance/asr_x" });
    expect(await screen.findByText("Question not found")).toBeInTheDocument();
  });
});

describe("Gold board", () => {
  it("opens the board behind a task for an executor without the Gold role, without asking for the assistance queue", async () => {
    const api = mockApi({
      "GET /investigations/:id": board,
      "GET /investigations/:id/cards": cards,
      "GET /investigations/:id/events": events,
      "GET /gold/tasks": [task],
    });
    renderPage(<BoardPage />, { me: executor, path: "/b/:id", url: `/b/${board.investigation.id}` });
    expect(await screen.findByRole("heading", { name: board.investigation.title })).toBeInTheDocument();
    expect(await screen.findByText(/Task:/)).toBeInTheDocument();
    expect(api.called("GET /gold/assistance")).toEqual([]);
  });

  it("says 'not readable' on 404 and shows a load error otherwise", async () => {
    mockApi({
      "GET /investigations/:id": reply(404, { detail: "Investigation not found" }),
      "GET /investigations/:id/cards": [],
      "GET /investigations/:id/events": [],
      "GET /gold/tasks": [],
    });
    const first = renderPage(<BoardPage />, { me: executor, path: "/b/:id", url: "/b/inv_x" });
    expect(await screen.findByText("This investigation is not readable")).toBeInTheDocument();
    first.unmount();
    mockApi({
      "GET /investigations/:id": broken,
      "GET /investigations/:id/cards": [],
      "GET /investigations/:id/events": [],
      "GET /gold/tasks": [],
    });
    renderPage(<BoardPage />, { me: executor, path: "/b/:id", url: "/b/inv_x" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this investigation");
  });
});
