import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { toastError } from "@shared/toast";
import type { BoardHeader, Investigation } from "@shared/types";
import { qk } from "../../data";
import type { DeconflictDraft } from "./useDeconflict";

/** Pasted text carried over to a board joined instead: at most this many characters (it goes in the URL). */
const PASTE_MAX_CHARS = 1800;

/** Where a new investigation came from (a bulletin), and what to prefill. */
export interface NewInvestigationPreset {
  title?: string;
  first_note?: string;
  bulletin_id?: string;
  /** Where it starts, when that isn't an observation. */
  origin?: DeconflictDraft["origin"];
  hypothesis?: string;
  /** The question on the team's plan that it is started for. */
  plan_question_id?: string;
  /** The technical question of that question's that it works. */
  plan_row_id?: string;
}

/** What is created: the draft, and the question on the plan it serves, if one was chosen. */
export interface InvestigationDraft extends DeconflictDraft {
  planQuestionId: string;
}

/** The technical question that it works, the one it is started from. That goes with its question: with another question
 * chosen, or none, it works none. */
export function workedRow(draft: InvestigationDraft, preset?: NewInvestigationPreset): string | undefined {
  return draft.planQuestionId === preset?.plan_question_id ? preset.plan_row_id : undefined;
}

/** The POST body for a new investigation, optionally linked as related to `link`. */
function createBody(
  draft: InvestigationDraft,
  preset: NewInvestigationPreset | undefined,
  link: Investigation | undefined,
): Record<string, unknown> {
  const { title, origin, note, hypothesis, planQuestionId } = draft;
  return {
    title: title.trim(),
    origin,
    first_note: note || undefined,
    // a hypothesis typed under "From a hypothesis" is dropped after switching back to an observation
    hypothesis: origin === "hypothesis" ? hypothesis.trim() || title.trim() : undefined,
    bulletin_id: preset?.bulletin_id,
    origin_detail: preset?.bulletin_id ? "bulletin" : undefined,
    link_to: link?.id,
    link_relation: "related",
    plan_question_id: planQuestionId || undefined,
    plan_row_id: workedRow(draft, preset),
  };
}

/**
 * Creating the new board (then opening it), or joining an existing one with the pasted text.
 * `onClose` closes the dialog first.
 */
export function useCreateInvestigation(
  draft: InvestigationDraft,
  { preset, onClose }: { preset: NewInvestigationPreset | undefined; onClose: () => void },
): { busy: boolean; create: (link?: Investigation) => Promise<void>; join: (inv: Investigation) => void } {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { wsId, title, note } = draft;
  const [busy, setBusy] = useState(false);
  // one create at a time: a quick double Enter must not open two boards (state updates too late)
  const inFlight = useRef(false);
  const create = async (link?: Investigation): Promise<void> => {
    if (!title.trim() || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const b = await api.post<BoardHeader>(`/workspaces/${wsId}/investigations`, createBody(draft, preset, link));
      void qc.invalidateQueries({ queryKey: qk.list(wsId) });
      void qc.invalidateQueries({ queryKey: qk.chart(wsId) });
      void qc.invalidateQueries({ queryKey: qk.plan(wsId) });
      onClose();
      void nav(`/w/${wsId}/i/${b.investigation.id}`);
    } catch (e) {
      toastError(e);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const join = (inv: Investigation): void => {
    onClose();
    void nav(`/w/${wsId}/i/${inv.id}${note ? `?paste=${encodeURIComponent(note.slice(0, PASTE_MAX_CHARS))}` : ""}`);
  };
  return { busy, create, join };
}
