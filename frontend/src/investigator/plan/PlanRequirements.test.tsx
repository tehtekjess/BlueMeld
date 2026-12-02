import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me, PlanRequirement, PlanRequirements } from "@shared/types";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import plan from "../../test/fixtures/api/workspace-plan.json";
import teamView from "../../test/fixtures/api/workspace-plan-requirements.json";
import mgmtView from "../../test/fixtures/api/management-workspace-plan-requirements.json";
import { TeamPlanPage } from "./TeamPlanPage";

const me = meInvestigator as unknown as Me;
const team = nth(me.workspaces, 0);
const hunterView = teamView as unknown as PlanRequirements;
const deciderView = mgmtView as unknown as PlanRequirements;
const [, teamAnswered] = hunterView.requirements as [PlanRequirement, PlanRequirement, ...PlanRequirement[]];
const suggestion = nth(hunterView.suggestions, 0);
const REQS = "/workspaces/:ws/plan/requirements";

function openPlan(view: PlanRequirements = hunterView, routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /workspaces/:ws/plan": plan,
    [`GET ${REQS}`]: view,
    ...routes,
  });
  renderPage(<TeamPlanPage />, { me, path: "/w/:wsId/plan", url: `/w/${team.id}/plan` });
  return api;
}

/** The requirements block, once loaded. */
async function requirementsBlock(): Promise<HTMLElement> {
  return (await screen.findByRole("list", { name: "Requirements" })).closest("section")!;
}

/** A suggestion that Lee, the reader, made. */
const own = { ...suggestion, by: { id: me.user.id, name: me.user.name } };

describe("A team's plan, its requirements", () => {
  it("lists each requirement in order with where it stands for the team, and the suggestions waiting", async () => {
    openPlan();

    const block = await requirementsBlock();
    expect(within(block).getByText("4 requirements · 3 answered · 1 waiting for approval")).toBeInTheDocument();
    const row = within(block).getByText(teamAnswered.text).closest("li")!;
    expect(within(row).getByText("Answered")).toBeInTheDocument();
    expect(within(row).getByText(`Answered for ${team.name} · Medium confidence`)).toBeInTheDocument();
    const waiting = within(block).getByRole("list", { name: "Suggested requirements" });
    expect(within(waiting).getByText(suggestion.text)).toBeInTheDocument();
    expect(within(waiting).getByText(/^Suggested by Lee Park, /)).toBeInTheDocument();
  });

  it("opens a requirement to why it matters, the team's answer and the incident's", async () => {
    openPlan();

    await userEvent.click(within(await requirementsBlock()).getByRole("button", { name: /Is the actor still active/ }));

    const dialog = screen.getByRole("dialog", { name: "Requirement 2" });
    expect(within(dialog).getByText(teamAnswered.why)).toBeInTheDocument();
    expect(within(dialog).getByText(teamAnswered.team_answer!.text)).toBeInTheDocument();
    expect(within(dialog).getByText("Not answered yet.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Answer for/ })).not.toBeInTheDocument();
  });

  it("lets a hunter suggest a requirement, saying Management approves it", async () => {
    const api = openPlan(hunterView, { "POST /requirements": { ...teamAnswered, status: "suggested" } });

    await userEvent.click(within(await requirementsBlock()).getByRole("button", { name: "Suggest a requirement" }));
    await userEvent.type(screen.getByRole("textbox", { name: "What needs to be known" }), "Is the VPN affected?");
    await userEvent.click(screen.getByRole("button", { name: "Send for approval" }));

    await waitFor(() =>
      expect(api.called("POST /requirements")[0]?.body).toEqual({ text: "Is the VPN affected?", why: "" }),
    );
    expect(await screen.findByText("Requirement sent for approval")).toBeInTheDocument();
  });

  it("gives a hunter no buttons on someone else's suggestion, and Withdraw on their own", async () => {
    const other = { ...suggestion, id: "req_other", text: "Is the VPN affected?" };
    const api = openPlan(
      { ...hunterView, suggestions: [own, other] },
      { "POST /requirements/:id/withdraw": { ok: true } },
    );

    const waiting = await screen.findByRole("list", { name: "Suggested requirements" });
    const [mine, theirs] = within(waiting).getAllByRole("listitem") as [HTMLElement, HTMLElement];
    expect(within(theirs).getAllByRole("button")).toHaveLength(1); // the line itself, which opens it
    expect(within(mine).getByText(/^Suggested by you, /)).toBeInTheDocument();
    await userEvent.click(within(mine).getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(api.called(`POST /requirements/${own.id}/withdraw`)).toHaveLength(1));
    expect(await screen.findByText("Your suggestion withdrawn")).toBeInTheDocument();
  });

  it("lets Management approve a suggestion from the plan, or open it and decline it", async () => {
    const api = openPlan(deciderView, {
      "POST /requirements/:id/approve": { ...teamAnswered, id: suggestion.id },
      "POST /requirements/:id/decline": { ok: true },
    });

    const waiting = await screen.findByRole("list", { name: "Suggested requirements" });
    expect(within(await requirementsBlock()).getByRole("button", { name: "Add a requirement" })).toBeInTheDocument();
    await userEvent.click(within(waiting).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(api.called(`POST /requirements/${suggestion.id}/approve`)).toHaveLength(1));

    await userEvent.click(within(waiting).getByRole("button", { name: /Did the actor reach the backup server/ }));
    const dialog = screen.getByRole("dialog", { name: "Suggested requirement" });
    expect(within(dialog).getByText(suggestion.why)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(api.called(`POST /requirements/${suggestion.id}/decline`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("lets someone who answers write the team's answer, starting from it", async () => {
    const api = openPlan(deciderView, { "POST /requirements/:id/answer": { ok: true } });

    await userEvent.click(within(await requirementsBlock()).getByRole("button", { name: /Is the actor still active/ }));
    await userEvent.click(screen.getByRole("button", { name: `Change the answer for ${team.name}` }));
    const dialog = screen.getByRole("dialog", { name: `Change the answer for ${team.name}` });
    expect(within(dialog).queryByRole("combobox", { name: "For" })).not.toBeInTheDocument();
    const box = within(dialog).getByRole("textbox", { name: "Answer" });
    expect(box).toHaveValue(teamAnswered.team_answer!.text);
    await userEvent.clear(box);
    await userEvent.type(box, "Quiet since Tuesday.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save the answer" }));

    await waitFor(() =>
      expect(api.called(`POST /requirements/${teamAnswered.id}/answer`)[0]?.body).toEqual({
        text: "Quiet since Tuesday.",
        confidence: "medium",
        workspace_id: team.id,
      }),
    );
  });

  it("shows the first seven requirements, and all of them on request", async () => {
    const many = Array.from({ length: 9 }, (_, n) => ({ ...teamAnswered, id: `req_${n}`, text: `Requirement ${n}?` }));
    openPlan({ ...hunterView, requirements: many, suggestions: [] });

    const list = await screen.findByRole("list", { name: "Requirements" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(7);
    await userEvent.click(screen.getByRole("button", { name: "Show all 9" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(9);
  });

  it("can't add a twenty-first requirement", async () => {
    const twenty = Array.from({ length: 20 }, (_, n) => ({ ...teamAnswered, id: `req_${n}`, text: `R ${n}?` }));
    openPlan({ ...deciderView, requirements: twenty });

    const add = within(await requirementsBlock()).getByRole("button", { name: "Add a requirement" });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute("title", "Keep to 20 requirements: close one first");
  });

  it("says who sets the requirements when there are none", async () => {
    openPlan({ ...hunterView, requirements: [], suggestions: [] });

    expect(
      await screen.findByText("No requirements yet. Management sets them; anyone can suggest one."),
    ).toBeInTheDocument();
  });

  it("says when the requirements can't be loaded", async () => {
    openPlan(hunterView, { [`GET ${REQS}`]: reply(500, { detail: "The server could not answer." }) });

    expect(await screen.findByText("Could not load the requirements")).toBeInTheDocument();
  });
});
