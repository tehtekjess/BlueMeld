// What the coach's answers on a team's plan show for an item of the plan they cite by id (SPEC 5): the item's own
// words, never the id or a number the plan doesn't show. A requirement goes by its place on the list, as the plan
// numbers it, with its words; a technical question or a query, which the panel doesn't load, by what it is.
import type { PlanWords, PlanWordsShown } from "../board/coachLinks";
import type { PlanKnown, PlanList, PlanRequirement } from "../types";

/** The most characters of an item's words an answer shows; the rest is in its tooltip. */
const MAX_CITED_CHARS = 80;
const ELLIPSIS = "…";

/** What the panel has of the plan, once it has loaded. */
export interface CitedSource {
  list: PlanList | undefined;
  /** What the team knows: its facts and assumptions. */
  known: readonly PlanKnown[] | undefined;
  requirements: readonly PlanRequirement[] | undefined;
}

/** What each kind of item is called, by its id's prefix. */
const KINDS: Readonly<Record<string, string>> = {
  phy: "hypothesis",
  pqn: "question",
  pkn: "fact or an assumption",
  req: "requirement",
  prw: "technical question",
  pst: "query",
};

function quoted(words: string): PlanWordsShown {
  const flat = words.replace(/\s+/g, " ").trim();
  const text = flat.length > MAX_CITED_CHARS ? `${flat.slice(0, MAX_CITED_CHARS - 1)}${ELLIPSIS}` : flat;
  return { text: `“${text}”`, title: flat };
}

/** The plan's items on it, by id, with their words: its hypotheses and questions, and what it knows. */
function onPlan(from: CitedSource): { id: string; text: string }[] {
  const list = from.list;
  const current = <T extends { state: string }>(items: readonly T[]): T[] => items.filter((i) => i.state === "current");
  return [...(list ? current(list.hypotheses) : []), ...(list ? current(list.questions) : []), ...(from.known ?? [])];
}

/** The words of the plan's items the panel has loaded, by id: a requirement with its place on the list. */
function itemWords(from: CitedSource): Map<string, PlanWordsShown> {
  const words = new Map<string, PlanWordsShown>(onPlan(from).map((item) => [item.id, quoted(item.text)]));
  for (const [i, r] of (from.requirements ?? []).entries()) {
    const shown = quoted(r.text);
    words.set(r.id, { text: `R${String(i + 1)} ${shown.text}`, title: shown.title });
  }
  return words;
}

/** What an answer shows for each item of the plan it cites. */
export function citedWords(from: CitedSource): PlanWords {
  const words = itemWords(from);
  return (prefix, id) => {
    const found = words.get(id);
    if (found) return found;
    const kind = KINDS[prefix] ?? "item";
    if (prefix === "prw" || prefix === "pst") return { text: `a ${kind} on the plan`, title: id };
    return { text: `a ${kind} no longer on the plan`, title: id };
  };
}
