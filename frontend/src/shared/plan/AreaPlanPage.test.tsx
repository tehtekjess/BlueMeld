import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import type { Me, PlanTop, Team } from "@shared/types";
import { emitLive, mockApi, nth, renderPage, reply } from "../../test/render";
import meManagement from "../../test/fixtures/api/me-management.json";
import meIntel from "../../test/fixtures/api/me-intel-lead.json";
import teamsSample from "../../test/fixtures/api/teams.json";
import mgmtPlan from "../../test/fixtures/api/management-workspace-plan.json";
import mgmtRequirements from "../../test/fixtures/api/management-workspace-plan-requirements.json";
import intelPlan from "../../test/fixtures/api/intel-workspace-plan.json";
import intelRequirements from "../../test/fixtures/api/intel-workspace-plan-requirements.json";
import versions from "../../test/fixtures/api/workspace-plan-versions.json";
import coach from "../../test/fixtures/api/workspace-plan-coach.json";
import { deciderPlanList, hypothesis, plansWaiting, question, worked } from "../../test/planList";
import { AreaPlanPage } from "./AreaPlanPage";
import { waits } from "./hypotheses";
import { addButton, LIST, openMenu, pickAdd } from "./planTestKit";

const mara = meManagement as unknown as Me;
const ian = meIntel as unknown as Me;
const teams = teamsSample as Team[];
const blue1 = nth(teams, 0);
const blue2 = nth(teams, 1);
const top = mgmtPlan as unknown as PlanTop;
const PLAN = "/workspaces/:ws/plan";
const LAST_TEAM = "bluemeld.plan.ws";

/** The address the page is at. */
function Address() {
  const { pathname } = useLocation();
  return <p data-testid="address">{pathname}</p>;
}

interface Open {
  me?: Me;
  plan?: unknown;
  requirements?: unknown;
  routes?: Record<string, unknown>;
}

/** The area's two routes, `/plan` and `/plan/:wsId`, as Management's or the Intel console's. */
function openPlans(url: string, { me = mara, plan = mgmtPlan, requirements = mgmtRequirements, routes }: Open = {}) {
  const api = mockApi({
    "GET /teams": teams,
    "GET /plans/waiting": plansWaiting({ theory: [], hypotheses: [], questions: [] }),
    [`GET ${PLAN}`]: plan,
    [`GET ${PLAN}/requirements`]: requirements,
    [`GET ${PLAN}/list`]: deciderPlanList(),
    [`GET ${PLAN}/theory/versions`]: versions,
    ...routes,
  });
  const page = (
    <AreaPlanPage
      planKey={(ws) => ["area", "plan", ws]}
      listKey={["area", "requirements"]}
      waitingKey={["area", "plans", "waiting"]}
      boardPath={(id) => `/boards/${id}`}
    />
  );
  renderPage(
    <>
      <Routes>
        <Route path="/plan" element={page} />
        <Route path="/plan/:wsId" element={page} />
      </Routes>
      <Address />
    </>,
    { me, path: "/*", url },
  );
  return api;
}

const address = () => screen.getByTestId("address").textContent;
const heading = () => screen.getByRole("heading", { level: 1 });
const picker = () => screen.getByRole("combobox", { name: "Blue team" });
const loaded = () => screen.findByText(top.theory!.text, { selector: ".plan-theory-text" });
const theoryBlock = () => screen.getByRole("button", { name: "Working theory" }).closest("section")!;

describe("A team's plan in Management and the Intel console", () => {
  it("opens the first team's plan, says whose it is, and offers every team", async () => {
    const api = openPlans("/plan");

    await loaded();
    expect(address()).toBe(`/plan/${blue1.id}`);
    expect(api.called(`GET /workspaces/${blue1.id}/plan`)).toHaveLength(1);
    expect(heading()).toHaveTextContent(`Plan · ${blue1.name}`);
    expect(screen.getByText("What this blue team thinks is happening, and what it knows.")).toBeInTheDocument();
    expect(picker()).toHaveValue(blue1.id);
    expect(picker()).toHaveAttribute("title", blue1.name); // the whole name, when the picker cuts it
    expect(
      within(picker())
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([blue1.name, blue2.name]);
    // the plan as the team sees it: the working theory, what Management needs to know, what we know
    expect(await screen.findByRole("list", { name: "Requirements" })).toBeInTheDocument();
    const blocks = Array.from(document.querySelectorAll(".plan-block-title")).map((h) => h.textContent);
    expect(blocks).toEqual(["Working theory", "What Management needs to know", "What we know"]);
  });

  it("leads someone of the Intel cell to their own questions", async () => {
    const own = question({ owner: { id: ian.user.id, name: ian.user.name } });
    openPlans(`/plan/${blue1.id}`, {
      me: ian,
      routes: { [`GET ${PLAN}/list`]: deciderPlanList({ questions: [own] }) },
    });

    expect(await screen.findByRole("link", { name: "1 of your questions is still open" })).toBeInTheDocument();
  });

  it.each([
    { what: "its working theory", waiting: { theory: [blue2.id], hypotheses: [], questions: [] } },
    { what: "a hypothesis", waiting: { theory: [], hypotheses: [blue2.id], questions: [] } },
    { what: "a question", waiting: { theory: [], hypotheses: [], questions: [blue2.id] } },
    { what: "each of them", waiting: { theory: [blue2.id], hypotheses: [blue2.id], questions: [blue2.id] } },
  ])("marks a team once when a change to $what waits for a decision", async ({ waiting }) => {
    openPlans(`/plan/${blue1.id}`, { routes: { "GET /plans/waiting": waiting } });
    await loaded();

    await waitFor(() =>
      expect(
        within(picker())
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual([blue1.name, `${blue2.name} · change waiting`]),
    );
  });

  it("opens the team whose plan this browser opened last", async () => {
    localStorage.setItem(LAST_TEAM, blue2.id);
    const api = openPlans("/plan");

    await loaded();
    expect(address()).toBe(`/plan/${blue2.id}`);
    expect(picker()).toHaveValue(blue2.id);
    expect(api.called(`GET /workspaces/${blue1.id}/plan`)).toHaveLength(0);
  });

  it.each([
    { case: "the team opened last is gone", stored: "ws_gone" },
    { case: "the browser blocks storage", stored: null },
  ])("opens the first team's plan when $case", async ({ stored }) => {
    if (stored) localStorage.setItem(LAST_TEAM, stored);
    else
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new DOMException("Blocked", "SecurityError");
      });
    openPlans("/plan");

    await loaded();
    expect(address()).toBe(`/plan/${blue1.id}`);
  });

  it.each([
    { who: "Management", me: mara, plan: mgmtPlan, requirements: mgmtRequirements, add: "Add a requirement" },
    { who: "the Intel cell", me: ian, plan: intelPlan, requirements: intelRequirements, add: "Suggest a requirement" },
  ])("lets $who decide on the working theory, and add or suggest a requirement", async (c) => {
    openPlans(`/plan/${blue1.id}`, c);

    await loaded();
    expect(within(theoryBlock()).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(theoryBlock()).getByRole("button", { name: "Decline" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: c.add })).toBeEnabled();
  });

  it.each([
    { who: "Management", me: mara, plan: mgmtPlan, requirements: mgmtRequirements },
    { who: "the Intel cell", me: ian, plan: intelPlan, requirements: intelRequirements },
  ])("shows $who the team's hypotheses under the top of its plan, to add to and decide", async (c) => {
    openPlans(`/plan/${blue1.id}`, c);

    await loaded();
    expect(await screen.findByRole("heading", { level: 2, name: LIST })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Working theory",
      "What Management needs to know",
      "What we know",
      "Tactics",
      LIST,
    ]);
    expect(addButton()).toHaveClass("btn-primary");
    const list = within(screen.getByRole("region", { name: LIST }));
    const { hypotheses, questions } = deciderPlanList();
    const waiting = [...hypotheses, ...questions].filter(waits);
    expect(list.getAllByRole("button", { name: "Approve" })).toHaveLength(waiting.length);
  });

  it("leaves a hypothesis being written with its own team", async () => {
    openPlans(`/plan/${blue1.id}`);
    await loaded();
    await screen.findByRole("button", { name: "Add to the plan" });
    await pickAdd("Add a hypothesis");
    expect(screen.getByRole("dialog", { name: "Add a hypothesis" })).toBeInTheDocument();

    await userEvent.selectOptions(picker(), blue2.id);

    await waitFor(() => expect(address()).toBe(`/plan/${blue2.id}`));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Add to the plan" })).toBeInTheDocument();
  });

  it("opens another team's plan from the picker, afresh, and remembers it", async () => {
    const api = openPlans(`/plan/${blue1.id}`);
    await loaded();
    await userEvent.click(within(theoryBlock()).getByRole("button", { name: "Change" }));
    expect(screen.getByRole("textbox", { name: "Working theory" })).toBeInTheDocument();

    await userEvent.selectOptions(picker(), blue2.id);

    await waitFor(() => expect(address()).toBe(`/plan/${blue2.id}`));
    await waitFor(() => expect(api.called(`GET /workspaces/${blue2.id}/plan`)).toHaveLength(1));
    expect(api.called(`GET /workspaces/${blue2.id}/plan/requirements`)).toHaveLength(1);
    await loaded();
    // the editor opened on the first team's plan stays with it
    expect(screen.queryByRole("textbox", { name: "Working theory" })).not.toBeInTheDocument();
    expect(heading()).toHaveTextContent(`Plan · ${blue2.name}`);
    expect(localStorage.getItem(LAST_TEAM)).toBe(blue2.id);
  });

  it("leaves an editor with its own team, also on going back to a team whose plan is loaded", async () => {
    openPlans(`/plan/${blue1.id}`);
    await loaded();
    await userEvent.selectOptions(picker(), blue2.id);
    await waitFor(() => expect(address()).toBe(`/plan/${blue2.id}`));
    await loaded();
    await userEvent.click(within(theoryBlock()).getByRole("button", { name: "Change" }));
    expect(screen.getByRole("textbox", { name: "Working theory" })).toBeInTheDocument();

    await userEvent.selectOptions(picker(), blue1.id);

    await waitFor(() => expect(address()).toBe(`/plan/${blue1.id}`));
    expect(heading()).toHaveTextContent(`Plan · ${blue1.name}`);
    expect(screen.queryByRole("textbox", { name: "Working theory" })).not.toBeInTheDocument();
  });

  it("reaches the team picker first by keyboard", async () => {
    openPlans(`/plan/${blue1.id}`);
    await loaded();

    await userEvent.tab();

    expect(picker()).toHaveFocus();
  });

  it("offers the coach beside Add, and opens it on the team whose plan it is (SPEC 5)", async () => {
    const api = openPlans(`/plan/${blue2.id}`, { routes: { [`GET ${PLAN}/coach`]: { ...coach, runs: [] } } });
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Coach" }));

    expect(await screen.findByRole("dialog", { name: "Coach" })).toBeInTheDocument();
    expect(api.called(`GET /workspaces/${blue2.id}/plan/coach`)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Coach" }).closest(".page-head")).toContainElement(addButton());
  });

  it("shows no picker when the incident has one team", async () => {
    openPlans("/plan", { routes: { "GET /teams": [blue1] } });

    await loaded();
    expect(address()).toBe(`/plan/${blue1.id}`);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(heading()).toHaveTextContent(`Plan · ${blue1.name}`);
  });

  it("says there are no teams yet, in the organization's words", async () => {
    const api = openPlans("/plan", { routes: { "GET /teams": [] } });

    expect(await screen.findByText("No blue teams yet")).toBeInTheDocument();
    expect(
      screen.getByText(/Each blue team has a plan\. It appears here once the admin adds one\./),
    ).toBeInTheDocument();
    expect(address()).toBe("/plan");
    expect(screen.queryByRole("button", { name: "Add to the plan" })).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.startsWith("/workspaces/"))).toEqual([]);
  });

  it("says a team that isn't in the incident has no plan here, and opens another", async () => {
    openPlans("/plan/ws_gone");

    expect(await screen.findByText("Plan not found")).toBeInTheDocument();
    expect(screen.getByText("Choose a blue team to open its plan.")).toBeInTheDocument();
    expect(picker()).toHaveValue("");
    expect(within(picker()).getByRole("option", { name: "Choose a blue team" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Open another blue team's plan" }));

    await loaded();
    expect(address()).toBe(`/plan/${blue1.id}`);
  });

  it("says why the teams didn't load, and tries again", async () => {
    let down = true;
    openPlans("/plan", {
      routes: { "GET /teams": () => (down ? reply(500, { detail: "The server stopped." }) : teams) },
    });

    expect(await screen.findByText("Could not load the blue teams")).toBeInTheDocument();
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await loaded();
    expect(address()).toBe(`/plan/${blue1.id}`);
  });

  it("reads what the plan lists again every half minute, as no message tells of a report drafted", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = openPlans(`/plan/${blue1.id}`);
      await loaded();
      const reads = () => api.called(`GET /workspaces/${blue1.id}/plan/list`).length;
      const before = reads();

      await vi.advanceTimersByTimeAsync(30_500);

      await waitFor(() => expect(reads()).toBe(before + 1));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("The investigations on a team's plan, in another area", () => {
  it("lead where the area shows them, and nobody starts one from there", async () => {
    const h = hypothesis();
    const q = question({
      text: "Any others?",
      hypothesis_id: h.id,
      investigations: [worked({ id: "inv_w", number: 8 })],
    });
    openPlans(`/plan/${blue1.id}`, {
      routes: { [`GET ${PLAN}/list`]: deciderPlanList({ hypotheses: [h], questions: [q], links: true }) },
    });

    const link = await screen.findByRole("link", { name: /^#8 / });
    expect(link).toHaveAttribute("href", "/boards/inv_w");
    expect(await openMenu("Any others?")).not.toContain("Start an investigation");
  });

  it.each([
    { what: "a TTP report on one that works a question", type: "ttp", reads: 2 },
    { what: "one closing", type: "status", reads: 2 },
    { what: "its title", type: "board", reads: 2 },
    { what: "a card on it", type: "card", reads: 1 },
  ])("after $what, read the plan $reads time(s) in all, without waiting for the next reading", async (m) => {
    const q = question({ investigations: [worked({ id: "inv_w" }), worked({ id: "inv_c", status: "closed" })] });
    const api = openPlans(`/plan/${blue1.id}`, {
      routes: { [`GET ${PLAN}/list`]: deciderPlanList({ questions: [q] }) },
    });
    await screen.findByRole("heading", { name: LIST });

    await waitFor(() => emitLive("inv:inv_w", m.type));
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(api.called(`GET /workspaces/${blue1.id}/plan/list`)).toHaveLength(m.reads);
    expect(() => emitLive("inv:inv_c")).toThrow("No open live stream"); // one that is closed isn't followed
  });
});
