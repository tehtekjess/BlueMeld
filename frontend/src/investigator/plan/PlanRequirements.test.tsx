import { describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me, PlanRequirement, PlanRequirements } from "@shared/types";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import plan from "../../test/fixtures/api/workspace-plan.json";
import teamView from "../../test/fixtures/api/workspace-plan-requirements.json";
import mgmtView from "../../test/fixtures/api/management-workspace-plan-requirements.json";
import {
  answered,
  deciderPlanList,
  hypothesis,
  planList,
  question,
  QUINN,
  requirementIds,
  underRequirement,
  worked,
} from "../../test/planList";
import { held } from "../../test/held";
import { TeamPlanPage } from "./TeamPlanPage";

/** Someone on the team other than Lee, who made the suggestions the recordings hold. */
const me = { ...meInvestigator, user: { ...meInvestigator.user, ...QUINN } } as unknown as Me;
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
    "GET /workspaces/:ws/plan/list": view.answers ? deciderPlanList() : planList(),
    ...routes,
  });
  const { client } = renderPage(<TeamPlanPage />, { me, path: "/w/:wsId/plan", url: `/w/${team.id}/plan` });
  /** Reload the requirements, as a live update does. */
  const reload = () => act(() => client.invalidateQueries());
  return { ...api, reload };
}

/** The requirements block, once loaded. */
async function requirementsBlock(): Promise<HTMLElement> {
  return (await screen.findByRole("list", { name: "Requirements" })).closest("section")!;
}

/** A suggestion that the reader made. */
const own = { ...suggestion, by: { id: me.user.id, name: me.user.name } };

describe("A team's plan, its requirements", () => {
  it("lists each requirement in order with where it stands for the team, and the suggestions waiting", async () => {
    openPlan(hunterView, { "GET /workspaces/:ws/plan/list": planList({ hypotheses: [] }) });

    const block = await requirementsBlock();
    const count = within(block).getByText("4 requirements · 3 answered · 1 suggested");
    // each part, and the dot after it, stays on one line when the heading wraps
    expect(count.textContent).toBe("4 requirements · 3 answered · 1 suggested");
    const row = within(block).getByText(teamAnswered.text).closest("li")!;
    expect(within(row).getByText("Answered")).toBeInTheDocument();
    expect(
      within(row).getByText(`Answered for ${team.name} · Medium confidence · Nothing on the plan for it yet`),
    ).toBeInTheDocument();
    const open = within(block).getByText("Which accounts and hosts are affected?").closest("li")!;
    expect(within(open).getByText("Open")).toBeInTheDocument();
    expect(within(open).getByText("Not answered yet · Nothing on the plan for it yet")).toBeInTheDocument();
    const waiting = within(block).getByRole("list", { name: "Suggested requirements" });
    expect(within(waiting).getByText(suggestion.text)).toBeInTheDocument();
    expect(within(waiting).getByText(/^Suggested by Lee Park, /)).toBeInTheDocument();
  });

  it("counts on each requirement's line what on the plan would help answer it, once the plan's list has loaded", async () => {
    const h = hypothesis({ requirement_ids: requirementIds(1) });
    const list = planList({
      hypotheses: [h, hypothesis({ requirement_ids: requirementIds(1) })],
      questions: [
        question({ hypothesis_id: h.id, ...answered() }),
        question({ hypothesis_id: h.id }),
        question(underRequirement(1)),
        question(underRequirement(2)),
      ],
    });
    const slow = held(list);
    openPlan(hunterView, { "GET /workspaces/:ws/plan/list": slow.handler });

    const block = await requirementsBlock();
    const line = (n: number) => within(block).getByText(`Requirement ${n}:`).closest("button")!;
    expect(line(1)).not.toHaveTextContent(/on the plan|hypothes/); // not known yet, so not said
    slow.release(0);
    await waitFor(() => expect(line(1)).toHaveTextContent(/· 2 hypotheses · 2 questions still open/));
    expect(line(2)).toHaveTextContent(/· 1 question still open/);
    expect(line(3)).toHaveTextContent(/· Nothing on the plan for it yet/);
  });

  it("counts the investigations that work a requirement's questions, and their TTP reports, in its line and its dialog", async () => {
    const h = hypothesis({ requirement_ids: requirementIds(1) });
    const both = worked({ ttp_reports: 2 });
    let questions = [
      question({ hypothesis_id: h.id, investigations: [both, worked({ ttp_reports: 1, status: "closed" })] }),
      question({ ...underRequirement(1), investigations: [both] }),
    ];
    const list = () => planList({ hypotheses: [h], questions });
    const { reload } = openPlan(hunterView, { "GET /workspaces/:ws/plan/list": list });
    const block = await requirementsBlock();
    const line = within(block).getByText("Requirement 1:").closest("button")!;

    const says = "2 questions still open · 2 investigations · 3 TTP reports";
    await waitFor(() => expect(line).toHaveTextContent(`· ${says}`));
    expect(line).not.toHaveTextContent("hypothesis"); // which is in its dialog, as the line is to stay short
    await userEvent.click(line);
    const dialog = within(screen.getByRole("dialog", { name: "Requirement 1" }));
    expect(dialog.getByText(`1 hypothesis · ${says}`)).toBeInTheDocument();

    // a TTP report is filed on one of them, and one is unlinked
    questions = [question({ hypothesis_id: h.id, investigations: [{ ...both, ttp_reports: 4 }] })];
    await reload();
    const now = "1 question still open · 1 investigation · 4 TTP reports";
    expect(await dialog.findByText(`1 hypothesis · ${now}`)).toBeInTheDocument();
    expect(line).toHaveTextContent(`· ${now}`);
  });

  it("says a requirement opened again needs a fresh answer, unless the team has its own", async () => {
    const reopened = { ...nth(hunterView.requirements, 0), status: "open" as const, team_answer: null };
    const own = { ...reopened, id: "req_own", text: "Own answer?", team_answer: teamAnswered.team_answer };
    openPlan({ ...hunterView, requirements: [reopened, own] });

    const block = await requirementsBlock();
    expect(within(block).getByText(reopened.text).closest("li")!).toHaveTextContent("Needs a fresh answer");
    const ownLine = within(block).getByText("Own answer?").closest("li")!;
    expect(within(ownLine).getByText("Answered", { selector: ".badge" })).toBeInTheDocument();
    expect(within(block).getByText("2 requirements · 1 answered · 1 suggested")).toBeInTheDocument();
  });

  it("puts the suggestions under their own heading, the first three and all of them on request", async () => {
    const five = Array.from({ length: 5 }, (_, n) => ({ ...suggestion, id: `req_s${n}`, text: `Suggestion ${n}?` }));
    openPlan({ ...hunterView, suggestions: five });

    const block = await requirementsBlock();
    expect(within(block).getByRole("heading", { name: "Waiting for approval (5)" })).toBeInTheDocument();
    const waiting = within(block).getByRole("list", { name: "Suggested requirements" });
    expect(within(waiting).getAllByRole("listitem")).toHaveLength(3);
    await userEvent.click(within(block).getByRole("button", { name: "Show all 5" }));
    expect(within(waiting).getAllByRole("listitem")).toHaveLength(5);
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

  it("says in a requirement's dialog where it stands for the team, and whose answer that rests on", async () => {
    openPlan();
    const block = await requirementsBlock();
    /** The words beside the badge in the dialog of the requirement whose line's name matches `line`. */
    async function standing(line: RegExp, n: number, badge: string): Promise<string | null> {
      await userEvent.click(within(block).getByRole("button", { name: line }));
      const dialog = screen.getByRole("dialog", { name: `Requirement ${n}` });
      const words = within(dialog).getByText(badge, { selector: ".plan-details-standing > .badge" }).parentElement!
        .textContent;
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      return words;
    }

    // answered for the incident, the team having none of its own (regression: it said "for Blue team 1")
    expect(await standing(/Is data leaving the network/, 1, "Answered")).toBe("Answered for the incident");
    // open for the incident, but answered by the team's own answer
    expect(await standing(/Is the actor still active/, 2, "Answered")).toBe(`Answered for ${team.name}`);
    expect(await standing(/Which accounts and hosts are affected/, 4, "Open")).toBe("Open");
  });

  it("keeps an open requirement up to date, and closes it once it leaves the list", async () => {
    let view = hunterView;
    const { reload } = openPlan(hunterView, { [`GET ${REQS}`]: () => view });
    await userEvent.click(within(await requirementsBlock()).getByRole("button", { name: /Is the actor still active/ }));
    const dialog = screen.getByRole("dialog", { name: "Requirement 2" });

    const fresh = { ...teamAnswered, team_answer: { ...teamAnswered.team_answer!, text: "Quiet since Tuesday." } };
    view = { ...hunterView, requirements: hunterView.requirements.map((r) => (r.id === fresh.id ? fresh : r)) };
    await reload();
    expect(await within(dialog).findByText("Quiet since Tuesday.")).toBeInTheDocument();

    view = { ...hunterView, requirements: hunterView.requirements.filter((r) => r.id !== fresh.id) };
    await reload();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("closes a suggestion once it is decided elsewhere", async () => {
    let view = hunterView;
    const { reload } = openPlan(hunterView, { [`GET ${REQS}`]: () => view });
    const waiting = await screen.findByRole("list", { name: "Suggested requirements" });
    await userEvent.click(within(waiting).getByRole("button", { name: /Did the actor reach the backup server/ }));
    expect(screen.getByRole("dialog", { name: "Suggested requirement" })).toBeInTheDocument();

    view = { ...hunterView, suggestions: [] };
    await reload();

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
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

  it("can't add or approve a twenty-first requirement, and says why", async () => {
    const twenty = Array.from({ length: 20 }, (_, n) => ({ ...teamAnswered, id: `req_${n}`, text: `R ${n}?` }));
    openPlan({ ...deciderView, requirements: twenty });

    const block = await requirementsBlock();
    const add = within(block).getByRole("button", { name: "Add a requirement" });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute("title", "The list is full at 20. Close a requirement to add or approve another.");
    expect(
      within(block).getByText("The list is full at 20. Close a requirement to add or approve another."),
    ).toBeInTheDocument();
    const approve = within(block).getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAttribute("title", "The list is full at 20. Close a requirement to add or approve another.");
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
