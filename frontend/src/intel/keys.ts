// Query keys, live topics and storage keys for the Intel bundle, in one place
// (docs/style/typescript.md §6). Every Intel key starts with "intel", so `ik.all` and the bundle's
// "intel" live topic reach all of them. Board keys start with "board" and follow the board's own
// live topic (`inv:{id}`); `workspaces` and `techniques` are shared with the other bundles.

type MaybeId = string | null | undefined;

/** The parts of a live board the Intel cell reads. */
export type BoardPart = "header" | "actions" | "cards" | "events" | "observables" | "evidence" | "ttp-reports";

/** Filters of the "All TTP reports" list, in key order. */
export interface TtpReportFilters {
  status: string;
  ws: string;
  actor: string;
  attack: string;
  q: string;
}

/** The Intel bundle's query-key factory. */
export const ik = {
  all: ["intel"] as const,

  overview: ["intel", "overview"] as const,
  queue: ["intel", "queue"] as const,
  ttpReports: ({ status, ws, actor, attack, q }: TtpReportFilters) =>
    ["intel", "ttp-reports", status, ws, actor, attack, q] as const,
  releasable: (scope: string) => ["intel", "ttp-reports", "releasable", scope] as const,
  ttp: (id: MaybeId) => ["intel", "ttp", id] as const,
  ttpVersions: (id: MaybeId) => ["intel", "ttp", id, "versions"] as const,
  versionDraft: (ttpId: MaybeId) => ["vdraft", ttpId] as const,
  version: (id: MaybeId) => ["intel", "version", id] as const,
  versions: (ws: string, actor: string) => ["intel", "versions", ws, actor] as const,

  investigations: (status: string, ws: string, q: string) => ["intel", "investigations", status, ws, q] as const,
  workspaceInvestigations: (ws: MaybeId) => ["intel", "investigations", "ws", ws] as const,
  askableInvestigations: (ws: string) => ["intel", "investigations", "ask", ws] as const,
  /** A team's mind map (its link chart), read-only. */
  teamChart: (ws: MaybeId) => ["intel", "chart", ws] as const,

  actors: ["intel", "actors"] as const,
  actor: (id: MaybeId) => ["intel", "actor", id] as const,
  actorReplay: (id: string, includePending: boolean) => ["intel", "actor", id, "replay", includePending] as const,
  briefVersion: (id: string) => ["intel", "brief-version", id] as const,

  actions: (status: string) => ["intel", "actions", status] as const,
  questions: ["intel", "questions"] as const,
  questionList: (status: string, forKind: string) => ["intel", "questions", status, forKind] as const,
  questionPeople: (ws: string) => ["intel", "question-people", ws] as const,
  requirements: ["intel", "requirements"] as const,
  /** The top of a team's plan (SPEC 2.21). */
  plan: (ws: string) => ["intel", "plan", ws] as const,
  /** The teams whose working theory has a change waiting for approval. */
  plansWaiting: ["intel", "plans", "waiting"] as const,

  iocs: (tab: string) => ["intel", "iocs", tab] as const,
  iocCounts: ["intel", "iocs", "counts"] as const,
  observable: (id: string) => ["intel", "observable", id] as const,
  overlaps: ["intel", "overlaps"] as const,

  bulletins: ["intel", "bulletins"] as const,
  bulletin: (id: MaybeId) => ["intel", "bulletin", id] as const,

  cop: ["intel", "cop"] as const,
  copMap: ["intel", "cop", "map"] as const,
  copSystems: ["intel", "cop", "systems"] as const,
  copLinkCandidates: ["intel", "cop", "link-candidates"] as const,
  copReleases: ["intel", "cop", "releases"] as const,
  copRelease: (id: string) => ["intel", "cop", "release", id] as const,
  copUpload: (id: string) => ["intel", "cop", "upload", id] as const,

  library: (path: string) => ["intel", "lib", path] as const,
  coachControls: ["intel", "coach-controls"] as const,
  canned: ["intel", "canned"] as const,
  templates: ["intel", "templates"] as const,
  templateResolve: (key: string) => ["intel", "templates", "resolve", key] as const,

  boards: ["board"] as const,
  board: (id: MaybeId) => ["board", id] as const,
  boardPart: (id: MaybeId, part: BoardPart) => ["board", id, part] as const,

  workspaces: ["workspaces"] as const,
  techniques: (search: string) => ["techniques", search] as const,
};

/** Live topics the Intel bundle subscribes to. */
export const INTEL_TOPICS = {
  intel: "intel",
  investigation: (id: string) => `inv:${id}`,
} as const;

/** Browser storage keys. The value is kept as it shipped, so saved lists survive the upgrade. */
export const INTEL_STORAGE = {
  /** Diagram uploads whose proposal the Intel cell has not accepted or discarded yet. */
  pendingUploads: "intel.cop.uploads",
} as const;
