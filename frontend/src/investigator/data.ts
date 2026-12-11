// The investigator bundle's server data: the query key factory (`qk`), the query hooks, the key
// groups that edits invalidate, and the links other areas build to boards and evidence.
import { useEffect, useReducer } from "react";
import { useQuery, useQueryClient, type QueryKey, type QueryStatus, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { LiveMessage } from "@shared/live";
import { knownIndex, type Known } from "@shared/observables/classify";
import type { PlanSource } from "@shared/plan/listData";
import type {
  ActionRequest,
  ActionType,
  Adjacent,
  BoardHeader,
  CoachStatus,
  Card,
  Evidence,
  Gap,
  Investigation,
  InvestigationObservable,
  Keyframes,
  MapData,
  MergeSuggestion,
  ReleaseDiff,
  ReleaseDiffRow,
  Subnet,
  System,
  SystemHub,
  Technique,
  ThreatActor,
  TimelineEvent,
  TTPReport,
  TTPReportRow,
  TTPTemplate,
  TeamBrief,
  Workspace,
  WorkspaceRelease,
} from "@shared/types";
import { STALE_CATALOG_MS, STALE_CONFIG_MS, STALE_LIST_MS, STALE_SYSTEMS_MS } from "./constants";

export const qk = {
  workspaces: ["workspaces"] as const,
  briefs: ["actor-briefs"] as const,
  requirements: ["requirements"] as const,
  /** A team's plan (SPEC 2.21). */
  plan: (ws: string) => ["plan", ws] as const,
  list: (ws: string) => ["list", ws] as const,
  board: (id: string) => ["board", id] as const,
  cards: (id: string) => ["cards", id] as const,
  events: (id: string) => ["events", id] as const,
  observables: (id: string) => ["observables", id] as const,
  evidence: (id: string) => ["evidence", id] as const,
  ttps: (id: string) => ["ttps", id] as const, // TTP reports on an investigation
  ttp: (id: string) => ["ttp", id] as const, // one TTP report
  wsTtps: (ws: string) => ["ws-ttps", ws] as const,
  adjacent: (id: string) => ["adjacent", id] as const,
  actions: (id: string) => ["actions", id] as const,
  versions: (id: string) => ["versions", id] as const,
  systems: (ws: string) => ["systems", ws] as const,
  system: (id: string) => ["system", id] as const,
  mergeSuggestions: (ws: string) => ["merge-suggestions", ws] as const,
  obsIndex: (ws: string) => ["obs-index", ws] as const,
  map: (ws: string) => ["map", ws] as const,
  chart: (ws: string) => ["chart", ws] as const,
  /** A value's page as the mind map's panel reads it: under the chart's key, so whatever reloads the chart
   * (a live update, a change made on it) reloads it too. */
  chartObservable: (ws: string, id: string) => ["chart", ws, "observable", id] as const,
  env: (ws: string) => ["env", ws] as const,
  bulletins: (ws: string) => ["bulletins", ws] as const,
  copReleases: (ws: string) => ["cop-releases", ws] as const,
  copDiff: (ws: string, rid: string) => ["cop-diff", ws, rid] as const,
  systemEvents: (id: string) => ["system-events", id] as const,
  subnets: (ws: string) => ["env-subnets", ws] as const,
  actors: ["threat-actors"] as const,
  templates: ["ttp-templates"] as const,
  techniques: ["techniques"] as const,
  actionTypes: ["action-types"] as const,
  /** The signed-in person's coach: busy, their choice, their allowance. */
  coachStatus: ["coach-status"] as const,
};

/** A team's plan in the investigator: where it is loaded from, and where it leads to. */
export function teamPlan(ws: string, name: string): PlanSource {
  return {
    planKey: qk.plan(ws),
    listKey: qk.requirements,
    team: { id: ws, name },
    at: planPath(ws),
    boardPath: (id) => `/w/${ws}/i/${id}`,
  };
}

/** The team's plan page. */
export function planPath(ws: string): string {
  return `/w/${ws}/plan`;
}

/** Everything a board page shows; invalidated together on `inv:` live messages. */
export function boardKeys(id: string): QueryKey[] {
  return [
    qk.board(id),
    qk.cards(id),
    qk.events(id),
    qk.observables(id),
    qk.evidence(id),
    qk.ttps(id),
    qk.adjacent(id),
    qk.actions(id),
    qk.versions(id),
    ["ttp"],
    qk.coachStatus,
  ];
}

/** Workspace-level data touched by board edits (systems, the map, the known-value index). */
export function workspaceKeys(ws: string): QueryKey[] {
  return [qk.list(ws), qk.systems(ws), qk.map(ws), qk.mergeSuggestions(ws), qk.obsIndex(ws), qk.wsTtps(ws), ["system"]];
}

/** A workspace message saying only that a card was posted or edited on one of its boards (`what`
 * names the change): that board's stream shows it, and nothing the workspace's other pages read
 * changes, so they skip it. Every post sends one, to everyone in the workspace (DEV.md quirk 19). */
export function isCardPost(m: LiveMessage): boolean {
  return m.type === "investigation" && m.what === "card";
}

/** What a workspace message about a board says changed when the plan may show it otherwise: one was started (it says
 * nothing), its title or its status changed, or a TTP report on it was drafted, edited, submitted, withdrawn or
 * decided. */
const PLAN_CHANGES: ReadonlySet<unknown> = new Set([undefined, "board", "status", "ttp"]);

/** A workspace message saying that something the team's plan shows of one of its boards may have changed. */
export function isPlanChange(m: LiveMessage): boolean {
  return m.type === "investigation" && PLAN_CHANGES.has(m.what);
}

export function useWorkspaces(): UseQueryResult<Workspace[]> {
  return useQuery({
    queryKey: qk.workspaces,
    queryFn: () => api.get<Workspace[]>("/workspaces"),
    staleTime: STALE_LIST_MS,
  });
}

/** How often the coach status is read again: every two seconds while the coach is answering the person's
 * question (so the line clears soon after the answer), else every half minute. */
const COACH_BUSY_POLL_MS = 2_000;
const COACH_IDLE_POLL_MS = 30_000;

/** What `coachBusy` reads of the coach status query: a query's result, or its state. */
export interface CoachStatusRead {
  data: CoachStatus | undefined;
  status: QueryStatus;
}

/** Whether the coach is still answering the person's question: while the status says so, until the time it stops
 * holding them (`busy.until`), and not once the status can't be read (a failed read keeps the last status, busy
 * and all, which would hold the page busy for good). */
export function coachBusy(q: CoachStatusRead, now = Date.now()): boolean {
  const busy = q.data?.busy;
  return !!busy && q.status !== "error" && now < Date.parse(busy.until);
}

export function useCoachStatus(): UseQueryResult<CoachStatus> {
  return useQuery({
    queryKey: qk.coachStatus,
    queryFn: () => api.get<CoachStatus>("/me/coach"),
    refetchInterval: (q) => (coachBusy(q.state) ? COACH_BUSY_POLL_MS : COACH_IDLE_POLL_MS),
  });
}

/** The person's coach as the page shows it. */
export interface MyCoach {
  status: CoachStatus | undefined;
  /** Whether it is still answering their question (`coachBusy`). */
  busy: boolean;
}

/** The person's coach status, and whether it is still answering their question. The page draws again when the busy
 * time is up, so the line and the badge clear then even with no new read (offline, reads are paused). */
export function useMyCoach(): MyCoach {
  const q = useCoachStatus();
  const busy = coachBusy(q);
  const until = q.data?.busy?.until;
  const [checks, checkAgain] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!busy || !until) return undefined;
    // Checked again after each wait, at the latest every half minute: a clock that moved can wake it early, and a
    // timer can't wait past about 24 days.
    const timer = setTimeout(checkAgain, Math.min(Date.parse(until) - Date.now(), COACH_IDLE_POLL_MS));
    return () => clearTimeout(timer);
  }, [busy, until, checks]);
  return { status: q.data, busy };
}

export function useBoard(id: string): UseQueryResult<BoardHeader> {
  return useQuery({ queryKey: qk.board(id), queryFn: () => api.get<BoardHeader>(`/investigations/${id}`) });
}

export function useCards(id: string): UseQueryResult<Card[]> {
  return useQuery({ queryKey: qk.cards(id), queryFn: () => api.get<Card[]>(`/investigations/${id}/cards`) });
}

export function useEvents(id: string): UseQueryResult<TimelineEvent[]> {
  return useQuery({ queryKey: qk.events(id), queryFn: () => api.get<TimelineEvent[]>(`/investigations/${id}/events`) });
}

export function useObservables(id: string): UseQueryResult<InvestigationObservable[]> {
  return useQuery({
    queryKey: qk.observables(id),
    queryFn: () => api.get<InvestigationObservable[]>(`/investigations/${id}/observables`),
  });
}

export function useEvidence(id: string): UseQueryResult<Evidence[]> {
  return useQuery({ queryKey: qk.evidence(id), queryFn: () => api.get<Evidence[]>(`/investigations/${id}/evidence`) });
}

export function useTTPReports(invId: string): UseQueryResult<TTPReportRow[]> {
  return useQuery({
    queryKey: qk.ttps(invId),
    queryFn: () => api.get<TTPReportRow[]>(`/investigations/${invId}/ttp-reports`),
  });
}

/** One TTP report; idle until there is an id. */
export function useTTPReport(id: string | null | undefined): UseQueryResult<TTPReport> {
  return useQuery({
    queryKey: qk.ttp(id || ""),
    queryFn: () => api.get<TTPReport>(`/ttp-reports/${id}`),
    enabled: !!id,
  });
}

export function useWorkspaceTTPs(ws: string): UseQueryResult<TTPReportRow[]> {
  return useQuery({ queryKey: qk.wsTtps(ws), queryFn: () => api.get<TTPReportRow[]>(`/workspaces/${ws}/ttp-reports`) });
}

export function useAdjacent(id: string): UseQueryResult<Adjacent[]> {
  return useQuery({ queryKey: qk.adjacent(id), queryFn: () => api.get<Adjacent[]>(`/investigations/${id}/adjacent`) });
}

export function useActionRequests(id: string): UseQueryResult<ActionRequest[]> {
  return useQuery({
    queryKey: qk.actions(id),
    queryFn: () => api.get<ActionRequest[]>(`/investigations/${id}/action-requests`),
  });
}

export function useSystems(ws: string): UseQueryResult<System[]> {
  return useQuery({
    queryKey: qk.systems(ws),
    queryFn: () => api.get<System[]>(`/workspaces/${ws}/systems`),
    staleTime: STALE_SYSTEMS_MS,
  });
}

/** One system's hub; idle until there is an id. */
export function useSystem(id: string | null | undefined): UseQueryResult<SystemHub> {
  return useQuery({
    queryKey: qk.system(id || ""),
    queryFn: () => api.get<SystemHub>(`/systems/${id}`),
    enabled: !!id,
  });
}

export function useMergeSuggestions(ws: string): UseQueryResult<MergeSuggestion[]> {
  return useQuery({
    queryKey: qk.mergeSuggestions(ws),
    queryFn: () => api.get<MergeSuggestion[]>(`/workspaces/${ws}/systems/merge-suggestions`),
  });
}

/** Known values for the classifier's "already in this workspace" boost. */
export function useKnownIndex(ws: string): UseQueryResult<Known> {
  return useQuery({
    queryKey: qk.obsIndex(ws),
    queryFn: async () => {
      const r = await api.get<{ items: [string, string | null, string][] }>(`/workspaces/${ws}/observables/index`);
      return knownIndex(r.items);
    },
    staleTime: STALE_LIST_MS,
  });
}

export function useThreatActors(): UseQueryResult<ThreatActor[]> {
  return useQuery({
    queryKey: qk.actors,
    queryFn: () => api.get<ThreatActor[]>("/threat-actors"),
    staleTime: STALE_LIST_MS,
  });
}

export function useTemplates(): UseQueryResult<TTPTemplate[]> {
  return useQuery({
    queryKey: qk.templates,
    queryFn: () => api.get<TTPTemplate[]>("/ttp-templates"),
    staleTime: STALE_CATALOG_MS,
  });
}

export function useCopReleases(ws: string): UseQueryResult<WorkspaceRelease[]> {
  return useQuery({
    queryKey: qk.copReleases(ws),
    queryFn: () => api.get<WorkspaceRelease[]>(`/workspaces/${ws}/cop/releases`),
    staleTime: STALE_LIST_MS,
  });
}

export function useTechniques(): UseQueryResult<Technique[]> {
  return useQuery({
    queryKey: qk.techniques,
    queryFn: () => api.get<Technique[]>("/techniques"),
    staleTime: STALE_CATALOG_MS,
  });
}

export function useActionTypes(): UseQueryResult<ActionType[]> {
  return useQuery({
    queryKey: qk.actionTypes,
    queryFn: () => api.get<ActionType[]>("/action-types"),
    staleTime: STALE_CONFIG_MS,
  });
}

export function useInvestigations(ws: string): UseQueryResult<Investigation[]> {
  return useQuery({
    queryKey: qk.list(ws),
    queryFn: () => api.get<Investigation[]>(`/workspaces/${ws}/investigations`),
  });
}

/** The network map with the given line layers (comma-separated). */
export function useMap(ws: string, layers = "ttp,events"): UseQueryResult<MapData> {
  return useQuery({
    queryKey: [...qk.map(ws), layers],
    queryFn: () => api.get<MapData>(`/workspaces/${ws}/map?layers=${layers}`),
  });
}

/** GET /systems/{id}/events. */
export interface SystemEvents {
  system: { id: string; label: string; band: string; role: string };
  events: TimelineEvent[];
}

/** GET /systems/{id}/events: chronological events on a system and its aliases. */
export function useSystemEvents(id: string | null | undefined): UseQueryResult<SystemEvents> {
  return useQuery({
    queryKey: qk.systemEvents(id || ""),
    queryFn: () => api.get<SystemEvents>(`/systems/${id}/events`),
    enabled: !!id,
  });
}

/** The workspace's subnets; with `enabled` false nothing is fetched (a picker that offers none). */
export function useSubnets(ws: string, enabled = true): UseQueryResult<Subnet[]> {
  return useQuery({
    queryKey: qk.subnets(ws),
    queryFn: () => api.get<Subnet[]>(`/workspaces/${ws}/environment/subnets`),
    staleTime: STALE_LIST_MS,
    enabled,
  });
}

/** A COP release diff row as the API returns it (new rows may name the local system an
 * identifier already matches; changed rows list per-field changes). */
export interface DiffRow extends Omit<ReleaseDiffRow, "changes"> {
  matches_system?: { id: string; label: string } | null;
  changes?: DiffChange[];
}

/** One field's change in a diff row; the values are whatever the field holds. */
export interface DiffChange {
  field: string;
  release?: unknown;
  last_import?: unknown;
  local?: unknown;
  locally_edited?: boolean;
  // older shape
  from?: unknown;
  to?: unknown;
  local_edit?: boolean;
}

/** GET /workspaces/{ws}/cop/releases/{rid}/diff. */
export interface CopDiff extends Omit<ReleaseDiff, "systems"> {
  systems: DiffRow[];
}

/** A COP release compared with this workspace; idle until there is a release id. */
export function useCopDiff(ws: string, rid: string | null | undefined): UseQueryResult<CopDiff> {
  return useQuery({
    queryKey: qk.copDiff(ws, rid || ""),
    queryFn: () => api.get<CopDiff>(`/workspaces/${ws}/cop/releases/${rid}/diff`),
    enabled: !!rid,
  });
}

/** Everything that shows systems: invalidated after a system edit, merge, split or import.
 * Board data is included because events and TTP reports carry system labels. */
export function systemKeys(ws: string): QueryKey[] {
  return [
    qk.systems(ws),
    ["system"],
    ["system-events"],
    qk.map(ws),
    qk.mergeSuggestions(ws),
    qk.env(ws),
    qk.subnets(ws),
    qk.obsIndex(ws),
    qk.copReleases(ws),
    ["cop-diff"],
    ["events"],
    ["ttp"],
    ["observables"],
    ["adjacent"],
  ];
}

/** Invalidate the given keys; a failed refetch shows on the query that made it. */
function invalidateAll(qc: ReturnType<typeof useQueryClient>, keys: QueryKey[]): void {
  for (const k of keys) void qc.invalidateQueries({ queryKey: k });
}

/** A function that refetches everything showing this workspace's systems. Its promise settles once they
 * have reloaded (or failed to): an action awaits it to keep its button busy until the screen shows the
 * change, so a second click can't repeat it. */
export function useInvalidateSystems(ws: string): () => Promise<void> {
  const qc = useQueryClient();
  return async () => {
    await Promise.all(systemKeys(ws).map((k) => qc.invalidateQueries({ queryKey: k })));
  };
}

/** Board URL for a TTP report: `?ttp=` opens its drawer. */
export function ttpHref(ws: string, investigationId: string, ttpId: string): string {
  return `/w/${ws}/i/${investigationId}?ttp=${encodeURIComponent(ttpId)}`;
}

/** Links on a replay's description card (plain anchors, so full paths): the team's boards and
 * their evidence, which every member may open. */
export function boardHref(ws: string, investigationId: string): string {
  return `/app/w/${ws}/i/${investigationId}`;
}
export function evidenceHref(id: string): string {
  return `/v1/evidence/${id}/download?inline=true`;
}

/** A function that refetches a board, and with `ws` the workspace data its edits touch. */
export function useInvalidateBoard(id: string, ws?: string): () => void {
  const qc = useQueryClient();
  return () => invalidateAll(qc, [...boardKeys(id), ...(ws ? workspaceKeys(ws) : [])]);
}

export type { Keyframes, TimelineEvent, Gap };

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";
/** The forms the server reads times in (boards/timestamps.py), loosely: ISO, syslog ("Sep 25 08:41:12"),
 * RFC 2822 mail headers ("25 Sep 2026 08:41:12"), Apache access logs ("01/Oct/2026:10:00:00"), month
 * first with a year ("Oct 01 2026 10:00"), and epoch seconds or milliseconds under a time key.
 * `timestamp_vectors.json`, shared with the backend's tests, pins where the two differ. */
const TS_RX = new RegExp(
  [
    String.raw`\b\d{4}[-/]\d{2}[-/]\d{2}[Tt ]\d{2}:\d{2}`,
    String.raw`\b${MONTH}\s{1,2}\d{1,2}\s\d{2}:\d{2}:\d{2}\b`,
    String.raw`\b\d{1,2}\s+${MONTH}\s+\d{4}\s+\d{2}:\d{2}`,
    String.raw`\b\d{1,2}/${MONTH}/\d{4}:\d{2}:\d{2}:\d{2}`,
    String.raw`\b${MONTH}\s{1,2}\d{1,2},?\s+\d{4}\s+\d{2}:\d{2}`,
    String.raw`(?<![\w@.])["']?(?:@timestamp|timestamp|_time|ts|time)["']?\s*[=:]\s*["']?(?:\d{13}|\d{10}(?:\.\d{1,9})?)(?![\d.])`,
  ].join("|"),
);

/** Whether pasted text carries a timestamp the server reads (see `TS_RX`). */
export function hasTimestamp(text: string): boolean {
  return TS_RX.test(text);
}

/** The Intel cell's latest published brief of each actor, as a team reads them (SPEC 2.12). */
export function useTeamBriefs(): UseQueryResult<TeamBrief[]> {
  return useQuery({ queryKey: qk.briefs, queryFn: () => api.get<TeamBrief[]>("/actor-briefs") });
}
