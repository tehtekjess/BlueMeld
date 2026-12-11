// Mounting the part of a team's plan under its top, for its tests: the page's button, and the hypotheses and questions,
// as a hunter who leads the team, as a hunter who doesn't, or as someone who decides.
import type { ReactElement } from "react";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation, useNavigate, type Location, type NavigateFunction } from "react-router-dom";
import type { Me, PlanList } from "@shared/types";
import { mockApi, nth, renderPage } from "../../test/render";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import meManagement from "../../test/fixtures/api/me-management.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { planList } from "../../test/planList";
import { AddToPlan } from "./AddToPlan";
import type { PlanSource } from "./listData";
import { PlanLists } from "./PlanLists";

/** Lee, a hunter who leads the team. */
export const hunter = meInvestigator as unknown as Me;
/** Mara, who decides. */
export const decider = meManagement as unknown as Me;

const team = nth(hunter.workspaces, 0);

export const source: PlanSource = {
  planKey: ["plan", team.id],
  listKey: ["requirements"],
  team: { id: team.id, name: team.name },
  at: `/w/${team.id}/plan`,
  boardPath: (id) => `/i/${id}`,
};

/** The plan's path, as the tests mock it and as they read it back. */
export const PLAN = "/workspaces/:ws/plan";
export const AT = `/workspaces/${team.id}/plan`;

/** The list's heading, which names it. */
export const LIST = "Hypotheses and questions";

interface Open {
  /** The plan's list, or a route that answers with it. */
  list?: unknown;
  me?: Me;
  routes?: Record<string, unknown>;
  pollMs?: number;
  /** The address the plan is opened at, past its path: "?view=priority". */
  at?: string;
  /** Starting an investigation from a question, where the area does. */
  onStart?: PlanSource["onStart"];
}

/** Where the page is, for the tests that read its address or go back from it. */
const page: { location?: Location; navigate?: NavigateFunction } = {};

/** Keeps `page` up to date; it shows nothing. */
export function Whereabouts(): ReactElement | null {
  page.location = useLocation();
  page.navigate = useNavigate();
  return null;
}

/** What the page's address says past its path: "?view=priority", and "#" and the row a link led to. */
export function address(): string {
  const { search = "", hash = "" } = page.location ?? {};
  return search + hash;
}

/** Press the browser's Back, or (1) Forward. */
export async function goBack(by: -1 | 1 = -1): Promise<void> {
  await act(async () => page.navigate?.(by));
}

/** The mocked API; `reload`, which loads the plan again as a live update does; and `startReload`, which doesn't wait for
 * it to be loaded. */
type Opened = ReturnType<typeof mockApi> & {
  reload: () => Promise<void>;
  startReload: () => void;
  unmount: () => void;
};

/** The plan's lists and its button. The reader is the hunter, or Mara when the list says they decide. */
export function openLists({ list = planList(), me, routes, pollMs, at = "", onStart }: Open = {}): Opened {
  const decides = (list as Partial<PlanList>).decides === true; // a route's own `list` says it with `me`
  const api = mockApi({ [`GET ${PLAN}/list`]: list, [`GET ${PLAN}/requirements`]: requirements, ...routes });
  const { client, unmount } = renderPage(
    <>
      <AddToPlan source={source} />
      <PlanLists source={{ ...source, onStart }} pollMs={pollMs} />
      <Whereabouts />
    </>,
    { me: me ?? (decides ? decider : hunter), url: `/${at}` },
  );
  return {
    ...api,
    unmount,
    reload: () => act(() => client.invalidateQueries()),
    startReload: () => void client.invalidateQueries(),
  };
}

/** The plan once it has loaded. */
export async function loaded(): Promise<void> {
  await screen.findByRole("heading", { name: LIST });
}

/** The page's one primary button, a menu. */
export function addButton(): HTMLElement {
  return screen.getByRole("button", { name: /^(Add to|Suggest for) the plan$/ });
}

/** The actions of the menu that `opener` opens, once it is open. */
function actionsOf(opener: HTMLElement): HTMLElement[] {
  const box = opener.parentElement;
  return box ? within(box).getAllByRole("button").slice(1) : [];
}

async function pickFrom(opener: HTMLElement, label: string): Promise<void> {
  await userEvent.click(opener);
  const action = actionsOf(opener).find((a) => a.textContent === label);
  if (!action) throw new Error(`The menu doesn't offer "${label}"`);
  await userEvent.click(action);
}

/** Pick from the page's Add menu: "Add a hypothesis", "Suggest a question". */
export async function pickAdd(label: string): Promise<void> {
  await pickFrom(addButton(), label);
}

/** The list arranged by priority. */
export async function byPriority(): Promise<void> {
  await userEvent.click(screen.getByRole("tab", { name: "By priority" }));
}

/** Narrow the list, or no longer: "Still open", "Mine". */
export async function press(name: string): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name }));
}

/** A tactic's cell in the strip. */
export function cell(name: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${name}: `) });
}

/** A tactic's group in the list. */
export function group(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

/** A question's row. */
export function asked(text: string): HTMLElement {
  const row = screen.getByText(text, { selector: ".plan-q-text" }).closest("li");
  if (!row) throw new Error(`"${text}" is in no row`);
  return row;
}

/** The words of the questions listed, in order. */
export function questionsListed(inside: HTMLElement = document.body): (string | null)[] {
  return Array.from(inside.querySelectorAll(".plan-q-text")).map((el) => el.textContent);
}

function menuOf(text: string): HTMLElement {
  return within(asked(text)).getByRole("button", { name: "More actions" });
}

/** Open a question's menu, and what it offers, in order. */
export async function openMenu(text: string): Promise<(string | null)[]> {
  await userEvent.click(menuOf(text));
  return actionsOf(menuOf(text)).map((a) => a.textContent);
}

/** Pick from a question's menu: "Edit the question", "Priority: High". */
export async function pick(text: string, label: string): Promise<void> {
  await pickFrom(menuOf(text), label);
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
