import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { Route, Routes, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api as http } from "@shared/api";
import type { Bulletin, Me } from "@shared/types";
import type { FakeEventSource } from "../test/setup";
import { DEFAULT_LABELS, makeMe, mockApi, nth, renderPage } from "../test/render";
import meInvestigator from "../test/fixtures/api/me-investigator.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import bulletins from "../test/fixtures/api/workspace-bulletins.json";
import releases from "../test/fixtures/api/workspace-cop-releases.json";
import systems from "../test/fixtures/api/workspace-systems.json";
import tactics from "../test/fixtures/api/tactics.json";
import techniques from "../test/fixtures/api/techniques.json";
import chart from "../test/fixtures/api/workspace-chart.json";
import actors from "../test/fixtures/api/threat-actors.json";
import { AttackPage } from "./AttackPage";
import { BulletinsPage } from "./BulletinsPage";
import { useBoardPlan } from "@shared/plan/linkData";
import { usePlanList } from "@shared/plan/listData";
import { useInvestigationPlan } from "@shared/plan/techData";
import { useTeamRequirements } from "@shared/requirements/data";
import { investigationPlan } from "../test/investigationPlan";
import { planList } from "../test/planList";
import { useTeamPlan } from "./plan/useTeamPlan";
import { qk, useSystems } from "./data";
import { WorkspaceLayout } from "./WorkspaceLayout";

// The demo investigator (one team, the organization's own labels), and the same person on both
// recorded teams.
const demo = meInvestigator as Me;
const [first, second] = [nth(workspaces, 0), nth(workspaces, 1)];
const twoTeams: Me = {
  ...demo,
  workspaces: [
    { ...first, roles: ["lead"] },
    { ...second, roles: ["investigator"] },
  ],
};
const me = makeMe();
const bulletin = nth(bulletins, 0);

/** An outlet page that reads the bulletins, so a test knows when the layout has them too. */
function BulletinsProbe() {
  const { wsId = "" } = useParams();
  const q = useQuery({
    queryKey: qk.bulletins(wsId),
    queryFn: () => http.get<Bulletin[]>(`/workspaces/${wsId}/bulletins`),
  });
  return <p>{q.data ? `Bulletins page of ${wsId}: ${q.data.length}` : "Bulletins page"}</p>;
}

/** Stands in for a team's plan, naming the team. */
function PlanProbe() {
  const { wsId = "" } = useParams();
  return <p>Plan of {wsId}</p>;
}

/** An outlet page with something typed into it, and a link to the same page of the other team. */
function DraftProbe() {
  const { wsId = "" } = useParams();
  const nav = useNavigate();
  const [text, setText] = useState("");
  return (
    <>
      <input aria-label={`Draft in ${wsId}`} value={text} onChange={(e) => setText(e.target.value)} />
      <button onClick={() => void nav(`/w/${second.id}/draft`)}>The other team's page</button>
    </>
  );
}

/** An outlet page that reads a question's investigation plan. */
function InvestigationPlanProbe() {
  const { pqId = "" } = useParams();
  const q = useInvestigationPlan(useTeamPlan(), pqId);
  return <p>{q.data?.rows.length === 0 ? "No technical questions" : "Loading"}</p>;
}

/** An outlet page that shows the workspace's systems. */
function SystemsProbe() {
  const { wsId = "" } = useParams();
  const q = useSystems(wsId);
  return <p>{q.data ? `${q.data.length} systems` : "No systems yet"}</p>;
}

/** An outlet page that reads what a team's plan lists, with its counts of TTP reports. */
function PlanListProbe() {
  const { wsId = "" } = useParams();
  const q = usePlanList(qk.plan(wsId), wsId);
  return <p>{q.data ? "The plan's list" : "No list yet"}</p>;
}

/** An outlet page that reads the questions on the plan that a board serves, as the board's page does. */
function BoardPlanProbe() {
  const { wsId = "" } = useParams();
  const q = useBoardPlan(qk.plan(wsId), "inv_1");
  return <p>{q.data ? "The board's questions" : "No questions yet"}</p>;
}

/** An outlet page that reads the requirements, as the board list's short list does. */
function RequirementsProbe() {
  const q = useTeamRequirements(qk.requirements);
  return <p>{q.data ? `${q.data.length} requirements` : "No requirements yet"}</p>;
}

function layout(who: Me, url: string, routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /workspaces/:ws/bulletins": bulletins,
    "GET /workspaces/:ws/cop/releases": releases,
    "GET /workspaces/:ws/systems": systems,
    "GET /tactics": tactics,
    "GET /techniques": techniques,
    "GET /workspaces/:ws/chart": chart,
    "GET /threat-actors": actors,
    "GET /requirements": [],
    ...routes,
  });
  renderPage(
    <Routes>
      <Route path="w/:wsId" element={<WorkspaceLayout />}>
        <Route index element={<BulletinsProbe />} />
        <Route path="plan" element={<PlanProbe />} />
        <Route path="environment" element={<SystemsProbe />} />
        <Route path="draft" element={<DraftProbe />} />
        <Route path="bulletins" element={<BulletinsPage />} />
        <Route path="attack" element={<AttackPage />} />
        <Route path="requirements" element={<RequirementsProbe />} />
        <Route path="plan-list" element={<PlanListProbe />} />
        <Route path="plan/:pqId" element={<InvestigationPlanProbe />} />
        <Route path="board-plan" element={<BoardPlanProbe />} />
      </Route>
    </Routes>,
    { me: who, path: "*", url },
  );
  return api;
}

/** The live stream the page opened for a workspace. */
function stream(wsId: string): FakeEventSource {
  const all = (EventSource as unknown as { instances: FakeEventSource[] }).instances;
  return all.filter((s) => s.readyState !== 2 && s.url.includes(encodeURIComponent(`ws:${wsId}`))).at(-1)!;
}

const nav = () => screen.getByRole("navigation", { name: "Main" });
const loaded = (wsId: string, n = bulletins.length) => screen.findByText(`Bulletins page of ${wsId}: ${n}`);

describe("workspace layout", () => {
  it.each([
    { label: "Investigations", path: "" },
    { label: "Environment", path: "/environment" },
    { label: "Advisories", path: "/bulletins" },
    { label: "ATT&CK", path: "/attack" },
  ])("links $label in the top bar, in the organization's words", async ({ label, path }) => {
    const wsId = nth(demo.workspaces, 0).id;
    layout(demo, `/w/${wsId}`);

    await loaded(wsId);
    expect(within(nav()).getByRole("link", { name: new RegExp(`^${label}`) })).toHaveAttribute(
      "href",
      `/w/${wsId}${path}`,
    );
  });

  it("names the bulletins link 'Bulletins' when the organization's label is blank", async () => {
    layout(makeMe({ org: { labels: { ...DEFAULT_LABELS, bulletins: "" } } }), "/w/ws_1");

    await loaded("ws_1");
    expect(within(nav()).getByRole("link", { name: /^Bulletins/ })).toBeInTheDocument();
  });

  it("opens the page the top bar links to", async () => {
    layout(me, "/w/ws_1");

    await loaded("ws_1");
    fireEvent.click(within(nav()).getByRole("link", { name: "Environment" }));
    expect(await screen.findByText(`${systems.length} systems`)).toBeInTheDocument();
    expect(within(nav()).getByRole("link", { name: "Environment" })).toHaveClass("active");
  });

  it.each([
    { who: "the demo team", user: demo, text: "That blue team is not available to you." },
    { who: "the standard labels", user: me, text: "That workspace is not available to you." },
    {
      who: "a blank label",
      user: makeMe({ org: { labels: { ...DEFAULT_LABELS, workspace: "" } } }),
      text: "That workspace is not available to you.",
    },
  ])("says a workspace the user isn't on is not available, with $who", async ({ user, text }) => {
    const api = layout(user, "/w/ws_elsewhere");

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    expect(api.called("GET /workspaces/ws_elsewhere/bulletins")).toHaveLength(0);
  });

  it("remembers the open workspace in this browser", async () => {
    layout(me, "/w/ws_1");

    await loaded("ws_1");
    expect(localStorage.getItem("bluemeld.ws")).toBe("ws_1");
  });

  it("still opens when the browser blocks storage", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    layout(me, "/w/ws_1");

    expect(await loaded("ws_1")).toBeInTheDocument();
  });

  it.each([
    { seen: "nothing", stored: "", text: `Bulletins${bulletins.length}` },
    { seen: "an empty list", stored: "[]", text: `Bulletins${bulletins.length}` },
    { seen: "every bulletin", stored: JSON.stringify([bulletin.id]), text: "Bulletins" },
    { seen: "a list it can't read", stored: "not json", text: "Bulletins" },
    { seen: "something other than a list", stored: '{"seen":true}', text: "Bulletins" },
  ])("counts the unseen bulletins when this browser has seen $seen", async ({ stored, text }) => {
    localStorage.setItem("bluemeld.seen.ws_1", stored);
    layout(me, "/w/ws_1");

    await loaded("ws_1");
    expect(within(nav()).getByRole("link", { name: /^Bulletins/ }).textContent).toBe(text);
  });

  it("clears the badge once the Bulletins page has shown them (regression W2-FA-11: it kept counting them)", async () => {
    layout(me, "/w/ws_1");
    await loaded("ws_1");
    expect(within(nav()).getByRole("link", { name: /^Bulletins/ }).textContent).toBe(`Bulletins${bulletins.length}`);

    fireEvent.click(within(nav()).getByRole("link", { name: /^Bulletins/ }));
    expect(await screen.findByRole("heading", { name: bulletin.title })).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem("bluemeld.seen.ws_1")).not.toBeNull());

    expect(within(nav()).getByRole("link", { name: /^Bulletins/ }).textContent).toBe("Bulletins");
  });

  it("shows the team's name without a menu when the user is on one team", async () => {
    layout(demo, `/w/${nth(demo.workspaces, 0).id}`);

    expect(await screen.findByText(nth(demo.workspaces, 0).name)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `${nth(demo.workspaces, 0).name} ▾` })).not.toBeInTheDocument();
  });

  it("switches to another of the user's teams from the menu, opening its plan", async () => {
    const api = layout(twoTeams, `/w/${first.id}`);

    await loaded(first.id);
    fireEvent.click(screen.getByRole("button", { name: `${first.name} ▾` }));
    expect(screen.getByText("Blue teams", { selector: ".menu-label" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${first.name} lead` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `${second.name} investigator` }));
    expect(await screen.findByText(`Plan of ${second.id}`)).toBeInTheDocument(); // a team's plan is its first page
    expect(screen.getByRole("button", { name: `${second.name} ▾` })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `${first.name} lead` })).not.toBeInTheDocument();
    expect(api.called(`GET /workspaces/${second.id}/bulletins`)).toHaveLength(1);
    expect(localStorage.getItem("bluemeld.ws")).toBe(second.id);
  });

  it("opens a page of another team afresh, keeping nothing of the first team's (as Back and links do)", async () => {
    layout(twoTeams, `/w/${first.id}/draft`);
    fireEvent.change(await screen.findByRole("textbox", { name: `Draft in ${first.id}` }), {
      target: { value: "first team's notes" },
    });

    fireEvent.click(screen.getByRole("button", { name: "The other team's page" }));

    expect(await screen.findByRole("textbox", { name: `Draft in ${second.id}` })).toHaveValue("");
  });

  it("shows a COP release that needs importing above the page", async () => {
    const release = { ...nth(releases, 0), imported_at: null, pending: { new: 2, changed: 1, same: 12 } };
    layout(me, "/w/ws_1", { "GET /workspaces/:ws/cop/releases": [release] });

    expect(await screen.findByText(`COP release v${release.number} available:`)).toBeInTheDocument();
    expect(await loaded("ws_1")).toBeInTheDocument();
  });
});

describe("workspace live updates", () => {
  it("refetches the workspace's lists when anything changes in it", async () => {
    const api = layout(me, "/w/ws_1");

    await loaded("ws_1");
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", type: "investigation" });
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/bulletins")).toHaveLength(2));
    expect(api.called("GET /workspaces/ws_1/cop/releases")).toHaveLength(2);
  });

  it("regression: refetches neither bulletins, COP releases nor systems for a card posted on a board", async () => {
    const api = layout(me, "/w/ws_1/environment");
    const reads = () =>
      ["bulletins", "cop/releases", "systems"].map((list) => api.called(`GET /workspaces/ws_1/${list}`).length);

    await screen.findByText(`${systems.length} systems`);
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    const before = reads();
    stream("ws_1").emit("message", {
      topic: "ws:ws_1",
      type: "investigation",
      investigation_id: "inv_1",
      what: "card",
    });
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(reads()).toEqual(before);
    stream("ws_1").emit("message", { topic: "ws:ws_1", type: "investigation", investigation_id: "inv_1" });
    await waitFor(() => expect(reads()).toEqual(before.map((n) => n + 1)));
  });

  it.each([
    { what: "regression: a brief shared with the teams", type: "briefs" },
    { what: "a change to the requirements", type: "requirements" },
  ])("$what reloads its own list, and not the workspace's lists", async ({ type }) => {
    const api = layout(me, "/w/ws_1/environment", { "GET /actor-briefs": [] });
    const reads = () =>
      ["bulletins", "cop/releases", "systems"].map((list) => api.called(`GET /workspaces/ws_1/${list}`).length);

    await screen.findByText(`${systems.length} systems`);
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    const before = reads();
    stream("ws_1").emit("message", { topic: "ws:ws_1", type });
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(reads()).toEqual(before);
  });

  it("reloads the requirements when they change", async () => {
    const api = layout(me, "/w/ws_1/requirements");

    await screen.findByText("0 requirements");
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", type: "requirements" });

    await waitFor(() => expect(api.called("GET /requirements")).toHaveLength(2));
  });

  it.each([
    { change: "a TTP report drafted or edited", m: { type: "investigation", what: "ttp" }, calls: 2 },
    { change: "a board closed, reopened or merged", m: { type: "investigation", what: "status" }, calls: 2 },
    { change: "a board's title or its other words", m: { type: "investigation", what: "board" }, calls: 2 },
    { change: "a board started", m: { type: "investigation", investigation_id: "inv_1" }, calls: 2 },
    { change: "the plan changed", m: { type: "plan" }, calls: 2 },
    { change: "a card posted", m: { type: "investigation", what: "card" }, calls: 1 },
    { change: "a board's evidence", m: { type: "investigation", what: "evidence" }, calls: 1 },
    { change: "the requirements, which the hypotheses name", m: { type: "requirements" }, calls: 2 },
  ])("after $change, fetches what the plan lists $calls time(s) in all", async ({ m, calls }) => {
    const api = layout(me, "/w/ws_1/plan-list", { "GET /workspaces/:ws/plan/list": planList() });

    await screen.findByText("The plan's list");
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", ...m });
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(api.called("GET /workspaces/ws_1/plan/list")).toHaveLength(calls);
  });

  it.each([
    { change: "the plan changed", m: { type: "plan" }, calls: 2 },
    { change: "the requirements, which a question may sit under, changed", m: { type: "requirements" }, calls: 2 },
    { change: "a TTP report drafted or withdrawn", m: { type: "investigation", what: "ttp" }, calls: 2 },
    { change: "a board closed, reopened or merged", m: { type: "investigation", what: "status" }, calls: 2 },
    { change: "a card posted", m: { type: "investigation", what: "card" }, calls: 1 },
  ])("after $change, fetches a question's investigation plan $calls time(s) in all", async ({ m, calls }) => {
    const rows = "GET /workspaces/ws_1/plan/questions/pqn_1/rows";
    const api = layout(me, "/w/ws_1/plan/pqn_1", { [rows]: investigationPlan([]) });

    await screen.findByText("No technical questions");
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", ...m });
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(api.called(rows)).toHaveLength(calls);
  });

  it.each([
    { change: "a link made or taken back", m: { type: "plan" }, calls: 2 },
    { change: "a board closed, reopened or merged", m: { type: "investigation", what: "status" }, calls: 2 },
    { change: "a card posted", m: { type: "investigation", what: "card" }, calls: 1 },
  ])("after $change, fetches the questions a board serves $calls time(s) in all", async ({ m, calls }) => {
    const api = layout(me, "/w/ws_1/board-plan", { "GET /investigations/:id/plan": { questions: [], links: true } });

    await screen.findByText("The board's questions");
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", ...m });
    await new Promise((settle) => window.setTimeout(settle, 400)); // past the 150 ms debounce

    expect(api.called("GET /investigations/inv_1/plan")).toHaveLength(calls);
  });

  it.each([
    { change: "my own map move", m: { type: "map_positions", by: me.user.id }, calls: 1 },
    { change: "someone else's map move", m: { type: "map_positions", by: "usr_other" }, calls: 2 },
    { change: "a link chart edit", m: { type: "chart" }, calls: 1 },
    { change: "a pin moved on the link chart", m: { type: "chart_positions", by: "usr_other" }, calls: 1 },
    { change: "a question", m: { type: "questions" }, calls: 1 },
    { change: "a system edit", m: { type: "system" }, calls: 2 },
  ])("after $change, fetches the systems $calls time(s) in all", async ({ m, calls }) => {
    const api = layout(me, "/w/ws_1/environment");

    await screen.findByText(`${systems.length} systems`);
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", ...m });
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/bulletins")).toHaveLength(2));
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/systems")).toHaveLength(calls));
  });

  it.each([
    { change: "my own pin save", m: { type: "chart_positions", by: me.user.id }, calls: 1 },
    { change: "someone else's pin save", m: { type: "chart_positions", by: "usr_other" }, calls: 2 },
    { change: "a new board", m: { type: "investigation" }, calls: 2 },
  ])("after $change, fetches the link chart $calls time(s) in all", async ({ m, calls }) => {
    const api = layout(me, "/w/ws_1/attack");

    await screen.findByRole("heading", { name: "ATT&CK reference" });
    await waitFor(() => expect(stream("ws_1")).toBeDefined());
    stream("ws_1").emit("message", { topic: "ws:ws_1", ...m });
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/bulletins")).toHaveLength(2));
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/chart")).toHaveLength(calls));
  });
});
