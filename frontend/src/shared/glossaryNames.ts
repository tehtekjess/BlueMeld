// The organization's names the glossary's entries are written with (glossary.ts), and the shape of an entry.
import type { Labels } from "./types";

export interface GlossaryEntry {
  /** The term as the screens write it, in the organization's labels ("IOC", "Fusion cell"). */
  term: string;
  /** One plain sentence a newcomer understands. It starts with an ordinary word, so it can follow a colon. */
  short: string;
  /** Two or three sentences: what it is in BlueMeld, and how it differs from its neighbours. */
  long: string;
}

/** The organization's names the entries use, with the defaults for any it leaves empty. */
export interface Names {
  intel: string;
  management: string;
  gold: string;
  bulletin: string;
  bulletins: string;
}

/** The organization's labels as the entries use them. */
export function namesOf(l: Partial<Labels>): Names {
  return {
    intel: l.intel_cell || "Intel cell",
    management: l.management || "Management",
    gold: l.gold || "Gold team",
    bulletin: l.bulletin || "Bulletin",
    bulletins: l.bulletins || "Bulletins",
  };
}

/** An entry, written for the organization's names. */
export type EntryOf = (n: Names) => GlossaryEntry;
