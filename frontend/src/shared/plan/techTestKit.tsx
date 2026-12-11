// Mounting a question's investigation plan for its tests, as a hunter who leads the team, or as someone who decides.
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router-dom";
import type { InvestigationPlan, Me } from "@shared/types";
import { RECORDED } from "../../test/investigationPlan";
import { mockApi, nth, renderPage } from "../../test/render";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { InvestigationPlanPage } from "./InvestigationPlanPage";
import { AT, decider, hunter, PLAN, source } from "./planTestKit";

interface Open {
  /** The investigation plan, or a route that answers with it. */
  plan?: unknown;
  me?: Me;
  routes?: Record<string, unknown>;
  /** The row the address names. */
  hash?: string;
}

/** The mocked API, and `reload`, which loads the page again as a live update does. */
type Opened = ReturnType<typeof mockApi> & { reload: () => Promise<void> };

/** The id of the question whose investigation plan is open. */
export const PQ = RECORDED.hunter.question.id;
/** The routes of an investigation plan, as the tests mock them and as they read them back. */
export const ROWS = `${PLAN}/questions/:pq/rows`;
export const ROWS_AT = `${AT}/questions/${PQ}/rows`;
export const ROW = `${PLAN}/rows/:row`;
export const STEP = `${PLAN}/steps/:step`;

/** The page. The reader is the hunter, or Mara when the plan says that they don't work on it; a link beside it leads to
 * another page. */
export function openQuestion({ plan = RECORDED.hunter, me, routes, hash = "" }: Open = {}): Opened {
  const reads = (plan as Partial<InvestigationPlan>).works === false;
  const api = mockApi({ [`GET ${ROWS}`]: plan, [`GET ${PLAN}/requirements`]: requirements, ...routes });
  const { client } = renderPage(
    <>
      <Link to="/elsewhere">Elsewhere</Link>
      <InvestigationPlanPage source={source} pqId={PQ} />
    </>,
    { me: me ?? (reads ? decider : hunter), path: "/w/:ws/plan/:pq", url: `${source.at}/${PQ}${hash}` },
  );
  return { ...api, reload: () => act(() => client.invalidateQueries()) };
}

/** The technical questions' section, once the page has loaded. */
export async function grid(): Promise<HTMLElement> {
  return screen.findByRole("region", { name: "Technical questions" });
}

/** The words of the technical questions, in order. */
export function techListed(): (string | null)[] {
  return Array.from(document.querySelectorAll(".plan-tech-text")).map((el) => el.textContent);
}

/** A technical question's row, by its words. */
export function techRow(text: string): HTMLElement {
  const row = screen.getByText(text, { selector: ".plan-tech-text" }).closest("li");
  if (!row) throw new Error(`"${text}" is in no row`);
  return row;
}

/** A query's line, by its words. */
export function stepRow(what: string): HTMLElement {
  const row = screen.getByText(what, { selector: ".plan-tech-query" }).closest("li");
  if (!row) throw new Error(`"${what}" is in no line`);
  return row;
}

/** Open a technical question for editing: its editor. */
export async function editTech(text: string): Promise<HTMLElement> {
  await userEvent.click(within(techRow(text)).getByRole("button", { name: "Edit the technical question" }));
  return editor();
}

/** The technical question that is open for editing. */
export function editor(): HTMLElement {
  return screen.getByRole("listitem", { name: /^Editing technical question/ });
}

/** Open a query's result for writing: its line. */
export async function recordOn(what: string): Promise<HTMLElement> {
  await userEvent.click(within(stepRow(what)).getByRole("button", { name: "Record the result" }));
  return stepRow(what);
}

/** The line that adds a technical question. */
export function entry(): HTMLElement {
  return screen.getByRole("group", { name: "Add a technical question" });
}

/** A box of the line that adds one. */
export function entryBox(name: string): HTMLElement {
  return within(entry()).getByRole("textbox", { name });
}

/** The one request made to a route, as its body was. */
export function sentOnce(api: Opened, route: string): unknown {
  const calls = api.called(route);
  if (calls.length !== 1) throw new Error(`${route} was called ${calls.length} times`);
  return nth(calls, 0).body;
}

/** The question that asks before what was typed goes. */
export function asksToDiscard(): HTMLElement {
  return screen.getByRole("dialog", { name: "Discard what you typed?" });
}
