import { afterEach, describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { FakeEventSource } from "../test/setup";
import { mockApi, nth, renderPage } from "../test/render";
import { IntelApp } from "./IntelApp";
import overview from "../test/fixtures/api/intel-overview.json";
import queueSample from "../test/fixtures/api/intel-queue.json";
import questions from "../test/fixtures/api/intel-questions.json";
import actionRequests from "../test/fixtures/api/management-action-requests.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import teamsSample from "../test/fixtures/api/teams.json";
import intelPlanSample from "../test/fixtures/api/intel-workspace-plan.json";
import intelRequirements from "../test/fixtures/api/intel-workspace-plan-requirements.json";
import { RECORDED } from "../test/investigationPlan";
import { deciderPlanList, plansWaiting } from "../test/planList";
import type { IntelTTPRow, Me, PlanTop, Team } from "@shared/types";

const me = meIntelLead as unknown as Me;
const queue = queueSample as unknown as IntelTTPRow[];
const withIntel = queue.filter((t) => t.status === "submitted" || t.status === "intel_review");
/** A report with the Intel cell that is on hold: the Queue's count leaves it out. */
const held: IntelTTPRow = { ...withIntel[0]!, id: `${withIntel[0]!.id}_held`, held: true };
const raised = actionRequests.slice(0, 2);
const teams = teamsSample as Team[];
const intelPlan = intelPlanSample as unknown as PlanTop;

function renderIntel(url = "/", routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /intel/overview": overview,
    "GET /intel/queue": [...queue, held],
    "GET /intel/action-requests": raised,
    "GET /intel/questions": questions,
    ...routes,
  });
  renderPage(<IntelApp />, { me, path: "/*", url });
  return api;
}

const nav = () => screen.getByRole("navigation", { name: "Main" });
const link = (name: RegExp) => within(nav()).getByRole("link", { name });

afterEach(() => {
  FakeEventSource.instances.length = 0;
});

describe("Intel console: navigation", () => {
  it("lists the pages in order, in the organization's words", () => {
    renderIntel();

    expect(
      within(nav())
        .getAllByRole("link")
        .map((a) => a.textContent.replace(/\d+$/, "")),
    ).toEqual([
      "Overview",
      "Plans",
      "Queue",
      me.org.labels.investigations,
      "Actors",
      "IOCs",
      "Overlaps",
      "COP",
      "Versions",
      "Actions",
      "Requirements",
      "Questions",
      me.org.labels.bulletins,
      "Libraries",
    ]);
  });

  it("counts the reports waiting for the cell (not held), the raised requests and the open questions", async () => {
    const api = renderIntel();

    await waitFor(() => expect(link(/^Queue/)).toHaveTextContent(new RegExp(`^Queue${withIntel.length}$`)));
    await waitFor(() => expect(link(/^Actions/)).toHaveTextContent(new RegExp(`^Actions${raised.length}$`)));
    await waitFor(() => expect(link(/^Questions/)).toHaveTextContent(new RegExp(`^Questions${questions.length}$`)));
    expect(api.called("GET /intel/action-requests").map((c) => c.query.get("status"))).toContain("raised");
    expect(api.calls.find((c) => c.path === "/intel/questions")?.query.toString()).toBe("status=open&for_kind=intel");
  });

  it("hides a count of zero", async () => {
    const api = renderIntel("/", { "GET /intel/action-requests": [], "GET /intel/questions": [] });
    await waitFor(() => expect(api.called("GET /intel/questions")).not.toHaveLength(0));
    await waitFor(() => expect(link(/^Queue/)).toHaveTextContent(/\d$/));

    expect(link(/^Actions/)).toHaveTextContent(/^Actions$/);
    expect(link(/^Questions/)).toHaveTextContent(/^Questions$/);
  });

  it("sends an unknown path to the Overview", async () => {
    renderIntel("/nowhere");

    await waitFor(() => expect(link(/^Overview/)).toHaveAttribute("aria-current", "page"));
  });
});

describe("Intel console: live updates", () => {
  it("refetches the nav counts on an intel message", async () => {
    const api = renderIntel();
    await waitFor(() => expect(link(/^Queue/)).toHaveTextContent(/\d$/));
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("intel"));
    const before = api.called("GET /intel/queue").length;

    act(() => FakeEventSource.instances.at(-1)!.emit("message", { topic: "intel", type: "ttp_report" }));

    await waitFor(() => expect(api.called("GET /intel/queue").length).toBeGreaterThan(before));
  });
});

describe("Intel console: a team's plan", () => {
  it("counts on Plans the teams whose working theory has a change waiting", async () => {
    const waiting = plansWaiting();
    renderIntel("/", { "GET /plans/waiting": waiting });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(new RegExp(`^Plans${waiting.theory.length}$`)));
  });

  it("counts a team once on Plans, whatever waits on its plan, and however much", async () => {
    renderIntel("/", {
      "GET /plans/waiting": { theory: ["ws_a", "ws_b"], hypotheses: ["ws_b", "ws_c"], questions: ["ws_b", "ws_d"] },
    });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans4$/));
  });

  it.each([
    { what: "a hypothesis", waiting: { theory: [], hypotheses: ["ws_a"], questions: [] } },
    { what: "a question", waiting: { theory: [], hypotheses: [], questions: ["ws_a"] } },
  ])("counts a team on Plans when only $what waits", async ({ waiting }) => {
    renderIntel("/", { "GET /plans/waiting": waiting });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans1$/));
  });

  it("shows no count on Plans once nothing waits", async () => {
    let waiting = { theory: ["ws_a"], hypotheses: [] as string[], questions: ["ws_a"] };
    const api = renderIntel("/", { "GET /plans/waiting": () => waiting });
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans1$/));
    waiting = { theory: [], hypotheses: [], questions: [] };
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("intel"));
    act(() => FakeEventSource.instances.at(-1)!.emit("message", { topic: "intel", type: "plan" }));
    await waitFor(() => expect(api.called("GET /plans/waiting")).toHaveLength(2));
    await waitFor(() => expect(link(/^Plans/)).toHaveTextContent(/^Plans$/));
  });

  it("opens Plans on the first team's plan, and reloads it when the plan or the requirements change", async () => {
    const team = nth(teams, 0);
    const api = renderIntel("/plan", {
      "GET /teams": teams,
      "GET /workspaces/:ws/plan": intelPlan,
      "GET /workspaces/:ws/plan/requirements": intelRequirements,
      "GET /workspaces/:ws/plan/list": deciderPlanList(),
    });
    await screen.findByText(intelPlan.theory!.text, { selector: ".plan-theory-text" });
    expect(link(/^Plans/)).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("intel"));
    const plan = `GET /workspaces/${team.id}/plan`;
    const requirements = `GET /workspaces/${team.id}/plan/requirements`;
    await waitFor(() => expect(api.called(requirements)).toHaveLength(1));
    const before = api.called(plan).length;

    act(() =>
      FakeEventSource.instances.at(-1)!.emit("message", { topic: "intel", type: "plan", workspace_id: team.id }),
    );
    await waitFor(() => expect(api.called(plan).length).toBeGreaterThan(before));
    await waitFor(() => expect(api.called(`${plan}/list`).length).toBeGreaterThan(1)); // and its hypotheses
    act(() => FakeEventSource.instances.at(-1)!.emit("message", { topic: "intel", type: "requirements" }));
    await waitFor(() => expect(api.called(requirements).length).toBeGreaterThan(1));
  });

  it("opens the investigation plan of a question on a team's plan, and reloads it when the plan changes", async () => {
    const team = nth(teams, 0);
    const { question } = RECORDED.intel;
    const api = renderIntel(`/plan/${team.id}/${question.id}`, {
      "GET /teams": teams,
      "GET /workspaces/:ws/plan/questions/:pq/rows": RECORDED.intel,
      "GET /workspaces/:ws/plan/requirements": intelRequirements,
    });

    expect(await screen.findByRole("heading", { level: 1, name: question.text })).toBeInTheDocument();
    expect(link(/^Plans/)).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: `Plan · ${team.name}` })).toHaveAttribute(
      "href",
      `/plan/${team.id}#${question.id}`,
    );
    const rows = `GET /workspaces/${team.id}/plan/questions/${question.id}/rows`;
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toContain("intel"));
    const before = api.called(rows).length;
    act(() =>
      FakeEventSource.instances.at(-1)!.emit("message", { topic: "intel", type: "plan", workspace_id: team.id }),
    );
    await waitFor(() => expect(api.called(rows).length).toBeGreaterThan(before));
  });

  it("says when the team of a question's investigation plan isn't in the incident", async () => {
    renderIntel("/plan/ws_gone/pqn_1", { "GET /teams": teams });

    expect(await screen.findByText("Plan not found")).toBeInTheDocument();
  });
});
