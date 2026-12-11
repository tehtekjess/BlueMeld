// Keeping a plan up to date with the investigations it names, whose own messages say what changed on them (SPEC 2.21).
import { useLiveInvalidate, type LiveMessage } from "../live";
import type { InvestigationPlan, PlanInvestigation } from "../types";
import type { PlanKey } from "./data";
import { planListKey } from "./listData";
import { investigationPlansKey } from "./techData";
import { stepsOf } from "./techState";

/** What a message on an investigation says changed when a plan shows it otherwise: its title, its status, or a TTP report
 * on it. */
const SHOWN_CHANGES: ReadonlySet<string> = new Set(["board", "status", "ttp"]);

function topicOf({ id }: Pick<PlanInvestigation, "id">): string {
  return `inv:${id}`;
}

function changesWhatShows(m: LiveMessage): boolean {
  return SHOWN_CHANGES.has(m.type);
}

/** Reloads an investigation plan as the investigations that work its question change, and as a card that one of its
 * results cites does. */
export function useBoardsLive(planKey: PlanKey, { question, rows }: InvestigationPlan): void {
  const cited = new Set(rows.flatMap(stepsOf).flatMap((k) => k.cards.map((card) => card.id)));
  useLiveInvalidate(question.investigations.map(topicOf), [investigationPlansKey(planKey)], {
    filter: (m) => changesWhatShows(m) || (typeof m.card_id === "string" && cited.has(m.card_id)),
  });
}

/** Reloads what a plan lists as the investigations that work its questions change, for an area that hears nothing else of
 * them. A closed one changes little, and waits for the list to be read again. */
export function useListedBoardsLive(planKey: PlanKey, investigations: readonly PlanInvestigation[]): void {
  const worked = new Set(investigations.filter((inv) => inv.status !== "closed").map(topicOf));
  useLiveInvalidate([...worked], [planListKey(planKey)], { filter: changesWhatShows });
}
