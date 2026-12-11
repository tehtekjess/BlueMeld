// The glossary: BlueMeld's own words, each with a plain meaning and a longer explanation, in the
// organization's labels. `Term` shows an entry on hover and focus; the board's keyboard help lists them all.
import { useContext, useMemo } from "react";
import { MeContext } from "./MeProvider";
import { namesOf, type EntryOf, type GlossaryEntry } from "./glossaryNames";
import { PLACE_ENTRIES } from "./glossaryPlaces";
import { PLAN_ENTRIES } from "./glossaryPlan";
import type { Labels } from "./types";
import { WORK_ENTRIES } from "./glossaryWork";

/** Every term, in the order the help lists them: values, the work, the writing, the network, other
 * boards, review, requests and releases, then the cells. */
export const TERM_IDS = [
  "observable",
  "ioc",
  "ioc_candidate",
  "evidence",
  "check",
  "event",
  "ttp_report",
  "technique",
  "tactic",
  "hypothesis",
  "assessment",
  "plan",
  "working_theory",
  "requirement",
  "question",
  "investigation_plan",
  "technical_question",
  "technical_summary",
  "management_summary",
  "coach",
  "system",
  "blue_space",
  "grey_space",
  "red_space",
  "subnet",
  "adjacent",
  "consolidate",
  "peek",
  "hop",
  "tlp",
  "version",
  "gap",
  "waiver",
  "completeness",
  "action_request",
  "bulletin",
  "cop",
  "intel_cell",
  "management",
  "gold",
] as const;
export type TermId = (typeof TERM_IDS)[number];

export type { GlossaryEntry } from "./glossaryNames";

/** Each entry, written for the organization's names. */
const ENTRIES: Readonly<Record<TermId, EntryOf>> = { ...WORK_ENTRIES, ...PLAN_ENTRIES, ...PLACE_ENTRIES };

export type Glossary = Readonly<Record<TermId, GlossaryEntry>>;

/** Every entry, written with the organization's `labels` (the defaults for any it leaves empty). */
export function glossary(labels: Partial<Labels>): Glossary {
  const n = namesOf(labels);
  return Object.fromEntries(TERM_IDS.map((id) => [id, ENTRIES[id](n)])) as Record<TermId, GlossaryEntry>;
}

/** The glossary in the signed-in organization's labels. The board's `b.labels` are the same labels (the board
 * header carries the organization's). Outside MeProvider, the default labels. */
export function useGlossary(): Glossary {
  const labels = useContext(MeContext)?.me.org.labels;
  return useMemo(() => glossary(labels ?? {}), [labels]);
}
