import { useEffect, useState } from "react";
import { api } from "@shared/api";
import type { Investigation } from "@shared/types";

/** Too little text to compare: below both of these, nothing is checked. */
const MIN_TITLE_CHARS = 4;
const MIN_NOTE_CHARS = 6;
/** Check this long after typing stops. */
const DECONFLICT_DELAY_MS = 450;

/** POST /workspaces/{ws}/investigations/deconflict row. */
export interface DeconflictMatch {
  investigation: Investigation;
  shared_observables: string[];
  similarity: number;
  /** "observables", "text" or "observables+text". */
  reason: string;
}

/** The draft of a new investigation that is compared with existing work. */
export interface DeconflictDraft {
  wsId: string;
  title: string;
  note: string;
  hypothesis: string;
  origin: "observation" | "hypothesis";
}

/**
 * Existing boards that look like the new one, by its title and the observables in the pasted text,
 * checked as you type. Null while there is too little to compare. Advisory only: a failed check
 * leaves the last answer.
 */
export function useDeconflict({ wsId, title, note, hypothesis, origin }: DeconflictDraft): {
  matches: DeconflictMatch[] | null;
  checking: boolean;
} {
  const [matches, setMatches] = useState<DeconflictMatch[] | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (title.trim().length < MIN_TITLE_CHARS && note.trim().length < MIN_NOTE_CHARS) {
      setMatches(null);
      return;
    }
    // only the answer for the text as it is now: an earlier check answering late is dropped
    let current = true;
    const check = async (): Promise<void> => {
      setChecking(true);
      try {
        const found = await api.post<DeconflictMatch[]>(`/workspaces/${wsId}/investigations/deconflict`, {
          title,
          summary: origin === "hypothesis" ? hypothesis : "",
          text: note,
        });
        if (current) setMatches(found);
      } catch {
        /* advisory only */
      } finally {
        if (current) setChecking(false);
      }
    };
    const t = window.setTimeout(() => {
      void check();
    }, DECONFLICT_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(t);
      setChecking(false); // a check still running answers for text that has changed
    };
  }, [title, note, hypothesis, origin, wsId]);
  return { matches, checking };
}
