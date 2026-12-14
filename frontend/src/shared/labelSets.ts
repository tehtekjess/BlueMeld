// The two sets of display labels an organization starts with: the standard words, and the words an exercise uses.
// The Admin labels panel offers both, and the first-run setup describes them before an organization exists.
import type { Labels } from "./types";

/** The standard labels. Mirrors DEFAULT_LABELS in backend/bluemeld/core/models.py; used to show what a blank
 * override falls back to and to send only real overrides. */
export const DEFAULT_LABELS: Readonly<Labels> = {
  workspace: "Workspace",
  workspaces: "Workspaces",
  investigator: "Investigator",
  intel_cell: "Intel cell",
  management: "Management",
  gold: "Gold team",
  bulletin: "Bulletin",
  bulletins: "Bulletins",
  investigation: "Investigation",
  investigations: "Investigations",
  external_stage: "External stage",
};

/** The "Exercise labels" preset: the names an exercise usually gives its teams and releases. Mirrors
 * EXERCISE_LABELS in backend/bluemeld/seed/defaults.py (`create-org --exercise`). */
export const EXERCISE_LABELS: Readonly<Record<string, string>> = {
  workspace: "Blue team",
  workspaces: "Blue teams",
  intel_cell: "Fusion cell",
  bulletin: "Advisory",
  bulletins: "Advisories",
  gold: "Gold cell",
};
