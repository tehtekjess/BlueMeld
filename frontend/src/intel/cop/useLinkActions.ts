import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast } from "@shared/toast";
import type { CopLinkCandidate, Labels } from "@shared/types";
import { useRefreshCop } from "./data";

/** A value several teams' unlinked systems share. */
export type PromoteCandidate = Extract<CopLinkCandidate, { kind: "promote" }>;

/** Link and promote. Each rejects on failure; the row's button shows the error and guards its own
 * in-flight request (`LinkCandidates`). */
export interface LinkActions {
  link: (systemId: string, copId: string) => Promise<void>;
  promote: (c: PromoteCandidate) => Promise<void>;
}

/** The key of a promotion row. */
export function promoteKey(c: PromoteCandidate): string {
  return `${c.type}:${c.value}`;
}

/** "workspace" or "workspaces", in the organization's words, lower case. */
function workspaceNoun(n: number, labels: Labels): string {
  return (n === 1 ? labels.workspace || "workspace" : labels.workspaces || "workspaces").toLowerCase();
}

/** Link a team system to a COP system, or promote a shared value into a new COP system. */
export function useLinkActions(): LinkActions {
  const labels = useLabels();
  const refresh = useRefreshCop();
  const link = async (systemId: string, copId: string) => {
    await api.post("/cop/links", { system_id: systemId, cop_system_id: copId });
    toast("Linked to the COP");
    refresh();
  };
  const promote = async (c: PromoteCandidate) => {
    try {
      const [first, ...rest] = c.systems;
      if (!first) throw new Error(`No team system has ${c.value} to promote`);
      // one transaction: promote the first team's system and link the others to it
      await api.post("/cop/links", { system_id: first.id, also_link: rest.map((s) => s.id) });
      // count workspaces, not team systems: one team can have several systems with the value
      const n = new Set(c.systems.map((s) => s.workspace_id)).size;
      toast(`${c.value} is now a COP system, linked in ${n} ${workspaceNoun(n, labels)}`);
    } finally {
      refresh(); // a failed promotion may still have changed the candidates
    }
  };
  return { link, promote };
}
