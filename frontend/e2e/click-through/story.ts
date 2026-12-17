// What a story is made of, for the click-through (README "The click-through"): chapters of steps, each written once
// and used three ways. Watch: Playwright does it and a person judges the result. Try: the person does it, and the
// step's own check says whether the result is there. Auto: every step and check runs with nobody there.
import type { Hands } from "./hands";

/** One thing a step's check looked for, in words, and whether it was there. */
export interface Found {
  says: string;
  ok: boolean;
  /** What was there instead, when it wasn't. */
  instead?: string;
}

export interface Step {
  /** The step's id in the story's timeline (`CIT-06`). */
  id: string;
  /** Who does it, by the name the cast knows them by. */
  who: string;
  /** What they are trying to get done, as their role sheet puts it. */
  goal: string;
  /** What Playwright does for it, in a sentence or two. */
  does: string;
  /** What to look at in the result. */
  look: readonly string[];
  /** The evidence handed over at this step: the story's artifact files. */
  evidence?: readonly string[];
  /** The SPEC.md screens it visits, by their headings. */
  screens: readonly string[];
  do: (h: Hands) => Promise<void>;
  check: (h: Hands) => Promise<Found[]>;
}

export interface Chapter {
  id: string;
  title: string;
  /** About how long it takes a person, in minutes. */
  minutes: number;
  steps: readonly Step[];
}

/** Someone in the story: their account, and how the control window introduces them. */
export interface CastMember {
  name: string;
  email: string;
  role: string;
}

export interface Story {
  id: string;
  title: string;
  password: string;
  cast: Readonly<Record<string, CastMember>>;
  /** The folder of the story's files, under ux-testing/. */
  folder: string;
  /** Stand the organization up on an empty server, as the story's setup/ folder says. */
  setUp: (baseURL: string) => Promise<void>;
  chapters: readonly Chapter[];
}

/** Every step of the story, in order, with its chapter. */
export function allSteps(story: Story): { chapter: Chapter; step: Step }[] {
  return story.chapters.flatMap((chapter) => chapter.steps.map((step) => ({ chapter, step })));
}

export const found = (says: string, ok: boolean, instead?: string): Found =>
  ok || instead === undefined ? { says, ok } : { says, ok, instead };
