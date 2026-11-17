import { useIsWorkspaceLead, useLabels, useMe } from "@shared/auth";

/** Who is looking at the questions, and the names the team and the Intel cell go by. */
export interface QuestionAudience {
  userId: string;
  /** The organization's name for the Intel cell. */
  cell: string;
  teamName: string;
  /** A lead of this team may remove anyone's question. */
  isLead: boolean;
}

/** The viewer and the names used in the questions tab of workspace `wsId`. */
export function useQuestionAudience(wsId: string): QuestionAudience {
  const me = useMe();
  const labels = useLabels();
  const isLead = useIsWorkspaceLead(wsId);
  const team = me.workspaces.find((w) => w.id === wsId);
  return {
    userId: me.user.id,
    cell: labels.intel_cell || "Intel cell",
    teamName: team?.name || labels.workspace || "the team",
    isLead,
  };
}
