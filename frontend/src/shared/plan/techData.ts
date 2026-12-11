// A question's investigation plan: loading it and changing it (SPEC 2.21). Its queries sit under the plan's own key, so
// the plan's live messages reload them.
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api";
import type { Card, InvestigationPlan, StepOutcome, TechQuestion } from "../types";
import { useReloading, type PlanKey } from "./data";
import type { PlanSource } from "./listData";
import type { SentTech } from "./techDraft";
import type { LinkChange } from "./useLinkPicks";

/** The query key of every investigation plan on a team's plan, under the plan's own key. */
export function investigationPlansKey(planKey: PlanKey): PlanKey {
  return [...planKey, "question"];
}

function investigationPlanKey(planKey: PlanKey, pqId: string): PlanKey {
  return [...investigationPlansKey(planKey), pqId];
}

/** A question with its investigation plan. */
export function useInvestigationPlan({ planKey, team }: PlanSource, pqId: string): UseQueryResult<InvestigationPlan> {
  return useQuery({
    queryKey: investigationPlanKey(planKey, pqId),
    queryFn: () => api.get<InvestigationPlan>(`/workspaces/${team.id}/plan/questions/${pqId}/rows`),
  });
}

/** The query key of an investigation's cards, under the plan's own key. */
export function boardCardsKey(planKey: PlanKey, invId: string): PlanKey {
  return [...planKey, "cards", invId];
}

/** The cards of an investigation, which what came of a query can cite. */
export function useBoardCards({ planKey }: PlanSource, invId: string): UseQueryResult<Card[]> {
  return useQuery({
    queryKey: boardCardsKey(planKey, invId),
    queryFn: () => api.get<Card[]>(`/investigations/${invId}/cards`),
  });
}

/** What came of a query or an action; what is left out stays as it is. */
export interface SentResult {
  outcome?: StepOutcome;
  note?: string;
}

/** The changes to an investigation plan, each reloading it once it is saved or refused. */
export interface TechChanges {
  /** Added as the last. */
  add: (t: SentTech) => Promise<TechQuestion>;
  /** Saved whole, over the version that was read. */
  save: (id: string, t: SentTech & { version: number }) => Promise<TechQuestion>;
  remove: (id: string) => Promise<unknown>;
  /** Answer it; with no text, take its answer back. */
  answer: (id: string, text: string) => Promise<unknown>;
  /** Record what came of a query or an action. */
  record: (stepId: string, result: SentResult) => Promise<unknown>;
  /** Say which of the question's investigations works it; with null, that none does. */
  workIn: (id: string, invId: string | null) => Promise<unknown>;
  /** Cite cards as what came of a query or an action, and leave others out. */
  cite: (stepId: string, cards: LinkChange) => Promise<unknown>;
  /** A technical question as it was last loaded; undefined once it is gone. */
  latest: (id: string) => TechQuestion | undefined;
}

/** Changing a question's investigation plan. */
export function useTechChanges({ planKey, team }: PlanSource, pqId: string): TechChanges {
  const client = useQueryClient();
  const reload = useReloading(planKey);
  const base = `/workspaces/${team.id}/plan`;
  const one = (id: string): string => `${base}/rows/${id}`;
  const step = (id: string): string => `${base}/steps/${id}`;
  return {
    add: (t) => reload(api.post<TechQuestion>(`${base}/questions/${pqId}/rows`, t)),
    save: (id, t) => reload(api.put<TechQuestion>(one(id), t)),
    remove: (id) => reload(api.del(one(id))),
    answer: (id, text) => reload(api.put(`${one(id)}/answer`, { text })),
    record: (stepId, result) => reload(api.patch(step(stepId), result)),
    workIn: (id, invId) => reload(api.put(`${one(id)}/investigation`, { investigation_id: invId })),
    cite: (stepId, cards) => reload(api.put(`${step(stepId)}/cards`, cards)),
    latest: (id) =>
      client.getQueryData<InvestigationPlan>(investigationPlanKey(planKey, pqId))?.rows.find((t) => t.id === id),
  };
}
