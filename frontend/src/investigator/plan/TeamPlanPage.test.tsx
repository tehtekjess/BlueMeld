import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me, PlanTop } from "@shared/types";
import { latestToast, mockApi, nth, renderPage, reply } from "../../test/render";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import plan from "../../test/fixtures/api/workspace-plan.json";
import mgmtPlan from "../../test/fixtures/api/management-workspace-plan.json";
import versions from "../../test/fixtures/api/workspace-plan-versions.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import coach from "../../test/fixtures/api/workspace-plan-coach.json";
import { held } from "../../test/held";
import board from "../../test/fixtures/api/investigation.json";
import { emptyPlanList, hypothesis, planList, question, QUINN, underRequirement, worked } from "../../test/planList";
import { addButton, LIST, pick, pickAdd } from "@shared/plan/planTestKit";
import { TeamPlanPage } from "./TeamPlanPage";

/** Someone on the team other than Lee, who made the suggestions the recordings hold. */
const me = { ...meInvestigator, user: { ...meInvestigator.user, ...QUINN } } as unknown as Me;
const wsId = nth(me.workspaces, 0).id;
const top = plan as unknown as PlanTop;
const PLAN = "/workspaces/:ws/plan";

function openPlan(routes: Record<string, unknown> = {}) {
  const api = mockApi({
    [`GET ${PLAN}`]: top,
    [`GET ${PLAN}/requirements`]: requirements,
    [`GET ${PLAN}/list`]: planList(),
    [`GET ${PLAN}/theory/versions`]: versions,
    ...routes,
  });
  renderPage(<TeamPlanPage />, { me, path: "/w/:wsId/plan", url: `/w/${wsId}/plan` });
  return api;
}

/** The page once the plan has loaded: the current working theory, word for word (the waiting change starts the
 * same way). */
async function loaded(): Promise<void> {
  await screen.findByText(top.theory!.text, { selector: ".plan-theory-text" });
}

function block(name: string): HTMLElement {
  return screen.getByRole("button", { name }).closest("section")!;
}

describe("Starting an investigation from the plan", () => {
  const h = hypothesis({ text: "The actor keeps a way in" });
  const q = question({ id: "pqn_q", text: "Any others?", hypothesis_id: h.id });

  it("opens the dialog filled in from the question, and goes to the one created", async () => {
    const api = openPlan({
      [`GET ${PLAN}/list`]: planList({ hypotheses: [h], questions: [q] }),
      "POST /workspaces/:ws/investigations/deconflict": [],
      "POST /workspaces/:ws/investigations": board,
    });
    await screen.findByRole("heading", { name: LIST });

    await pick("Any others?", "Start an investigation");
    const dialog = within(screen.getByRole("dialog", { name: "New investigation" }));
    expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("Any others?");
    expect(dialog.getByRole("textbox", { name: "Hypothesis" })).toHaveValue("The actor keeps a way in");
    await userEvent.click(dialog.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(api.called(`POST /workspaces/${wsId}/investigations`)).toHaveLength(1));
    expect(nth(api.called(`POST /workspaces/${wsId}/investigations`), 0).body).toMatchObject({
      title: "Any others?",
      origin: "hypothesis",
      hypothesis: "The actor keeps a way in",
      plan_question_id: "pqn_q",
    });
  });

  it("starts one for a question under a requirement with no hypothesis", async () => {
    const asked = question({ text: "And then?", ...underRequirement(1) });
    openPlan({
      [`GET ${PLAN}/list`]: planList({ hypotheses: [h], questions: [asked] }),
      "POST /workspaces/:ws/investigations/deconflict": [],
    });
    await screen.findByRole("heading", { name: LIST });

    await pick("And then?", "Start an investigation");

    const dialog = within(screen.getByRole("dialog", { name: "New investigation" }));
    expect(dialog.getByRole("tab", { name: "From an observation" })).toHaveAttribute("aria-selected", "true");
    expect(dialog.queryByRole("textbox", { name: "Hypothesis" })).not.toBeInTheDocument();
  });

  it("leads to each investigation on the team's pages", async () => {
    const worker = worked({ id: "inv_w", number: 8, title: "Scheduled task" });
    openPlan({
      [`GET ${PLAN}/list`]: planList({ hypotheses: [h], questions: [{ ...q, investigations: [worker] }] }),
    });

    expect(await screen.findByRole("link", { name: "#8 Scheduled task" })).toHaveAttribute(
      "href",
      `/w/${wsId}/i/inv_w`,
    );
  });

  it("says that a question which tests an assumption is in progress, as the list does", async () => {
    const tested = top.assumptions.find((a) => a.question)!.question!;
    openPlan({
      [`GET ${PLAN}/list`]: planList({
        hypotheses: [h],
        questions: [{ ...q, id: tested.id, text: tested.text, investigations: [worked()] }],
      }),
    });

    const link = await screen.findByRole("link", { name: tested.text });
    await waitFor(() => expect(link.closest(".plan-know-test")).toHaveTextContent("· In progress"));
  });
});

describe("A team's plan, its top", () => {
  it("leads to the reader's own questions, when there are any left to answer", async () => {
    const [first, ...rest] = planList().questions;
    const own = { ...first!, ...question(), owner: QUINN };
    openPlan({ [`GET ${PLAN}/list`]: planList({ questions: [own, ...rest] }) });

    expect(await screen.findByRole("link", { name: "1 of your questions is still open" })).toBeInTheDocument();
  });

  it("offers the coach in the page's heading, and opens it (SPEC 5)", async () => {
    openPlan({ [`GET ${PLAN}/coach`]: coach });
    await loaded();

    const coachButton = screen.getByRole("button", { name: "Coach" });
    expect(coachButton.closest(".page-head")).toContainElement(
      await screen.findByRole("button", { name: /the plan$/ }),
    );
    await userEvent.click(coachButton);

    expect(await screen.findByRole("dialog", { name: "Coach" })).toHaveTextContent("Review again");
  });

  it("shows the working theory, the change waiting for approval, and what the team knows", async () => {
    openPlan();

    await loaded();
    const theory = block("Working theory");
    expect(within(theory).getByText("Waiting for approval")).toBeInTheDocument();
    expect(within(theory).getByText(/Suggested by Lee Park/)).toBeInTheDocument();
    expect(within(theory).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument(); // a hunter doesn't decide
    expect(within(theory).getByRole("button", { name: "2 earlier versions" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Facts" })).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Show all 6" })).toBeInTheDocument();
    expect(within(block("What we know")).getByText("Ruled out")).toBeInTheDocument();
    // what Management needs to know sits between the working theory and what we know, one line each
    const reqs = within(await screen.findByRole("list", { name: "Requirements" })).getAllByRole("listitem");
    expect(reqs).toHaveLength(requirements.requirements.length);
    const blocks = Array.from(document.querySelectorAll(".plan-block-title")).map((h) => h.textContent);
    expect(blocks).toEqual(["Working theory", "What Management needs to know", "What we know"]);
  });

  it("suggests a change to the working theory as someone who doesn't decide, and says it waits", async () => {
    const api = openPlan({ [`PUT ${PLAN}/theory`]: { ...top.suggestion, id: "pth_new" } });
    await loaded();

    await userEvent.click(within(block("Working theory")).getByRole("button", { name: "Suggest a change" }));
    const box = screen.getByRole("textbox", { name: "Working theory" });
    expect(box).toHaveValue(top.theory!.text);
    expect(screen.getByRole("button", { name: "Send for approval" })).toBeDisabled(); // nothing changed yet
    expect(screen.getByText("Change the words to send them.")).toBeInTheDocument();
    await userEvent.type(box, " And more.");
    await userEvent.click(screen.getByRole("button", { name: "Send for approval" }));

    await waitFor(() => expect(api.called(`PUT /workspaces/${wsId}/plan/theory`)).toHaveLength(1));
    expect(nth(api.called(`PUT /workspaces/${wsId}/plan/theory`), 0).body).toEqual({
      text: `${top.theory!.text} And more.`,
    });
    expect(latestToast()).toHaveTextContent("Sent for approval");
    expect(screen.queryByRole("textbox", { name: "Working theory" })).not.toBeInTheDocument();
  });

  it("keeps the words and says why when a suggestion is refused", async () => {
    openPlan({ [`PUT ${PLAN}/theory`]: reply(409, { detail: "Lee Park's change is waiting for approval." }) });
    await loaded();

    await userEvent.click(within(block("Working theory")).getByRole("button", { name: "Suggest a change" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Working theory" }), " Mine.");
    await userEvent.click(screen.getByRole("button", { name: "Send for approval" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Lee Park's change is waiting for approval."));
    expect(screen.getByRole("textbox", { name: "Working theory" })).toHaveValue(`${top.theory!.text} Mine.`);
  });

  it("lets someone who decides approve the waiting change", async () => {
    const api = openPlan({ [`GET ${PLAN}`]: mgmtPlan, [`POST ${PLAN}/theory/suggestion/approve`]: top.suggestion });
    await loaded();

    await userEvent.click(within(block("Working theory")).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(api.called(`POST /workspaces/${wsId}/plan/theory/suggestion/approve`)).toHaveLength(1));
    expect(latestToast()).toHaveTextContent("Change approved");
    expect(within(block("Working theory")).getByRole("button", { name: "Change" })).toBeInTheDocument();
  });

  it("lists the working theory's versions, newest first", async () => {
    openPlan();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "2 earlier versions" }));

    const dialog = screen.getByRole("dialog", { name: "Versions of the working theory" });
    const rows = within(await within(dialog).findByRole("list", { name: "Versions, newest first" })).getAllByRole(
      "listitem",
    );
    expect(rows).toHaveLength(3);
    expect(within(nth(rows, 0)).getByText("Current")).toBeInTheDocument();
  });

  it("adds a fact typed in its box, and empties the box", async () => {
    const api = openPlan({ [`POST ${PLAN}/known`]: nth(top.facts, 0) });
    await loaded();

    const box = screen.getByRole("textbox", { name: "Add a fact" });
    await userEvent.type(box, "FS-02 holds the payroll share.{Enter}");

    await waitFor(() => expect(api.called(`POST /workspaces/${wsId}/plan/known`)).toHaveLength(1));
    expect(nth(api.called(`POST /workspaces/${wsId}/plan/known`), 0).body).toEqual({
      kind: "fact",
      text: "FS-02 holds the payroll share.",
      source: "",
    });
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("rules an assumption out from its menu", async () => {
    const assumption = nth(top.assumptions, 1); // The backups were not touched.
    const api = openPlan({ [`PATCH ${PLAN}/known/:id`]: assumption });
    await loaded();

    const row = screen.getByText(assumption.text).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("button", { name: "Rule it out" }));

    await waitFor(() => expect(api.called(`PATCH /workspaces/${wsId}/plan/known/${assumption.id}`)).toHaveLength(1));
    expect(nth(api.called(`PATCH /workspaces/${wsId}/plan/known/${assumption.id}`), 0).body).toEqual({
      ruled_out: true,
    });
  });

  it("removes a fact only once it is confirmed", async () => {
    const fact = nth(top.facts, 0);
    const api = openPlan({ [`DELETE ${PLAN}/known/:id`]: { ok: true } });
    await loaded();

    const row = screen.getByText(fact.text).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "More actions" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove…" }));
    expect(api.called(`DELETE /workspaces/${wsId}/plan/known/${fact.id}`)).toHaveLength(0);
    await userEvent.click(
      within(screen.getByRole("dialog", { name: "Remove this fact?" })).getByRole("button", { name: "Remove" }),
    );

    await waitFor(() => expect(api.called(`DELETE /workspaces/${wsId}/plan/known/${fact.id}`)).toHaveLength(1));
  });

  it("edits a fact's words and source in place", async () => {
    const fact = nth(top.facts, 1); // a fact with no source
    const api = openPlan({ [`PATCH ${PLAN}/known/:id`]: fact });
    await loaded();

    const row = screen.getByText(fact.text).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Add one" }));
    expect(screen.getByRole("textbox", { name: "Source" })).toHaveFocus();
    await userEvent.type(screen.getByRole("textbox", { name: "Source" }), "Sysmon on WKS-HR-02");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.called(`PATCH /workspaces/${wsId}/plan/known/${fact.id}`)).toHaveLength(1));
    expect(nth(api.called(`PATCH /workspaces/${wsId}/plan/known/${fact.id}`), 0).body).toEqual({
      text: fact.text,
      source: "Sysmon on WKS-HR-02",
    });
  });

  it("starts an empty plan with what to write first", async () => {
    openPlan({ [`GET ${PLAN}`]: { ...top, theory: null, suggestion: null, earlier: 0, facts: [], assumptions: [] } });

    expect(await screen.findByText(/^No working theory yet\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suggest a working theory" })).toBeInTheDocument();
    expect(screen.getByText(/No facts yet/)).toBeInTheDocument();
    expect(screen.getByText(/No assumptions yet/)).toBeInTheDocument();
  });

  it("marks what a waiting change adds to the working theory", async () => {
    openPlan();
    await loaded();

    const change = document.querySelector<HTMLElement>(".plan-suggestion-text")!;
    // folded, it shows the changed passage after "…", not the theory's own opening
    expect(change.textContent).toMatch(/^… /);
    expect(change.textContent).not.toContain(top.theory!.text.slice(0, 40));
    expect(change.querySelector("ins")?.textContent).toMatch(/Kerberoasting from WKS-FIN-03/);
    expect(change.querySelector("del")).toBeNull(); // it only adds
    expect(within(block("Working theory")).getByText(/adds \d+ words/)).toBeInTheDocument();

    await userEvent.click(within(block("Working theory")).getAllByRole("button", { name: "Show more" }).at(-1)!);
    expect(change.textContent).toBe(top.suggestion!.text);
  });

  it("lets whoever suggested a change withdraw it, or open it to write it again", async () => {
    const mine = { ...top, suggestion: { ...top.suggestion!, by: { id: me.user.id, name: me.user.name } } };
    const api = openPlan({ [`GET ${PLAN}`]: mine, [`POST ${PLAN}/theory/suggestion/withdraw`]: { ok: true } });
    await loaded();

    expect(within(block("Working theory")).getByText(/Suggested by you/)).toBeInTheDocument();
    await userEvent.click(within(block("Working theory")).getByRole("button", { name: "Suggest a change" }));
    expect(screen.getByRole("textbox", { name: "Working theory" })).toHaveValue(top.suggestion!.text);
    expect(screen.getByText(/^This replaces your change that is waiting for approval\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(block("Working theory")).getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(api.called(`POST /workspaces/${wsId}/plan/theory/suggestion/withdraw`)).toHaveLength(1));
    expect(latestToast()).toHaveTextContent("Your change withdrawn");
  });

  it("lists the assumptions ruled out after those still standing", async () => {
    openPlan();
    await loaded();

    const rows = within(screen.getByRole("list", { name: "Assumptions" })).getAllByRole("listitem");
    expect(rows.at(-1)).toHaveClass("ruled-out");
    expect(rows.slice(0, -1).some((r) => r.classList.contains("ruled-out"))).toBe(false);
  });

  it("marks a fact just added where it lands, at the top of its list", async () => {
    const added = { ...nth(top.facts, 0), id: "pkn_new", text: "FS-02 holds the payroll share." };
    let saved = false;
    openPlan({
      [`GET ${PLAN}`]: () => (saved ? { ...top, facts: [added, ...top.facts] } : top),
      [`POST ${PLAN}/known`]: () => {
        saved = true;
        return added;
      },
    });
    await loaded();

    await userEvent.type(screen.getByRole("textbox", { name: "Add a fact" }), "FS-02 holds the payroll share.{Enter}");

    const row = await within(screen.getByRole("list", { name: "Facts" })).findByText(added.text);
    expect(row.closest("li")).toHaveClass("fresh");
    expect(within(screen.getByRole("list", { name: "Facts" })).getAllByRole("listitem")[0]).toBe(row.closest("li"));
  });

  it("lists the team's hypotheses by tactic under its top, and lets a hunter suggest one", async () => {
    openPlan();

    await loaded();
    expect(await screen.findByRole("region", { name: "Tactics" })).toBeInTheDocument();
    const list = within(screen.getByRole("region", { name: LIST }));
    expect(list.getAllByRole("article")).toHaveLength(planList().hypotheses.length);
    expect(list.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    await pickAdd("Suggest a hypothesis");
    expect(screen.getByRole("dialog", { name: "Suggest a hypothesis" })).toBeInTheDocument();
  });

  it("has one primary button, also on a plan with nothing written on it", async () => {
    openPlan({
      [`GET ${PLAN}`]: { ...top, theory: null, suggestion: null, earlier: 0, facts: [], assumptions: [] },
      [`GET ${PLAN}/list`]: emptyPlanList(),
    });

    expect(await screen.findByText("No hypotheses yet")).toBeInTheDocument();
    expect(Array.from(document.querySelectorAll(".btn-primary"))).toEqual([addButton()]);
  });

  it("puts the hypotheses in once the top is in place, so that nothing is pushed down the page", async () => {
    const slow = held(top);
    openPlan({ [`GET ${PLAN}`]: slow.handler });

    await screen.findByRole("button", { name: "Suggest for the plan" }); // the list is there
    expect(screen.queryByRole("region", { name: LIST })).not.toBeInTheDocument();
    slow.release(0);
    await loaded();
    expect(await screen.findByRole("region", { name: LIST })).toBeInTheDocument();
  });

  it("still lists the hypotheses when the top can't be loaded", async () => {
    openPlan({ [`GET ${PLAN}`]: reply(500, { detail: "The server could not answer." }) });

    expect(await screen.findByText("Could not load the plan")).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: LIST })).toBeInTheDocument();
  });

  it("says when the plan can't be loaded, and tries again", async () => {
    openPlan({ [`GET ${PLAN}`]: reply(500, { detail: "The server could not answer." }) });

    expect(await screen.findByText("Could not load the plan")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
