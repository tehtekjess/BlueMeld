// Plain-language explanations of the organization settings' choices.

export const COACH_HINTS: Record<string, string> = {
  training: "Socratic only: no queries, no technique names (exercise default)",
  guided: "Up to three candidate techniques; no query syntax",
  operational: "May draft labelled queries, name techniques, and propose containment (real-world default)",
};

/** Who decides what is an IOC; the hint names the organization's review cell. */
export const IOC_MODES: Record<string, { label: string; hint: (intel: string) => string }> = {
  fusion_confirms: {
    label: "The review cell confirms indicators",
    hint: (intel) =>
      `When an analyst flags something as an indicator of compromise, it becomes a candidate. It counts as an IOC (in bulletins and MISP/STIX exports) only once the ${intel} confirms it.`,
  },
  review_cell: {
    label: "Analysts' flags count at once",
    hint: (intel) =>
      `An analyst's flag makes it an IOC immediately; the ${intel} reviews the flags and can clear any of them.`,
  },
};

export const NETWORK_MODELS: Record<string, { label: string; hint: string }> = {
  separate_enclaves: {
    label: "Separate enclaves (typical for exercises)",
    hint: "Each team defends its own copy of the network. Linking a team's system to the common operating picture shares nothing between teams, and a threat actor's replay shows one tab per team.",
  },
  shared_network: {
    label: "One shared network",
    hint: "All teams work on the same machines. A linked system is the same machine for everyone: containment, identifiers, and merges on one team's system reach every team and the common operating picture, and a threat actor's replay plays on one map.",
  },
};

/** What Management sees of the teams' boards; the hint names Management and the boards in the organization's words. */
export const MANAGEMENT_VIEWS: Record<string, { label: string; hint: (management: string, boards: string) => string }> =
  {
    reviewed: {
      label: "Reviewed work only (a white cell)",
      hint: (management, boards) =>
        `${management} opens a team's ${boards} only once a report it has received relies on them, so it judges what the teams reported.`,
    },
    live: {
      label: "Everything, live (an incident commander)",
      hint: (management, boards) =>
        `${management} can open every team's ${boards} as they are right now, read-only, from its own list. Evidence is still released to it one item at a time.`,
    },
  };

export const POLICY_HINTS: Record<string, string> = {
  cloud: "Cloud models allowed, with a local fallback if one is configured",
  local: "Only the organization's OpenAI-compatible local endpoint",
  off: "No model calls; the coach falls back to the question bank",
};

/** Model policy names in the select; any other policy reads as off. */
export const POLICY_LABELS: Record<string, string> = {
  cloud: "Cloud",
  local: "Local only",
};
export const POLICY_OFF_LABEL = "Off (no AI)";

/** What the coach's model allowance per person does (SPEC 5). */
export const ALLOWANCE_HINT =
  "How many coach answers each person may have from a model in any hour, and in any 24 hours; 0 means no limit, " +
  "and an empty box the default. " +
  "Once a person reaches either, the coach answers them from the question bank, and the plain-language rewrite " +
  "(which needs a model) is refused until there is room again.";

/** What showing the question bank's reasons does. */
export const REASONS_HINT =
  "Under a question-bank answer, the team sees why each question was asked (the question's words, a gap on the " +
  "board, the hunt's next step). In training this can hint at the answer, so it is off by default; the agent log " +
  "always shows the reasons.";

/** What choosing a task's model does. */
export const MODELS_HINT =
  "The Claude model each task asks when the model policy allows cloud models. A larger model answers better and " +
  "costs more per answer; the default suits most organizations.";

/** The "Exercise labels" preset: the names an exercise usually gives its teams and releases. */
export const EXERCISE_LABELS: Record<string, string> = {
  workspace: "Blue team",
  workspaces: "Blue teams",
  intel_cell: "Fusion cell",
  bulletin: "Advisory",
  bulletins: "Advisories",
  gold: "Gold cell",
};
