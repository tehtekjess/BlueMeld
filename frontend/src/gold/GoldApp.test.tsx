import { afterEach, describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { FakeEventSource } from "../test/setup";
import { mockApi, renderPage } from "../test/render";
import { GoldApp } from "./GoldApp";
import { executor, gold, question, recordedTasks, todoTask } from "./goldTestKit";
import type { AssistanceRequest, Me } from "@shared/types";

const answered: AssistanceRequest = { ...question, id: `${question.id}_answered`, status: "answered" };
const secondOpen: AssistanceRequest = { ...question, id: `${question.id}_second` };
const toDo = [todoTask(), todoTask({ id: `${todoTask().id}_second` })];

function renderGold(me: Me, url = "/") {
  const api = mockApi({
    "GET /gold/assistance": [question, secondOpen, answered],
    "GET /gold/tasks": [...toDo, ...recordedTasks],
  });
  renderPage(<GoldApp />, { me, path: "/*", url });
  return api;
}

const nav = () => screen.getByRole("navigation", { name: "Main" });

afterEach(() => {
  FakeEventSource.instances.length = 0;
});

describe("Gold area: navigation", () => {
  it("offers the Gold role Assistance and Tasks, counting open questions and tasks to do", async () => {
    renderGold(gold);

    await waitFor(() => expect(within(nav()).getByRole("link", { name: /^Assistance/ })).toHaveTextContent("2"));
    expect(within(nav()).getByRole("link", { name: /^Tasks/ })).toHaveTextContent(String(toDo.length));
    expect(await screen.findByRole("heading", { name: "Assistance" })).toBeInTheDocument();
  });

  it("hides Assistance from an executor without the Gold role, and opens Tasks in its place", async () => {
    const api = renderGold(executor);

    expect(await screen.findByRole("heading", { name: "Tasks" })).toBeInTheDocument();
    expect(within(nav()).queryByRole("link", { name: /^Assistance/ })).not.toBeInTheDocument();
    expect(api.called("GET /gold/assistance")).toEqual([]);
  });

  it("sends an unknown path to Assistance", async () => {
    renderGold(gold, "/nowhere");

    expect(await screen.findByRole("heading", { name: "Assistance" })).toBeInTheDocument();
  });

  it("sends an unknown path on to Tasks for an executor without the Gold role", async () => {
    renderGold(executor, "/nowhere");

    expect(await screen.findByRole("heading", { name: "Tasks" })).toBeInTheDocument();
  });
});

describe("Gold area: live updates", () => {
  it("listens to the gold topic and refetches the queue and the tasks on a message", async () => {
    const api = renderGold(gold);
    await screen.findByRole("heading", { name: "Assistance" });
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("gold"));
    const stream = FakeEventSource.instances.at(-1)!;
    const loads = (key: string) => api.called(key).length;
    const before = { assistance: loads("GET /gold/assistance"), tasks: loads("GET /gold/tasks") };

    act(() => stream.emit("message", { topic: "gold", type: "assistance" }));

    await waitFor(() => expect(loads("GET /gold/assistance")).toBeGreaterThan(before.assistance));
    await waitFor(() => expect(loads("GET /gold/tasks")).toBeGreaterThan(before.tasks));
  });
});
