// Admin API shapes and queries (backend/bluemeld/admin/router.py).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { OrgSettings } from "@shared/types";

/** TLP markings, least restricted first, for when the organization's options haven't loaded. */
export const TLP_LEVELS = ["CLEAR", "GREEN", "AMBER", "AMBER+STRICT", "RED"];

export interface OrgOptions {
  coach_modes: string[];
  model_policies: string[];
  tlp: string[];
  scopes: string[];
  webhook_events: string[];
  roles: { workspace: string[]; org: string[] };
  ioc_modes: OrgSettings["ioc_mode"][];
  network_models: OrgSettings["network_model"][];
  management_views: OrgSettings["management_view"][];
  /** A new local password's least length (the server also refuses common passwords). */
  password_min_chars?: number;
  /** The Claude models an admin may choose for a task (SPEC 3.3). */
  models?: { id: string; label: string }[];
  /** The tasks an admin may choose a model for, with the model each asks when none is chosen. */
  model_tasks?: { task: string; label: string; default: string }[];
  /** The coach's model answers per person when an admin hasn't set them, and the most each may be (SPEC 5). */
  coach_allowance?: { per_hour: number; per_day: number; max_per_hour: number; max_per_day: number };
}

export interface AdminOrg {
  id: string;
  name: string;
  slug: string;
  labels: Record<string, string>;
  labels_override: Record<string, string>;
  coach_mode: string;
  coach_mode_locked: boolean;
  coach_paused: boolean;
  model_policy: string;
  pii_redaction: boolean;
  retention_days: number | null;
  legal_hold: boolean;
  attack_version: string;
  /** The largest ATT&CK bundle the server's import takes, in MB (BLUEMELD_MAX_ATTACK_IMPORT_MB). */
  attack_import_max_mb?: number;
  /** The most internal DNS suffixes the organization keeps (`settings.internal_domains`, SPEC 3.11). */
  internal_domains_max: number;
  allow_restricted_html_export: boolean;
  local_accounts: boolean;
  /** Boards show the what's-next strip to the team (SPEC Part 9). */
  next_steps_strip: boolean;
  /** The Intel lead may approve an urgent action request on the incident commander's word (SPEC 2.9). */
  intel_lead_approves_urgent: boolean;
  /** Whoever raised an action request may also decide on it (SPEC 2.9). */
  allow_self_approval: boolean;
  oidc_configured: boolean; // the server has BLUEMELD_OIDC_*; local accounts can be turned off only then
  /** When the incident was archived read-only, and by whom (null when the command line did it); both null while
   * it is live (SPEC 2.20). */
  archived_at: string | null;
  archived_by_name: string | null;
  /** The marking a close-out package is handled at: the most restricted of any version; null with no version (SPEC 4.17). */
  close_out_marking: string | null;
  settings: Partial<OrgSettings> & {
    replay_cluster_window_s?: number | null;
    internal_domains?: string[];
    /** The coach's model answers per person per hour and per day; 0 is no limit (SPEC 5). */
    coach_model_per_hour?: number | null;
    coach_model_per_day?: number | null;
    /** The model an admin chose per task; a task left out asks its default. */
    models?: Record<string, string>;
    /** Whether the team sees why the question bank asked each question (SPEC 5). */
    coach_show_reasons?: boolean | null;
    [k: string]: unknown;
  };
  options: OrgOptions;
}

export interface Stage {
  id?: string;
  position?: number;
  key: string;
  label: string;
  kind: "internal" | "external";
  owner_role: string | null;
  service_client_id: string | null;
  may_approve_actions: boolean;
}

export interface AdminUser {
  id: string;
  display_name: string;
  email: string;
  active: boolean;
  tlp_clearance: string;
  executor_groups: string[];
  roles: { role: string; workspace_id: string | null }[];
  sso: boolean;
  has_password: boolean;
  last_login_at: string | null;
}

export interface AdminWorkspace {
  id: string;
  name: string;
  slug: string;
  code: string; // prefix on the team's report keys; fixed once it has reports
  coach_mode: string | null;
  members: number;
  reports: number;
}

export interface ApiClientRow {
  id: string;
  name: string;
  scopes: string[];
  workspace_ids: string[];
  active: boolean;
  created_at: string;
}

export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  kind: "generic" | "slack" | "teams";
  event_types: string[];
  urgent_only: boolean;
  active: boolean;
  recent: { id: number; status: string; attempts: number; response_status: number | null; error: string | null }[];
}

export interface ActionTypeRow {
  id?: string;
  key: string;
  label: string;
  platform: string;
  executor_group: string;
  target_kind: string;
  enabled: boolean;
  needs_customer_approval: boolean;
}

export interface AuditRow {
  id: number;
  action: string;
  actor_id: string | null;
  actor_name: string;
  actor_kind: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface AgentLogRow {
  id: number;
  agent: string;
  trigger: string;
  mode: string | null;
  model: string | null;
  prompt_hash: string;
  status: string;
  guard_hits: { rule: string; detail?: string; match?: string }[];
  regenerations: number;
  error: string | null;
  investigation_id: string | null;
  /** The team's name, for an exchange on its plan (which names no investigation). */
  workspace_name: string | null;
  created_at: string;
  response: string;
  /** Why the question bank asked each question; empty for a model's answer. */
  reasons?: string[];
}

// Mirrors DEFAULT_LABELS in backend/bluemeld/core/models.py; used to show what a blank
// override falls back to and to send only real overrides.
export const DEFAULT_LABELS: Record<string, string> = {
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

export const LABEL_CONCEPTS: { key: string; hint: string }[] = [
  { key: "workspace", hint: "A team's private board space" },
  { key: "workspaces", hint: "Plural of the above" },
  { key: "investigator", hint: "Someone who works an investigation" },
  { key: "intel_cell", hint: "The review cell (e.g. Fusion cell, CTIA cell)" },
  { key: "management", hint: "The deciding stage" },
  { key: "gold", hint: "Tool specialists and remediation executors" },
  { key: "bulletin", hint: "A release from the Intel cell" },
  { key: "bulletins", hint: "Plural of the above" },
  { key: "investigation", hint: "A team's working board; it produces TTP reports" },
  { key: "investigations", hint: "Plural of the above" },
  { key: "external_stage", hint: "A stage owned by another service" },
];

export const ROLE_LABELS: Record<string, string> = {
  investigator: "Investigator",
  lead: "Lead",
  intel: "Intel",
  intel_lead: "Intel lead",
  management: "Management",
  gold: "Gold",
  admin: "Admin",
};

/** A custom observable type that people added from the tag menu (GET /observable-types). */
export interface CustomType {
  key: string;
  label: string;
  created_at: string;
  uses: number;
}

/** Query keys for the admin bundle; every admin query lives under "admin". */
export const keys = {
  org: ["admin", "org"],
  pipeline: ["admin", "pipeline"],
  users: ["admin", "users"],
  workspaces: ["admin", "workspaces"],
  clients: ["admin", "api-clients"],
  webhooks: ["admin", "webhooks"],
  actions: ["admin", "action-types"],
  observableTypes: ["admin", "observable-types"],
};

export function useOrg(): UseQueryResult<AdminOrg> {
  return useQuery({ queryKey: keys.org, queryFn: () => api.get<AdminOrg>("/admin/organization") });
}

export function usePipeline(): UseQueryResult<Stage[]> {
  return useQuery({ queryKey: keys.pipeline, queryFn: () => api.get<Stage[]>("/admin/pipeline") });
}

export function useUsers(): UseQueryResult<AdminUser[]> {
  return useQuery({ queryKey: keys.users, queryFn: () => api.get<AdminUser[]>("/admin/users") });
}

export function useWorkspaces(): UseQueryResult<AdminWorkspace[]> {
  return useQuery({ queryKey: keys.workspaces, queryFn: () => api.get<AdminWorkspace[]>("/admin/workspaces") });
}

export function useClients(): UseQueryResult<ApiClientRow[]> {
  return useQuery({ queryKey: keys.clients, queryFn: () => api.get<ApiClientRow[]>("/admin/api-clients") });
}

export function useWebhooks(): UseQueryResult<WebhookRow[]> {
  return useQuery({ queryKey: keys.webhooks, queryFn: () => api.get<WebhookRow[]>("/admin/webhooks") });
}

export function useActionTypes(): UseQueryResult<ActionTypeRow[]> {
  return useQuery({ queryKey: keys.actions, queryFn: () => api.get<ActionTypeRow[]>("/admin/action-types") });
}

export function useObservableTypes(): UseQueryResult<CustomType[]> {
  return useQuery({ queryKey: keys.observableTypes, queryFn: () => api.get<CustomType[]>("/observable-types") });
}
