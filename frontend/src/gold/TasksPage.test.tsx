import { fmtTime } from "@shared/format";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { TasksPage } from "./TasksPage";
import { blocked, broken, contained, executor, gold, pending, recordedTasks, todoTask } from "./goldTestKit";
import type { ActionRequest, Me } from "@shared/types";

const todo = todoTask();
const failed: ActionRequest = {
  ...contained,
  id: `${contained.id}_failed`,
  status: "failed",
  outcome: "The Falcon sensor is offline; the host could not be contained",
};

function renderTasks(tasks: unknown, me: Me = gold) {
  const api = mockApi({ "GET /gold/tasks": tasks });
  renderPage(<TasksPage />, { me, path: "/tasks" });
  return api;
}

/** The task card that mentions `text`. */
async function cardWith(text: string) {
  await screen.findAllByRole("article");
  return screen.getAllByRole("article").find((a) => a.textContent.includes(text))!;
}

/** The value next to a label in a task's paper trail ("Approved by", "Why", …). */
function detail(card: HTMLElement, term: string) {
  return within(card).getByText(term, { selector: "dt" }).nextElementSibling;
}

async function openCompleted() {
  await userEvent.click(await screen.findByRole("tab", { name: /Completed/ }));
}

describe("Gold tasks: the list", () => {
  it("shows the loading state while the tasks load", () => {
    renderTasks(pending);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("loads again with Try again after a failed load", async () => {
    renderTasks(broken);
    await screen.findByTestId("load-error");
    const api = mockApi({ "GET /gold/tasks": [todo] });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "Mark executed" })).toBeInTheDocument();
    expect(api.called("GET /gold/tasks")).toHaveLength(1);
  });

  it("says nothing is waiting, and why tasks appear, when there are none", async () => {
    renderTasks([]);

    expect(await screen.findByText("No tasks waiting")).toBeInTheDocument();
    expect(screen.getByText("Approved requests for your groups appear here immediately.")).toBeInTheDocument();
  });

  it("says nothing is completed yet on an empty Completed tab", async () => {
    renderTasks([todo]);

    await openCompleted();

    expect(screen.getByText("Nothing completed yet")).toBeInTheDocument();
  });

  it("counts the tasks to do and the completed ones on their tabs", async () => {
    renderTasks([todo, ...recordedTasks]);

    await screen.findByRole("button", { name: "Mark executed" });

    expect(screen.getByRole("tab", { name: /To do/ })).toHaveTextContent("1");
    expect(screen.getByRole("tab", { name: /Completed/ })).toHaveTextContent(String(recordedTasks.length));
  });

  it("says 'your groups' when the user has no executor group", async () => {
    renderTasks([], { ...executor, executor_groups: [] });

    expect(await screen.findByText(/Approved action requests routed to your groups\./)).toBeInTheDocument();
  });

  it("names the executor groups the tasks are routed to", async () => {
    renderTasks([], executor);

    expect(await screen.findByText(/Approved action requests routed to netops\./)).toBeInTheDocument();
  });

  it("lists completed tasks newest first, each with its outcome", async () => {
    renderTasks(recordedTasks);

    await openCompleted();

    const listed = screen.getAllByRole("article");
    expect(listed).toHaveLength(recordedTasks.length);
    expect(nth(listed, 0)).toHaveTextContent(contained.outcome!);
    expect(nth(listed, 1)).toHaveTextContent(blocked.outcome!);
    expect(nth(listed, 0)).toHaveTextContent(`Executed by ${contained.executed_by_name}`);
  });

  it("shows a failed task as failed, with what happened", async () => {
    renderTasks([failed]);

    await openCompleted();

    const card = await cardWith(failed.outcome!);
    expect(card).toHaveTextContent(`Failed by ${failed.executed_by_name}`);
    expect(within(card).queryByText("Executed")).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Mark executed" })).not.toBeInTheDocument();
  });
});

describe("Gold tasks: a task card", () => {
  it("marks an urgent task to do as URGENT", async () => {
    renderTasks([todo]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText("URGENT")).toBeInTheDocument();
    expect(within(card).getByText("To do")).toBeInTheDocument();
    expect(within(card).getByText(todo.executor_group)).toBeInTheDocument();
  });

  it("does not mark an urgent task urgent once it is done (regression: the pill stayed on completed tasks)", async () => {
    renderTasks([{ ...failed, urgency: "urgent" }]);
    await openCompleted();

    const card = await cardWith(failed.outcome!);

    expect(within(card).queryByText("URGENT")).not.toBeInTheDocument();
    expect(card).not.toHaveClass("urgent");
  });

  it("does not mark a routine task as urgent", async () => {
    renderTasks([todoTask({ urgency: "routine" })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).queryByText("URGENT")).not.toBeInTheDocument();
  });

  it("shows the action with its platform", async () => {
    renderTasks([todo]);

    const card = await cardWith(todo.action_type!.label);

    expect(card).toHaveTextContent(`${todo.action_type!.label} · ${todo.action_type!.platform}`);
  });

  it("says 'Action' when the task's action type is gone", async () => {
    renderTasks([todoTask({ action_type: null })]);

    const card = await cardWith(todo.target);

    expect(within(card).getByText("Action")).toBeInTheDocument();
  });

  it.each([
    ["red", "attacker system"],
    ["blue", "our system"],
    ["grey", "outside system"],
  ] as const)("describes a %s target system as an %s", async (band, words) => {
    renderTasks([todoTask({ target_system: { ...blocked.target_system!, band, role: "" } })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText(words)).toBeInTheDocument();
  });

  it("shows the target system's role and every identifier to act on", async () => {
    renderTasks([todoTask({ target: contained.target, target_system: contained.target_system })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText(`our system · ${contained.target_system!.role}`)).toBeInTheDocument();
    const ids = within(card)
      .getAllByTitle("Identifier")
      .map((e) => e.textContent);
    expect(ids).toEqual(contained.target_system!.identifiers);
  });

  it("adds a typed target that differs from the system's name to the identifiers, once", async () => {
    const typed = nth(contained.target_system!.identifiers, 1);
    renderTasks([todoTask({ target: typed, target_system: contained.target_system })]);

    const card = await cardWith(todo.action_type!.label);

    const ids = within(card)
      .getAllByTitle("Identifier")
      .map((e) => e.textContent);
    expect(ids).toEqual([typed, contained.target_system!.label]);
  });

  it("shows the typed value when no system was chosen as the target", async () => {
    renderTasks([todoTask({ target: "198.51.100.23", target_system: null })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText("198.51.100.23")).toBeInTheDocument();
    expect(within(card).queryByLabelText("Identifiers")).not.toBeInTheDocument();
  });

  it("shows the requested scope when Management approved it as asked", async () => {
    renderTasks([todo]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText("Scope")).toBeInTheDocument();
    expect(within(card).getByText(todo.scope)).toBeInTheDocument();
  });

  it("highlights a scope narrowed by Management, in the organization's words, with the request struck out", async () => {
    const labelled: Me = {
      ...gold,
      org: { ...gold.org, labels: { ...gold.org.labels, management: "Exercise control" } },
    };
    renderTasks([todoTask({ scope: contained.scope, approved_scope: contained.approved_scope })], labelled);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText("Scope narrowed by Exercise control")).toBeInTheDocument();
    expect(within(card).getByText(contained.approved_scope!)).toBeInTheDocument();
    expect(within(card).getByText(contained.scope).tagName).toBe("S");
  });

  it("does not call an approved scope that only differs in spacing narrowed", async () => {
    renderTasks([todoTask({ approved_scope: `  ${todo.scope} ` })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText("Scope")).toBeInTheDocument();
    expect(within(card).queryByText(/Scope narrowed/)).not.toBeInTheDocument();
  });

  it("says the scope is not specified when the request gave none", async () => {
    renderTasks([todoTask({ scope: "", approved_scope: null })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).getByText("not specified")).toBeInTheDocument();
  });

  it("shows the authority the approval rests on", async () => {
    const authority = {
      kind: "customer" as const,
      by: "Sam Ortiz, CISO",
      via: "email",
      ref: "CHG-4471",
      at: todo.decided_at!,
    };
    renderTasks([{ ...todo, authority }]);

    const card = await cardWith(todo.action_type!.label);

    expect(detail(card, "Approved by")).toHaveTextContent(
      `with the customer's approval: Sam Ortiz, CISO, by email, ${fmtTime(todo.decided_at)} (CHG-4471)`,
    );
  });

  it("shows who approved and endorsed the task, with their notes and the Intel cell's name", async () => {
    renderTasks([todo]);

    const card = await cardWith(todo.action_type!.label);

    expect(detail(card, "Approved by")).toHaveTextContent(`${todo.decided_by_name}`);
    expect(detail(card, "Approved by")).toHaveTextContent(todo.decision_note!);
    expect(detail(card, "Endorsed by")).toHaveTextContent(`${todo.endorsed_by_name} (${gold.org.labels.intel_cell})`);
    expect(detail(card, "Endorsed by")).toHaveTextContent(todo.intel_note!);
    expect(detail(card, "Why")).toHaveTextContent(todo.justification);
  });

  it("leaves out the endorsement when the Intel cell did not endorse the task", async () => {
    renderTasks([todoTask({ endorsed_at: null, endorsed_by_name: null, intel_note: null })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).queryByText("Endorsed by")).not.toBeInTheDocument();
  });

  it("shows dashes for a missing approver and reason", async () => {
    renderTasks([todoTask({ decided_by_name: null, decision_note: null, justification: "" })]);

    const card = await cardWith(todo.action_type!.label);

    expect(detail(card, "Approved by")).toHaveTextContent(/^—/);
    expect(detail(card, "Why")).toHaveTextContent(/^—$/);
  });

  it("links to the investigation the task came from", async () => {
    renderTasks([todo]);

    const card = await cardWith(todo.action_type!.label);

    const link = within(card).getByRole("link", { name: new RegExp(`#${todo.investigation!.number} `) });
    expect(link).toHaveAttribute("href", `/b/${todo.investigation!.id}`);
    expect(link).toHaveTextContent(
      `${todo.workspace_name} · #${todo.investigation!.number} ${todo.investigation!.title}`,
    );
    expect(detail(card, "Investigation")).toHaveTextContent(`raised by ${todo.raised_by_name}`);
  });

  it("shows a dash instead of a link when the investigation is gone", async () => {
    renderTasks([todoTask({ investigation: null })]);

    const card = await cardWith(todo.action_type!.label);

    expect(within(card).queryByRole("link")).not.toBeInTheDocument();
    expect(detail(card, "Investigation")).toHaveTextContent(/^—raised by/);
  });
});

describe("Gold tasks: recording an outcome", () => {
  it("records an execution with the trimmed notes, says so, and reloads the tasks", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({ "GET /gold/tasks": [todo], "POST /gold/tasks/:id/executed": {} });
    renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    await user.click(await screen.findByRole("button", { name: "Mark executed" }));
    const dialog = screen.getByRole("dialog");

    await user.type(within(dialog).getByLabelText("Outcome notes"), "  Rule 4471 added on the perimeter firewall  ");
    await user.click(within(dialog).getByRole("button", { name: "Record execution" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /gold/tasks/${todo.id}/executed`)[0]?.body).toEqual({
      outcome: "Rule 4471 added on the perimeter firewall",
    });
    expect(screen.getByRole("status")).toHaveTextContent("Executed; the containment event is on the investigation");
    await waitFor(() => expect(api.called("GET /gold/tasks")).toHaveLength(2));
  });

  it.each([
    [
      "an action that cuts nothing off",
      blocked,
      {},
      "The map shows no system as contained: this action cuts none off.",
    ],
    ["an isolated system", contained, {}, `The map shows ${contained.target_system!.label} as contained.`],
    [
      "an isolated range",
      contained,
      { target: "10.4.1.0/24", target_system: null },
      "The map shows the systems known in 10.4.1.0/24 as contained.",
    ],
    [
      "an isolated name no system was picked for",
      contained,
      { target: "FS-01", target_system: null },
      "The map shows FS-01 as contained, if a system goes by that name.",
    ],
  ])("says before it is recorded what the map will show, for %s", async (_, done, over, words) => {
    renderTasks([{ ...done, status: "approved", ...over }]);

    await userEvent.click(await screen.findByRole("button", { name: "Mark executed" }));

    expect(screen.getByRole("dialog")).toHaveTextContent(words);
  });

  it("names the action and the target in the dialog's title", async () => {
    renderTasks([todo]);

    await userEvent.click(await screen.findByRole("button", { name: "Mark executed" }));

    expect(
      within(screen.getByRole("dialog")).getByRole("heading", {
        name: `Executed: ${todo.action_type!.label} on ${todo.target_system!.label}`,
      }),
    ).toBeInTheDocument();
  });

  it("names the typed target and a generic action in the title when neither is on record", async () => {
    renderTasks([todoTask({ action_type: null, target_system: null, target: "198.51.100.23" })]);

    await userEvent.click(await screen.findByRole("button", { name: "Mark failed" }));

    expect(
      within(screen.getByRole("dialog")).getByRole("heading", { name: "Failed: action on 198.51.100.23" }),
    ).toBeInTheDocument();
  });

  it("records an execution without notes", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({ "GET /gold/tasks": [todo], "POST /gold/tasks/:id/executed": {} });
    renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    await user.click(await screen.findByRole("button", { name: "Mark executed" }));

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record execution" }));

    await waitFor(() => expect(api.called(`POST /gold/tasks/${todo.id}/executed`)).toHaveLength(1));
    expect(api.called(`POST /gold/tasks/${todo.id}/executed`)[0]?.body).toEqual({ outcome: "" });
  });

  it("requires what happened before recording a failure; spaces alone are not enough", async () => {
    const user = userEvent.setup({ delay: null });
    renderTasks([todo]);
    await user.click(await screen.findByRole("button", { name: "Mark failed" }));
    const dialog = screen.getByRole("dialog");
    const record = within(dialog).getByRole("button", { name: "Record failure" });
    expect(record).toBeDisabled();

    await user.type(within(dialog).getByLabelText("What happened (required)"), "   ");

    expect(record).toBeDisabled();
  });

  it("records a failure with what happened, and says the team and approvers are told", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({ "GET /gold/tasks": [todo], "POST /gold/tasks/:id/failed": {} });
    renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    await user.click(await screen.findByRole("button", { name: "Mark failed" }));
    const dialog = screen.getByRole("dialog");

    await user.type(within(dialog).getByLabelText("What happened (required)"), "The firewall API refused the rule");
    await user.click(within(dialog).getByRole("button", { name: "Record failure" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /gold/tasks/${todo.id}/failed`)[0]?.body).toEqual({
      outcome: "The firewall API refused the rule",
    });
    expect(screen.getByRole("status")).toHaveTextContent("Recorded as failed; the team and approvers are notified");
  });

  it.each([
    [409, { detail: "This task is no longer approved" }, "This task is no longer approved"],
    [422, { detail: [{ loc: ["body", "outcome"], msg: "Outcome is too long" }] }, "Outcome is too long"],
  ])(
    "keeps the dialog open with the notes and shows the message when the server answers %i",
    async (status, body, message) => {
      const user = userEvent.setup({ delay: null });
      mockApi({ "GET /gold/tasks": [todo], "POST /gold/tasks/:id/failed": reply(status, body) });
      renderPage(<TasksPage />, { me: gold, path: "/tasks" });
      await user.click(await screen.findByRole("button", { name: "Mark failed" }));
      const dialog = screen.getByRole("dialog");
      await user.type(within(dialog).getByLabelText("What happened (required)"), "Sensor offline");

      await user.click(within(dialog).getByRole("button", { name: "Record failure" }));

      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(message));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(within(dialog).getByLabelText("What happened (required)")).toHaveValue("Sensor offline");
      expect(within(dialog).getByRole("button", { name: "Record failure" })).toBeEnabled();
    },
  );

  it("closes the dialog on Cancel without recording anything", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({ "GET /gold/tasks": [todo] });
    renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    await user.click(await screen.findByRole("button", { name: "Mark executed" }));

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
  });
});

describe("Gold tasks: recorded elsewhere", () => {
  it("regression: keeps the outcome dialog, with what was typed, when someone else in the group records it first", async () => {
    const user = userEvent.setup({ delay: null });
    let recorded = false;
    mockApi({
      "GET /gold/tasks": () =>
        recorded ? [{ ...todo, status: "executed", executed_by_name: "Ana Ruiz", outcome: "Blocked" }] : [todo],
    });
    const { client } = renderPage(<TasksPage />, { me: gold, path: "/tasks" });
    await user.click(await screen.findByRole("button", { name: "Mark executed" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Outcome notes"), "Rule 4411 on the edge firewall");

    recorded = true; // a colleague records it; a Gold message refreshes the list
    await client.invalidateQueries({ queryKey: ["gold"] });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Outcome notes")).toHaveValue("Rule 4411 on the edge firewall");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This task is no longer to do: Ana Ruiz recorded it as executed.",
    );
  });
});
