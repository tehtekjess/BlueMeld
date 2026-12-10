// Mounting the part of a team's plan under its top, for its tests: the page's button and the hypotheses by tactic, as
// a hunter on the team or as someone who decides.
import { act, screen, within } from "@testing-library/react";
import type { Me, PlanList } from "@shared/types";
import { mockApi, nth, renderPage } from "../../test/render";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import meManagement from "../../test/fixtures/api/me-management.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { planList } from "../../test/planList";
import { AddHypothesis } from "./AddHypothesis";
import type { PlanSource } from "./listData";
import { PlanHypotheses } from "./PlanHypotheses";

/** Lee, a hunter on the team. */
export const hunter = meInvestigator as unknown as Me;
/** Mara, who decides. */
export const decider = meManagement as unknown as Me;

const team = nth(hunter.workspaces, 0);

export const source: PlanSource = {
  planKey: ["plan", team.id],
  listKey: ["requirements"],
  team: { id: team.id, name: team.name },
};

/** The plan's path, as the tests mock it and as they read it back. */
export const PLAN = "/workspaces/:ws/plan";
export const AT = `/workspaces/${team.id}/plan`;

interface Open {
  /** The plan's list, or a route that answers with it. */
  list?: unknown;
  me?: Me;
  routes?: Record<string, unknown>;
  pollMs?: number;
}

/** The mocked API, and `reload`, which loads the plan again as a live update does. */
type Opened = ReturnType<typeof mockApi> & { reload: () => Promise<void> };

/** The plan's hypotheses and its button. The reader is the hunter, or Mara when the list says they decide. */
export function openHypotheses({ list = planList(), me, routes, pollMs }: Open = {}): Opened {
  const decides = (list as Partial<PlanList>).decides === true; // a route's own `list` says it with `me`
  const api = mockApi({ [`GET ${PLAN}/list`]: list, [`GET ${PLAN}/requirements`]: requirements, ...routes });
  const { client } = renderPage(
    <>
      <AddHypothesis source={source} />
      <PlanHypotheses source={source} pollMs={pollMs} />
    </>,
    { me: me ?? (decides ? decider : hunter) },
  );
  return { ...api, reload: () => act(() => client.invalidateQueries()) };
}

/** The plan once it has loaded. */
export async function loaded(): Promise<void> {
  await screen.findByRole("heading", { name: "Hypotheses" });
}

/** A tactic's cell in the strip. */
export function cell(name: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${name}: `) });
}

/** A tactic's group in the list. */
export function group(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

/** A hypothesis's row. */
export function row(text: string): HTMLElement {
  return screen.getByRole("article", { name: text });
}

/** The words of the hypotheses listed, in order. */
export function listed(inside?: HTMLElement): (string | null)[] {
  const rows = inside ? within(inside).queryAllByRole("article") : screen.queryAllByRole("article");
  return rows.map((r) => within(r).getByRole("heading", { level: 4 }).textContent);
}
