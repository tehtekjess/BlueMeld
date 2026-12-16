// API shapes (mirrors backend/bluemeld/serialize.py and the routers). Data model v2:
// Systems, Investigations, Events, TTP Reports, Observables, Evidence, Threat Actors, COP.

/** The organization's names for its roles and things. The backend (`Organization.labels()`) fills
 * every key below with its default, and passes through any other key an override stored. */
export interface Labels {
  workspace: string;
  workspaces: string;
  investigator: string;
  intel_cell: string;
  management: string;
  gold: string;
  bulletin: string;
  bulletins: string;
  investigation: string;
  investigations: string;
  external_stage: string;
  [key: string]: string;
}
export type Tlp = "CLEAR" | "GREEN" | "AMBER" | "AMBER+STRICT" | "RED";

export interface OrgSettings {
  ioc_mode: "fusion_confirms" | "review_cell";
  network_model: "separate_enclaves" | "shared_network";
  management_view: ManagementView;
}

/** What Management sees of the teams' boards: the boards its reports rely on, or every board live (SPEC 3.12). */
export type ManagementView = "reviewed" | "live";

/** A board in Management's list (GET /management/investigations): enough to find and open it, not its texts. */
export type ManagementBoard = Pick<
  Investigation,
  "id" | "number" | "workspace_id" | "title" | "status" | "raw_status" | "last_activity_at"
> & { workspace_name: string };

/** The organization's settings as the board header carries them. */
export interface BoardSettings extends OrgSettings {
  /** The board shows its what's-next strip; an admin can hide it for everyone (Admin, Organization). */
  next_steps: boolean;
}

export interface Me {
  user: {
    id: string;
    name: string;
    email: string;
    tlp_clearance: string;
    kind: string;
    /** False folds the board's advanced tools into More (PATCH /me); service accounts are always false. */
    show_advanced_tools: boolean;
  };
  org: {
    id: string;
    name: string;
    slug: string;
    labels: Labels;
    coach_mode: string;
    model_policy: string;
    coach_paused: boolean;
    management_view: ManagementView;
    /** The Intel lead may approve an urgent action request before endorsing it (SPEC 2.9). */
    intel_lead_approves_urgent: boolean;
    /** Whoever raised (or resubmitted) an action request may decide on it (SPEC 2.9). */
    allow_self_approval: boolean;
    /** Its DNS suffixes: a name under one is its machine, not a public domain (SPEC 3.11). */
    internal_domains: string[];
    /** When the incident was archived read-only; null while it is live (SPEC 2.20). */
    archived_at: string | null;
  };
  roles: string[];
  org_roles: string[];
  workspaces: { id: string; name: string; slug: string; code: string; roles: string[] }[];
  executor_groups: string[];
  csrf_token: string | null;
  apps: AppKey[];
  observable_types: { key: string; label: string }[]; // the organization's custom observable types
  /** Each profile picture in the organization, by person: its version (SPEC 4.26). Empty for a service account. */
  pictures: Record<string, string>;
}

export type AppKey = "investigator" | "intel" | "management" | "gold" | "admin";

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  code: string; // prefix on the team's report keys (BLUE1-T3)
  coach_mode: string | null;
}

/** What waits for Management or the Intel cell on the teams' plans (SPEC 2.21): for each kind, the teams by id. */
export interface PlansWaiting {
  /** The teams whose working theory has a change waiting for approval. */
  theory: string[];
  /** The teams with a hypothesis, or a change to one, waiting for approval. */
  hypotheses: string[];
  /** The teams with a question, or a change to one, waiting for approval. */
  questions: string[];
}

/** GET /teams: a team's name, report code, and colour slot (shared/teams.tsx). */
export interface Team {
  id: string;
  name: string;
  code: string;
  color: number;
}

/** Display status: `code` is draft | open | closed | merged for investigations, and
 * draft | under_review | returned | accepted | withdrawn for TTP reports. */
export interface TeamStatus {
  code: string;
  label: string;
  stage: string | null;
}

export interface ReturnedFeedback {
  stage_label: string;
  stage_key?: string;
  feedback: string;
  questions: string[];
  at: string;
  version?: number | null;
  after_accept?: boolean;
  recall?: boolean;
}

// ---- investigations ----------------------------------------------------------------

/** Someone on a board: POST /investigations/{id}/presence, and the `presence` live message. */
export interface BoardPresence {
  user_id: string;
  name: string;
  card_id: string | null; // the card they are editing
  at: number; // their last heartbeat, in epoch seconds
}

export interface TtpCounts {
  total: number;
  draft: number;
  under_review: number;
  returned: number;
  accepted: number;
  techniques: string[];
}

export interface Investigation {
  id: string;
  number: number;
  workspace_id: string;
  workspace_name?: string;
  title: string;
  summary: string;
  management_summary: string;
  assessment: string;
  assessment_confidence: string | null;
  origin: string;
  origin_detail: string | null;
  bulletin_id: string | null;
  status: TeamStatus;
  raw_status: "draft" | "open" | "closed" | "merged";
  opened_by: string | null;
  opened_at: string;
  last_activity_at: string;
  closed_at: string | null;
  merged_into_id: string | null;
  legal_hold?: boolean;
  // list rows
  hypothesis?: string | null;
  observable_count?: number;
  event_count?: number;
  members?: { user_id: string; name: string }[];
  pending_action_requests?: number;
  techniques?: string[];
  ttp_counts?: TtpCounts;
}

/** A stored gap row (review_gaps): template/rubric gaps at submit, version gaps at forward. */
export interface Gap {
  id: string;
  source: "template" | "rubric" | "version" | "coach";
  code: string;
  text: string;
  blocking: boolean;
  target_type: string | null;
  target_id: string | null;
  waived: boolean;
  waiver_reason: string | null;
  /** Who waived it (user id), and their name on a TTP report's `stored_gaps`. */
  waived_by?: string | null;
  waived_by_name?: string | null;
  open: boolean;
  waivable: boolean;
}

/** A version-check item. Reading the draft computes the check without storing it, so an item
 * the lead's save has not stored yet has no id. */
export type DraftGap = Omit<Gap, "id"> & { id: string | null };

/** A live gap computed from the template (id is null until stored). */
export interface LiveGap {
  id: string | null;
  code: string;
  text: string;
  blocking: boolean;
  source: string;
  target_type: string | null;
  target_id: string | null;
  waived: boolean;
  waiver_reason: string | null;
  waivable?: boolean; // false: never waived (the technique)
}

export interface Permissions {
  team: boolean;
  lead: boolean;
  intel: boolean;
  intel_lead: boolean;
  gold: boolean;
  /** Link the board to another, open or closed (the team or the Intel cell). */
  can_link: boolean;
  can_post: boolean;
  can_edit: boolean;
  can_report_ttp: boolean;
  can_reopen: boolean;
  can_close: boolean;
  can_merge: boolean;
  can_raise_action: boolean;
  can_tombstone: boolean;
  can_mark_management_visible: boolean;
  /** A lead of the team, or an admin: place or lift the board's legal hold. */
  can_legal_hold?: boolean;
}

/** Who placed a board's legal hold, and when (unknown for a hold an earlier release set). */
export interface LegalHoldPlaced {
  by_name: string | null;
  at: string | null;
}

export interface BoardHeader {
  investigation: Investigation;
  workspace: Workspace | null;
  members: { user_id: string; name: string }[];
  opened_by_name: string | null;
  links: {
    id: number;
    relation: string;
    direction: "in" | "out";
    note: string;
    created_by_kind: string;
    other: { id: string | null; number: number | null; title: string; status: string | null; workspace_id?: string };
  }[];
  hypothesis: { id: string; text: string; tactic: string | null; attack_id: string | null; created_at: string } | null;
  ttp_counts: TtpCounts;
  pending_action_requests: number;
  open_assistance_requests: number;
  permissions: Permissions;
  /** The incident is archived, so the board is read-only for everyone (SPEC 2.20). */
  archived: boolean;
  /** Set while the board is on legal hold. */
  legal_hold_placed?: LegalHoldPlaced | null;
  adjacent_count: number;
  coach: { mode: string; enabled: boolean; paused: boolean };
  labels: Labels;
  settings: BoardSettings;
}

export interface InvestigationRef {
  id: string;
  number: number;
  title: string;
  status?: string;
  workspace_id?: string;
}

// ---- observables -------------------------------------------------------------------

export type IocState = "unassessed" | "candidate" | "yes" | "no";

export interface Chip {
  type: string;
  subtype: string | null;
  value: string;
  start: number;
  end: number;
  source: "auto" | "manual";
  confirmed: boolean;
  observable_id: string | null;
  ioc: IocState | null;
}

export interface ObservableRef {
  observable_id: string;
  type: string;
  subtype: string | null;
  label?: string;
  value: string;
  ioc: IocState;
}

export interface Observable {
  id: string;
  type: string;
  subtype: string | null;
  label: string; // subtype label from the taxonomy, e.g. "IPv4"
  value: string;
  ioc: IocState;
  ioc_by_role: string | null;
  ioc_note: string;
  common: boolean;
  first_seen: string;
}

/** GET /investigations/{id}/observables row. */
export interface InvestigationObservable extends Observable {
  observable_id: string;
  mark: "observed" | "derived" | "hypothesized";
  evidence_ids: string[];
  note: string;
  added_at: string;
  /** How many other boards the caller may read have it. */
  other_investigations: number;
  /** Those boards, open ones first and then the most recently active: the first 20 of them. */
  other_boards: (InvestigationRef & { status: string })[];
  system: { id: string; label: string } | null;
  /** How the value relates to others ("resolves to"), oldest first. */
  relations: ObservableRelation[];
}

/** GET /workspaces/{id}/observables row: a value of the workspace and how many boards confirm it. */
export interface WorkspaceObservable extends Observable {
  investigations: number;
}

export type RelationVerb = "resolves_to" | "parent_of" | "contains" | "related_to";

/** A relation of one value to another, seen from the first: `out` when it points from it ("resolves to the
 * other"), `in` when it points to it ("the other resolves to it"). */
export interface ObservableRelation {
  id: number;
  verb: RelationVerb;
  direction: "out" | "in";
  other: Observable;
  evidence_ids: string[];
  note: string;
}

/** GET /observables/{id}. */
export interface ObservableDetail extends Observable {
  system: { id: string; label: string; band: Band } | null;
  relations: ObservableRelation[];
  ttp_reports: TTPReportRow[];
  investigations: (InvestigationRef & { confirmed: boolean })[];
}

// ---- evidence and cards -------------------------------------------------------------

export type EvidenceType = "log" | "screenshot" | "pcap" | "edr" | "email" | "siem_query" | "file" | "note";

export interface Evidence {
  id: string;
  investigation_id: string;
  kind: "text" | "image" | "file";
  /** Usually an EvidenceType, but the server may send others. */
  evidence_type: string;
  filename: string | null;
  mime: string;
  size: number;
  sha256: string;
  caption: string;
  uploaded_by: string | null;
  uploaded_by_name?: string | null;
  created_at: string;
  tombstoned: boolean;
  tombstoned_at: string | null;
  tombstone_reason?: string | null;
  management_visible: boolean;
  card_id: string | null;
  referenced_by?: string[]; // "event:<id>", "observable:<id>", "ttp_report:<id>", ...
  text?: string | null;
  has_text?: boolean; // readable text the board can suggest events from (an uploaded .log, .csv, …)
  vetted?: boolean; // management live view
  released?: boolean; // management live view: content downloadable
}

export type CardKind =
  | "note"
  | "excerpt"
  | "image"
  | "file"
  | "event"
  | "hypothesis"
  | "intel"
  | "gold"
  | "coach"
  | "system"
  | "query"
  | "check"
  | "management";

export interface Card {
  id: string;
  investigation_id: string;
  kind: CardKind;
  author_id: string | null;
  author_name: string | null;
  author_role: string;
  body: string;
  evidence: Evidence | null;
  event_id: string | null;
  ttp_report_id: string | null;
  reply_to_id: string | null;
  pinned: boolean;
  tags: string[];
  /** query: {platform, span_from?, span_to?, link?}; check: CheckMeta; management: {suggestion?: Suggestion,
   * version_id}; system: {type, ...} */
  meta: Record<string, unknown>;
  chips: Chip[];
  created_at: string;
  updated_at: string;
  locked_by: string | null;
  locked_by_name: string | null;
  /** How many earlier texts the card's edit history keeps: 0 for a card never edited (Management's live view:
   * also 0 on text evidence, whose history it may not read). */
  revision_count: number;
  /** Management's live view: the card is text evidence, so its body (the raw text) is not sent. */
  text_withheld?: boolean;
}

/** What came of a check: the search found nothing, or it couldn't be run. */
export type CheckOutcome = "nothing_found" | "could_not_check";
/** Why a check couldn't be run. */
export type CheckReason = "no_data" | "no_telemetry" | "no_access" | "other";

/** Card.meta of a check: where it looked, and what came of it. Times are ISO in UTC; "" or null when not given. */
export interface CheckMeta {
  platform: string;
  query: string;
  span_from: string | null;
  span_to: string | null;
  data_source: string;
  outcome: CheckOutcome;
  /** Null for a check that found nothing. */
  reason: CheckReason | null;
  /** What stopped a check for the reason "other"; it may add to any other reason. */
  reason_text: string;
}

/** The body of `POST /investigations/{id}/checks`. */
export interface CheckBody {
  what: string;
  platform: string;
  query: string;
  span_from: string | null;
  span_to: string | null;
  data_source: string;
  outcome: CheckOutcome;
  reason: CheckReason | null;
  reason_text: string;
}

/** GET /cards/{id}/revisions: a card's editing sessions, newest first, and its text now. Each session's earlier
 * text is followed by the next newer one's, and the newest by the text now. */
export interface CardHistory {
  card_id: string;
  body: string;
  deleted_at: string | null;
  revisions: CardRevision[];
  /** The reader leads the card's team, so may forget its history (DELETE /cards/{id}/revisions). */
  can_forget: boolean;
}

/** One editing session of a card: its text before the session, and who edited it when. */
export interface CardRevision {
  id: string;
  body: string;
  edited_by: string | null;
  /** The editor's name as it was shown when they edited. */
  edited_by_name: string;
  edited_at: string;
}

/** Card.meta.suggestion on a Management comment: tie or untie an observable on a report. */
export interface Suggestion {
  type: "tie_observable" | "untie_observable";
  observable_id: string;
  value: string;
  observable_type: string;
  field_key: string; // "" = general support
  ttp_report_id: string;
  status: "open" | "applied" | "declined";
  resolved_by?: string;
  resolved_by_name?: string;
  note?: string;
  at?: string;
}

// ---- systems ------------------------------------------------------------------------

export type Band = "red" | "grey" | "blue";
export type NodeState = "untouched" | "touched" | "compromised" | "contained";
export type SystemKind = "host" | "vm" | "container" | "network_device" | "service" | "unknown";

/** A system as it appears on an event or TTP report. */
export interface SystemRef {
  system_id: string;
  label: string;
  band: Band;
  kind: string;
  role?: string; // TTP report role: source | target | affected
  role_label?: string;
}

export interface SystemIdentifier {
  observable_id: string;
  type: string;
  subtype: string | null;
  value: string;
  ioc: IocState;
}

/** A workspace or COP subnet on a map or in a replay. */
export interface Subnet {
  id: string;
  cidr: string;
  name: string;
  /** Its space. Missing from a replay or COP release recorded before subnets had one: read `is_blue`
   * then (`shared/map/subnetTiles.ts`, `subnetBand`). */
  band?: Band;
  /** Read-only, kept for integrations written before `band`: true only for blue space. */
  is_blue: boolean;
  zone?: string;
}

export interface System {
  id: string;
  label: string;
  /** Usually a SystemKind, but the server may send others. */
  kind: string;
  device_type: string; // "" means inferred from role, name, and kind
  band: Band;
  band_locked: boolean;
  role: string;
  owner: string;
  criticality: string;
  notes: string;
  subnet_id: string | null;
  subnet: { id: string; cidr: string; name: string } | null;
  runs_on_id: string | null;
  merged_into_id: string | null;
  cop_system_id: string | null;
  source: string;
  identifiers: SystemIdentifier[];
  first_seen: string | null;
  aliases?: { id: string; label: string }[]; // systems merged into this one (list route)
}

/** GET /systems/{id}: the system hub. `requested_id` differs from `id` when the requested
 * system was merged into another. */
export interface SystemHub extends System {
  requested_id: string;
  runs_on: { id: string; label: string; kind: string; band: Band } | null;
  guests: { id: string; label: string; kind: string; band: Band }[];
  investigations: (InvestigationRef & { events: number; last_event_at: string | null })[];
  event_count: number;
  ttp_reports: (TTPReportRow & { role: "source" | "target" | "affected" })[];
}

export interface MergeSuggestion {
  systems: { id: string; label: string; band: Band }[];
  reasons: string[];
}

/** 409 body (ApiError.detail) when an identifier already names another system. */
export interface SystemConflict {
  message: string;
  offer: "merge";
  system: { id: string; label: string };
  value: string;
  observable_id: string;
}

// ---- events -------------------------------------------------------------------------

export interface TimelineEvent {
  id: string;
  investigation_id: string;
  occurred_at: string | null;
  precision: string;
  kind: string;
  source: SystemRef | null;
  target: SystemRef | null;
  source_system_id: string | null;
  target_system_id: string | null;
  principal: ObservableRef | null; // user or process
  observables: ObservableRef[];
  description_analyst: string;
  description_management: string | null;
  evidence_ids: string[];
  confidence: string;
  created_via: string;
  card_id: string | null;
  action_request_id: string | null;
  contained_system_ids?: string[] | null; // what the executed action cut off; null when no action is behind it
  created_by: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
  frozen_by?: string | null; // id of the TTP report under review that cites it (team can't edit)
  vetted?: boolean; // system events / management live view
  in_progress?: boolean;
  investigation?: InvestigationRef | null;
}

// ---- threat actors --------------------------------------------------------------------

export type AttributionConfidence = "unknown" | "suspected" | "likely" | "confirmed";

export interface ActorRef {
  id: string;
  name: string;
  kind?: "named" | "cluster" | "unknown";
  curation?: "proposed" | "curated";
  is_default: boolean;
}

export interface ThreatActor extends ActorRef {
  aliases: string[];
  kind: "named" | "cluster" | "unknown";
  curation: "proposed" | "curated";
  proposed_workspace_id: string | null;
  description: string;
  attack_group_id: string | null;
  updated_at: string;
  counts?: { reports: number; accepted: number; pending: number };
}

export interface ActorSummary {
  reports: number;
  techniques: { id: string; name: string; tactics: string[]; reports: number }[];
  blue_systems: number;
  systems: { label: string; workspace_id: string }[];
  workspaces: { id: string; name: string; reports: number }[];
  first_seen: string | null;
  last_seen: string | null;
}

export interface BriefVersion {
  id: string;
  threat_actor_id: string;
  number: number;
  tlp: string;
  change_note: string;
  published_by_name: string | null;
  published_at: string;
  summary: ActorSummary;
  report_count: number;
  /** The Intel lead shared it with the teams too (SPEC 2.12). */
  shared_with_teams?: boolean;
  acknowledged?: boolean; // Management: on the dashboard, the actor profile, and the brief page
  /** reports this (immutable) brief included that now belong to another actor */
  moved?: { ttp_report_id: string; key: string; attack_id: string | null; to: ActorRef }[];
  // full (GET /actor-brief-versions/{id})
  brief_text?: string;
  version_ids?: string[];
  threat_actor?: ThreatActor;
  versions?: Version[];
}

/** GET /threat-actors/{id}. */
export interface ActorProfile extends ThreatActor {
  ttp_reports?: TTPReportRow[]; // team and Intel
  versions?: Version[]; // Management
  summary: ActorSummary;
  brief: { text: string; tlp: string | null; updated_at: string | null } | null;
  brief_versions: BriefVersion[];
}

// ---- TTP reports ----------------------------------------------------------------------

export interface TechniqueRef {
  id: string;
  name: string;
  gloss: string;
  tactics: string[];
}

export interface Completeness {
  required_met: number;
  required_total: number;
  recommended_met: number;
  recommended_total: number;
  percent: number;
}

export type FieldKind = "observable" | "system" | "evidence" | "event" | "support" | "text" | "enum" | "number";

/** A template field definition (GET /ttp-templates, /ttp-templates/resolve). */
export interface TemplateField {
  key: string;
  label: string;
  kind: FieldKind;
  requirement: "required" | "recommended";
  required_group?: string;
  help?: string;
  types?: string[]; // observable fields: observable types; evidence fields: evidence types
  subtypes?: string[];
  multiple?: boolean;
  ioc?: boolean; // observable: IOC hint
  role?: "source" | "target" | "affected"; // system
  min?: number; // evidence / event / support
  options?: string[]; // enum
  context?: string[]; // autofill context words
  unit?: string; // number
}

/** A resolved field on a TTP report, with its current values. */
export interface FormField extends TemplateField {
  satisfied: boolean;
  count: number;
  /** client-side: another field of its one-of group is filled, so this one is not needed */
  covered?: boolean;
  values?: unknown[]; // system: SystemRef[]; observable: ObservableRef[]; text/enum/number: scalars
}

export interface TTPTemplate {
  attack_id: string | null; // null = base template
  name: string;
  fields: TemplateField[];
  updated_at: string;
}

export interface ResolvedTemplate {
  attack_id: string;
  chain: (string | null)[];
  tactics: string[];
  fields: TemplateField[];
}

/** List row (GET /investigations/{id}/ttp-reports, /workspaces/{id}/ttp-reports). */
export interface TTPReportRow {
  id: string;
  key: string; // BLUE1-T7
  number: number;
  attack_id: string | null;
  technique_name: string | null;
  title: string;
  status: TTPStatus;
  workspace_id: string;
  investigation_id: string;
  threat_actor_id: string | null;
  first_seen: string | null;
  current_version_id: string | null;
  status_label?: TeamStatus;
  threat_actor?: ActorRef | null;
  completeness?: Completeness;
  blocking_gaps?: number;
  tactic?: string | null;
  updated_at?: string;
}

export type TTPStatus =
  | "draft"
  | "submitted"
  | "intel_review"
  | "external_review"
  | "with_management"
  | "returned"
  | "accepted"
  | "withdrawn";

export interface TTPReportObservable extends ObservableRef {
  field_key: string; // "" = general support
  field_label: string;
}

/** GET /ttp-reports/{id}. */
export interface TTPReport extends TTPReportRow {
  technique: TechniqueRef | null;
  tactic: string | null;
  tactics: string[];
  behavior: string;
  management_text: string;
  last_seen: string | null;
  precision: string;
  confidence: string;
  threat_actor: ThreatActor | ActorRef | null;
  attribution_confidence: AttributionConfidence;
  attribution_rationale: string;
  attribution_by_role: "team" | "intel";
  intel_assessment: string;
  template_values: Record<string, string | number | null>;
  tlp: string | null;
  status_label: TeamStatus;
  raw_status: TTPStatus;
  editable: boolean;
  under_review: boolean;
  returned_feedback: ReturnedFeedback | null;
  withdrawn_reason: string | null;
  current_version: {
    id: string;
    number: number;
    state: Version["state"];
    tlp: string;
    created_at: string;
    accepted_at: string | null;
  } | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  submitted_at: string | null;
  accepted_at: string | null;
  systems: SystemRef[];
  observables: TTPReportObservable[];
  evidence: Evidence[];
  events: TimelineEvent[];
  fields: FormField[];
  gaps: LiveGap[];
  stored_gaps: Gap[];
  completeness: Completeness;
  investigations: InvestigationRef[];
  /** Per empty observable field: confirmed observables on the investigation that fit it. */
  candidates: Record<string, ObservableRef[]>;
  // Intel view
  stage?: { id: string; key: string; label: string; kind: string } | null;
  held?: boolean;
  version_draft?: Record<string, unknown>;
}

/** GET /intel/queue and /intel/ttp-reports rows. */
export interface IntelTTPRow {
  id: string;
  key: string;
  number: number;
  attack_id: string | null;
  technique: TechniqueRef | null;
  title: string;
  status: TTPStatus;
  status_label: TeamStatus;
  stage: { id: string; key: string; label: string; kind: string } | null;
  held: boolean;
  workspace_id: string;
  workspace_name: string;
  investigation: InvestigationRef | null;
  threat_actor: ActorRef | null;
  attribution_confidence: AttributionConfidence;
  first_seen: string | null;
  submitted_at: string | null;
  updated_at: string;
  tlp: string | null;
  current_version_number: number | null;
  waived_gaps: number;
}

/** A template field's value: text, a number, a choice, or nothing. */
export type TemplateValue = string | number | boolean | null;

/** A frozen TTP report inside a version (Version.snapshot). */
export interface TTPSnapshot {
  id: string;
  key: string;
  number: number;
  attack_id: string | null;
  technique: TechniqueRef | null;
  tactic: string | null;
  title: string;
  behavior: string;
  management_text: string;
  first_seen: string | null;
  last_seen: string | null;
  precision: string;
  confidence: string;
  threat_actor: ActorRef | null;
  attribution_confidence: AttributionConfidence;
  attribution_rationale: string;
  intel_assessment: string;
  /** Absent from snapshots frozen before templates existed. */
  template_values?: Record<string, TemplateValue>;
  systems: SystemRef[];
  observables: TTPReportObservable[];
  evidence: Evidence[];
  events: TimelineEvent[];
  investigations: InvestigationRef[];
  /** Absent from snapshots frozen before reports had fields. */
  fields?: FormField[];
  waived_gaps: unknown[];
  workspace: { id: string; name: string } | null; // Management snapshots of actor_ttps may anonymize
  investigation: InvestigationRef | null;
  counts: Record<string, number>;
}

/** GET /intel/ttp-reports/{id}/version-draft. */
export interface VersionDraft {
  management_text: string;
  tlp: string | null;
  change_note: string;
  snapshot: TTPSnapshot;
  events: TimelineEvent[];
  evidence: Evidence[];
  check: DraftGap[];
  blocking: number;
  next_number: number;
  previous: Version | null;
  /** Where a forward from the Intel cell goes (null: the Intel cell is the last stage). */
  next_stage: { key: string; label: string; kind: string; owner_role: string | null } | null;
  /** False when the next stage is external: forwarding there creates no version. */
  creates_version: boolean;
}

// ---- versions (Management's product) ---------------------------------------------------

export interface Version {
  id: string;
  ttp_report_id: string;
  investigation_id: string;
  workspace_id: string;
  workspace_name?: string;
  threat_actor_id: string | null;
  threat_actor: ActorRef | null;
  attack_id: string | null;
  technique: TechniqueRef | null;
  key: string;
  number: number;
  state: "pending" | "accepted" | "returned" | "recalled" | "superseded";
  title: string;
  tlp: string;
  change_note: string;
  management_text: string;
  first_seen: string | null;
  last_seen: string | null;
  attribution_confidence: AttributionConfidence;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  accepted_by: string | null;
  accepted_by_name: string | null;
  accepted_at: string | null;
  returned_at: string | null;
  return_feedback: string | null;
  return_questions: string[];
  recalled_at: string | null;
  recall_reason: string | null;
  counts: Record<string, number>;
  event_count: number;
  systems: { system_id: string; label: string; role: string; band: Band }[];
  /** set on a version the Intel cell created to move the report to another actor */
  reattributed_from?: ActorRef | null;
  acknowledged?: boolean;
  can_decide?: boolean;
}

/** One report's outcome from POST /intel/ttp-reports/reattribute. */
export interface ReattributeResult {
  id: string;
  key: string;
  outcome: "updated" | "new_version" | "unchanged" | "skipped";
  reason: string | null;
  version: { id: string; number: number; state: Version["state"] } | null;
}

/** GET /management/versions/{id} and /versions/{id}. */
export interface VersionDetail extends Version {
  snapshot: TTPSnapshot;
  history: Version[];
  ttp_status: TTPStatus | null;
  is_current: boolean;
  can_request_update?: boolean;
  investigations: InvestigationRef[];
  comments: Card[];
}

// ---- Management -------------------------------------------------------------------------

export interface ActorGroup {
  actor: ThreatActor | null;
  awaiting_decision: Version[];
  accepted: Version[];
  first_seen: string | null;
  last_seen: string | null;
  techniques: string[];
  workspaces: string[];
  blue_systems: string[];
  latest_brief: BriefVersion | null;
}

/** The dashboard by team, for scoring: what each team delivered to Management. `received`,
 * `returned`, and `median_to_accept_s` cover every TLP level the reader can see. */
export interface TeamGroup {
  team: Team;
  received: number;
  returned: number;
  median_to_accept_s: number | null;
  awaiting_decision: Version[];
  accepted: Version[];
}

export interface ManagementDashboard {
  teams: TeamGroup[];
  actors: ActorGroup[];
  awaiting_decision: Version[];
  accepted_count: number;
  open_investigations: number;
  action_requests_awaiting: number;
  urgent_action_requests: number;
  /** Urgent requests still waiting for the Intel cell, which Management sees from the moment they are raised. */
  urgent_waiting_for_intel: number;
  versions_over_time: [string, number][];
  tlp_counts: Record<string, number>;
  workspaces: Record<string, string>;
}

/** GET /management/investigations/{id}: the live investigation, read-only, with vetted badges. */
export interface ManagementInvestigation {
  investigation: Investigation;
  workspace_name: string;
  cards: Card[];
  events: TimelineEvent[];
  observables: {
    id: string;
    type: string;
    subtype: string | null;
    value: string;
    ioc: IocState;
    mark: string;
    vetted: boolean;
  }[];
  evidence: Evidence[];
  /** version_id is null for reports still with the team or Fusion. */
  ttp_reports: {
    key: string;
    attack_id: string | null;
    status: string;
    version_id: string | null;
    version_number: number | null;
  }[];
}

// ---- adjacency ---------------------------------------------------------------------------

export interface Adjacent {
  investigation: InvestigationRef;
  score: number;
  shared_systems: { id: string; label: string; band: Band }[];
  shared_observables: { id: string; type: string; value: string; ioc: IocState }[];
  linked: string | null; // relation when already linked
}

export interface Peek extends Adjacent {
  events: TimelineEvent[];
  cards: { id: string; kind: string; body: string; created_at: string; evidence_id: string | null }[];
  ttp_reports: TTPReportRow[];
}

export interface Overlap {
  type: string;
  value: string;
  ioc: boolean;
  workspaces: { id: string; name: string; investigations: InvestigationRef[] }[];
}

// ---- action requests, assistance, bulletins -----------------------------------------------

export interface HistoryItem {
  at: string;
  by: string;
  by_name: string;
  by_kind: string;
  action: string;
  note: string | null;
}

export interface ActionType {
  id: string;
  key: string;
  label: string;
  platform: string;
  executor_group: string;
  target_kind: string;
  enabled: boolean;
  /** An approval must name the customer's authority (SPEC 3.9). */
  needs_customer_approval: boolean;
  /** Carrying it out cuts its target off the network: the system, or the systems known in the range. */
  contains_target: boolean;
}

/** Whose authority an approval rests on (SPEC 2.9): the approver's own or an instruction (`delegated`), or the
 * customer's; who gave it, how (`via`, none for the approver's own), a reference, and when. */
export interface ActionAuthority {
  kind: "delegated" | "customer";
  by: string;
  via: string | null;
  ref: string;
  /** When it was given; left out of an approval, it is the server's now. */
  at?: string;
}

export interface ActionRequest {
  id: string;
  investigation: { id: string; number: number; title: string; workspace_id: string } | null;
  workspace_name: string | null;
  action_type: ActionType | null;
  target: string;
  target_system: { id: string; label: string; band: Band; role: string; identifiers: string[] } | null;
  target_observable_id: string | null;
  ttp_report_id: string | null;
  scope: string;
  approved_scope: string | null;
  justification: string;
  evidence_ids: string[];
  urgency: "routine" | "urgent";
  status: string;
  executor_group: string;
  remediation_id: string | null;
  raised_by: string | null;
  raised_by_name: string | null;
  raised_at: string;
  endorsed_by_name: string | null;
  endorsed_at: string | null;
  intel_note: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  executed_by_name: string | null;
  executed_at: string | null;
  outcome: string | null;
  containment_event_id: string | null;
  history: HistoryItem[];
  /** Whose authority the approval rests on; none before approval. */
  authority: ActionAuthority | null;
  updated_at: string;
  evidence?: Evidence[];
}

export interface AssistanceRequest {
  id: string;
  investigation: { id: string; number: number; title: string; workspace_id: string } | null;
  workspace_name: string | null;
  card_id: string | null;
  platform: string;
  question: string;
  status: string;
  requested_by_name: string | null;
  resolved_by_name: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface Bulletin {
  id: string;
  title: string;
  body: string;
  what_to_look_for: string;
  technique_ids: string[];
  indicators: { type: string; subtype?: string | null; value: string; note?: string; kind?: string }[];
  target_class: string;
  tlp: string;
  status: string;
  published_at: string | null;
  scheduled_for: string | null;
  source_note: string | null;
  delivered_at?: string;
  investigation?: { id: string; number: number } | null;
  acknowledged?: boolean;
  all_workspaces?: boolean;
  workspace_ids?: string[];
  name_source?: boolean;
  created_by_name?: string | null;
  published_by_name?: string | null;
  created_at?: string;
  source_ttp_report_ids?: string[];
  sources?: { id: string; key?: string; number: number; title: string; workspace_id: string }[];
  delivered_to?: { workspace_id: string; delivered_at: string }[];
  acknowledged_by?: { name: string; at: string }[];
}

export interface Technique {
  attack_id: string;
  name: string;
  tactics: string[];
  is_subtechnique: boolean;
  parent_id: string | null;
  gloss: string;
  own_count?: number; // the team's reports on exactly this ID
  sub_count?: number; // the team's reports on its sub-techniques (they count toward this row too)
}

// ---- maps -----------------------------------------------------------------------------

/** A node on the workspace map (a canonical system) or the COP map (a COP system). */
export interface MapNode {
  id: string;
  label: string;
  kind: string;
  device_type?: string; // "" or missing: the map infers it (shared/map/devices.ts)
  band: Band;
  band_locked?: boolean;
  role?: string;
  subnet_id?: string | null;
  subnet?: string | null;
  runs_on_id?: string | null; // VMs draw inside their host's frame
  identifiers?: string[] | { type: string; value: string }[];
  cop_system_id?: string | null;
  contained_via_cop?: boolean;
  contained_at?: string | null; // when it was last contained, also if that no longer holds
  active_again_at?: string | null; // when something compromised it after that
  layer?: string; // COP: baseline | red_infra
  zone?: string;
  owner?: string;
  criticality?: string;
  x: number;
  y: number;
  investigations?: number;
  events?: number;
  last_event_at?: string | null;
  state?: NodeState;
  // legacy
  ip?: string | null;
  hostname?: string | null;
}

/** Static edges: trusts and links (stored). */
export interface MapEdge {
  id?: string;
  from: string;
  to: string;
  kind: string;
  label?: string;
  count?: number;
  last_seen?: string | null;
}

/** Computed lines: events (hunters), TTP reports (source -> target, by actor), COP actor TTPs. */
export interface MapLine {
  layer: "events" | "ttp" | "actor_ttps";
  investigation_id?: string; // ttp: the report's origin investigation
  from: string | null;
  to: string | null;
  // events
  count?: number;
  kinds?: string[];
  last?: string | null;
  investigations?: string[];
  // ttp / actor_ttps
  ttp_id?: string;
  key?: string;
  attack_id?: string | null;
  technique_name?: string | null;
  tactic?: string | null;
  status?: string;
  draft?: boolean;
  actor?: ActorRef | null;
  affected?: string[];
  first_seen?: string | null;
  tlp?: string;
}

/** A band's column in a map's world, from `x0` to `x1` in world units. */
export interface BandColumn {
  band: Band;
  x0: number;
  x1: number;
}

/** The world a map is drawn in, in world units: node positions are fractions of its width and height, and each band
 * has a column, left to right. It grows with the network; 1600×1000 is the smallest. */
export interface MapWorld {
  width: number;
  height: number;
  bands: BandColumn[];
}

export interface MapData {
  nodes: MapNode[];
  /** The smallest world when missing (a response recorded before maps grew). */
  world?: MapWorld;
  edges: MapEdge[];
  lines?: MapLine[];
  subnets: Subnet[];
  network_model?: OrgSettings["network_model"];
  truncated?: { shown: number; total: number } | null; // the live map draws at most 2,000 systems
}

// ---- COP ------------------------------------------------------------------------------

export interface CopSystem {
  id: string;
  label: string;
  kind: string;
  device_type: string;
  band: Band;
  role: string;
  owner: string;
  criticality: string;
  zone: string;
  layer: string; // usually "baseline" or "red_infra", but the server may send others
  source: string;
  subnet_id: string | null;
  runs_on_id: string | null;
  identifiers: { type: string; value: string }[];
  linked: { system_id: string; label: string; workspace_id: string; workspace_name: string }[];
}

/** GET /cop/link-candidates: `link` a workspace system to a matching COP system, or
 * `promote` a value seen in several workspaces to a new COP system. */
export type CopLinkCandidate =
  | {
      kind: "link";
      system: { id: string; label: string; workspace_id: string; workspace_name: string; band: Band };
      cop_system_id: string;
      cop_system: { id: string; label: string } | null;
      matched: string[];
    }
  | {
      kind: "promote";
      type: string;
      value: string;
      systems: { id: string; workspace_id: string; workspace_name: string; label: string; band: Band }[];
    };

export interface CopRelease {
  id: string;
  number: number;
  title: string;
  note: string;
  tlp: string;
  layers: ("baseline" | "red_infra" | "actor_ttps")[];
  management_only: boolean;
  published_at: string;
  counts: { systems: number; subnets: number; ttp_lines: number };
  delivered_to?: { workspace_id: string; name: string; imported_at: string | null }[];
  snapshot?: {
    layers: string[];
    nodes: MapNode[];
    world?: MapWorld; // missing from a release stored before maps grew
    subnets: Subnet[];
    edges: MapEdge[];
    ttp_lines: MapLine[];
  };
}

/** GET /workspaces/{ws}/cop/releases rows. `pending` is computed for the newest release only. */
export interface WorkspaceRelease extends CopRelease {
  delivered_at: string;
  imported_at: string | null;
  pending: { new: number; changed: number; same: number } | null;
}

export interface ReleaseDiffChange {
  field: string;
  release: unknown; // the value in this release
  last_import: unknown; // the value at the last import (null if never imported)
  local: unknown; // the team's current value
  locally_edited: boolean; // the team changed it since the last import; kept unless overwritten
}

export interface ReleaseDiffRow {
  cop_system_id: string;
  label: string;
  band: Band;
  layer: string;
  zone: string;
  subnet: string | null;
  identifiers: { type: string; value: string }[];
  status: "new" | "changed" | "same";
  system_id?: string; // changed / same: the linked workspace system
  matches_system?: { id: string; label: string } | null; // new: an unlinked local system with a shared identifier
  changes?: ReleaseDiffChange[];
}

export interface ReleaseDiff {
  release: CopRelease;
  systems: ReleaseDiffRow[];
  counts: { new: number; changed: number; same: number };
}

export interface CopLookupHit {
  release_id: string;
  release_number: number;
  cop_system_id: string;
  label: string;
  role: string;
  band: Band;
}

// ---- replay ---------------------------------------------------------------------------

export interface Animation {
  type: "edge" | "pulse";
  from?: string;
  to?: string;
  node?: string;
  style: string;
  event: string;
}

export interface Step {
  index: number;
  t: string | null;
  elapsed_s: number | null;
  events: string[];
  animations: Animation[];
  node_states: Record<string, NodeState>;
  camera: { fit: string[] };
  card: {
    title: string;
    management_text: string;
    analyst_text?: string;
    technique: { id: string; gloss: string } | null;
    actor: string | null;
    evidence_thumbs: { id: string; caption: string; kind: string }[];
    kind: string;
    precision: string;
    time_unknown: boolean;
    event_count: number;
    investigation?: { id: string; number: number; title: string };
    ttp?: { id: string; key: string; attack_id: string | null; version: number | null };
    threat_actor?: string | null;
  };
}

export interface Keyframes {
  version_id: string | null;
  scope: { kind: string; id: string; workspace_id?: string };
  tlp: string | null;
  draft: boolean;
  generated_at: string;
  nodes: MapNode[];
  world?: MapWorld; // missing from a replay stored before maps grew
  subnets: Subnet[];
  static_edges: MapEdge[];
  steps: Step[];
  first_contact_step: number | null;
  total_elapsed_s: number | null;
  trail_policy: string;
  cluster_window_s: number;
}

/** GET /threat-actors/{id}/replay and /actor-brief-versions/{id}/replay: one keyframe
 * document per enclave (separate_enclaves) or one on the COP (shared_network). */
export interface ActorReplay {
  mode: "per_enclave" | "cop";
  actor: { id: string; name: string };
  enclaves?: { workspace_id: string; name: string; keyframes: Keyframes }[];
  keyframes?: Keyframes;
  brief_version_id: string | null;
}

// ---- link chart (the investigator mind map) -------------------------------------------------

export interface ActorRefLite {
  id: string;
  name: string;
  is_default: boolean;
}

export interface ChartTtp {
  id: string;
  key: string;
  attack_id: string | null;
  technique: string | null;
  tactic: string | null;
  status: string; // usually a TTPStatus, but the server may send others
  threat_actor: ActorRefLite | null;
}

export interface ChartBoard {
  id: string;
  number: number;
  title: string;
  status: string; // usually "open" or "closed", but the server may send others
  origin: string;
  opened_at: string | null;
  opened_by: string | null;
  last_activity_at: string | null;
  closed_at: string | null;
  theory: string;
  theory_source: "assessment" | "hypothesis" | null;
  confidence: "low" | "medium" | "high" | null;
  ttps: ChartTtp[];
  iocs_here: { id: string; type: string; value: string; ioc: IocState }[];
}

export interface ChartObservable {
  id: string;
  type: string;
  subtype: string | null;
  value: string;
  ioc: IocState;
  first_seen: string | null;
  boards: number;
}

export interface ChartEdge {
  board: string;
  observable: string;
  role: string; // how the board saw it: "connection destination", "account used", …
  since: string | null;
}

export interface ChartRelation {
  from: string;
  to: string;
  verb: string;
  label: string;
}

export interface ChartLink {
  id: number;
  from: string;
  to: string;
  relation: string; // usually "related" or "same_campaign", but the server may send others
  note: string;
  by: string | null;
  since: string | null;
}

export interface ChartSuggestion {
  id: string;
  investigation_id: string;
  observable_id: string;
  card_id: string;
  reason: string;
}

/** A connected group of two or more boards; `campaign_id` when the team named it. */
export interface ChartGroup {
  id: string;
  board_ids: string[];
  observable_ids: string[];
  campaign_id: string | null;
  also: string[];
  closed: boolean;
  new_since_closed: string[];
}

export interface Campaign {
  id: string;
  name: string;
  confidence: "suspected" | "likely" | "confirmed";
  threat_actor: ActorRefLite | null;
  threat_actor_id: string | null;
  status: "open" | "closed";
  closed_at: string | null;
  board_ids: string[];
  theory_mode: "ai" | "own";
  theory_text: string;
  draft: { text: string; board_ids: string[]; at: string | null; source: string | null; pending: boolean };
  /** Who named it: someone of the team, or of the Intel cell, which writes on a team's mind map too. */
  created_by: CampaignAuthor;
  /** Who wrote the theory by hand; none for the assistant's draft or a theory from before this was kept. */
  theory_by: CampaignAuthor | null;
  created_at: string | null;
  updated_at: string | null;
}

/** GET /workspaces/{ws}/chart */
export interface ChartData {
  at: string | null;
  range: { first: string | null; last: string | null };
  boards: ChartBoard[];
  observables: ChartObservable[];
  edges: ChartEdge[];
  relations: ChartRelation[];
  links: ChartLink[];
  suggestions: ChartSuggestion[];
  ioc_candidates: { id: string; type: string; value: string; board_ids: string[] }[];
  groups: ChartGroup[];
  campaigns: Campaign[];
  questions: Record<string, { open: number; total: number }>; // "investigation:inv_…"
  positions: Record<string, { x: number; y: number }>;
}

/** What a question is about; `workspace` is the team itself (the Intel cell asks several teams at once). */
/** Who wrote part of a campaign, for the team or for the Intel cell. */
export interface CampaignAuthor {
  name: string | null;
  cell: "team" | "intel";
}

export type QuestionAnchorKind = "investigation" | "observable" | "campaign" | "workspace";

export interface Question {
  id: string;
  anchor: { kind: QuestionAnchorKind; id: string; label: string };
  text: string;
  asked_by: { id: string | null; name: string; cell: "team" | "intel" };
  source: { type?: "review"; review_id?: string; ttp_report_id?: string; key?: string };
  for: { kind: "user" | "team" | "intel"; user_id: string | null; name: string | null };
  status: "open" | "answered" | "cant";
  answer: string;
  evidence: { id: string; caption: string; investigation_id: string | null }[];
  answered_by: { id: string | null; name: string; cell: "team" | "intel" | null } | null;
  answered_at: string | null;
  created_at: string | null;
  /** Shared by the questions the Intel cell asked several teams at once (SPEC 2.14). */
  batch_id: string | null;
  /** How many teams that batch asked. */
  batch_size: number | null;
  /** The requirement it is filed under (SPEC 2.19). */
  requirement_id: string | null;
  workspace?: { id: string; name: string | null };
}

/** Where a requirement stands: open until it is answered; closed when it no longer matters. One that anyone but
 * Management adds is `suggested` until Management approves it; the list never holds a suggestion. */
export type RequirementStatus = "open" | "answered" | "closed" | "suggested";

/** Someone a requirement names: who set it, or who answered it. */
export interface RequirementPerson {
  id: string | null;
  name: string | null;
}

/** An answer Management or the Intel cell gave a requirement: the current one, or one it replaced. */
export interface RequirementAnswer {
  text: string;
  confidence: string | null;
  by: RequirementPerson;
  at: string | null;
  /** The team it answers for; null for the incident's answer. */
  workspace: RequirementPerson | null;
}

/** Something Management needs to know about the incident, as Management and the Intel cell read it (SPEC 2.19). */
export interface Requirement {
  id: string;
  text: string;
  /** Why it matters: the decision it informs. */
  why: string;
  status: RequirementStatus;
  /** The current answer; it stays while an answered requirement opened again waits for a fresh one. */
  answer: RequirementAnswer | null;
  /** The teams with an answer of their own, by name. */
  teams_answered: RequirementPerson[];
  /** The questions filed under it. */
  questions: { open: number; total: number };
  created_by: RequirementPerson;
  created_at: string | null;
  updated_at: string | null;
  closed_at: string | null;
}

/** A question filed under a requirement, and the team it asked. */
export interface FiledQuestion {
  id: string;
  text: string;
  status: Question["status"];
  workspace: RequirementPerson;
  created_at: string | null;
  answered_at: string | null;
}

/** A requirement with every answer it was given, newest first, and the questions filed under it. */
export interface RequirementDetail extends Requirement {
  answers: RequirementAnswer[];
  filed: FiledQuestion[];
}

/** A requirement as a team reads it on the list: what is asked, and where it stands; never the answer. */
export interface TeamRequirement {
  id: string;
  text: string;
  status: RequirementStatus;
}

/** A requirement suggested and waiting for Management's approval (SPEC 2.19). */
export interface SuggestedRequirement {
  id: string;
  text: string;
  why: string;
  by: RequirementPerson;
  at: string | null;
}

/** A requirement on the list as a team's plan shows it: why it matters, the incident's answer and this team's. */
export interface PlanRequirement {
  id: string;
  text: string;
  why: string;
  status: RequirementStatus;
  answer: RequirementAnswer | null;
  team_answer: RequirementAnswer | null;
}

/** The requirements on a team's plan (SPEC 2.21): the list in order, the suggestions waiting, and what the reader may
 * do. */
export interface PlanRequirements {
  requirements: PlanRequirement[];
  suggestions: SuggestedRequirement[];
  /** Adds a requirement directly, and approves or declines a suggestion: Management. */
  adds: boolean;
  /** Answers a requirement, for the incident or for this team: Management and the Intel cell. */
  answers: boolean;
}

/** Someone the plan names: who wrote, suggested, decided, added or ruled out. */
export interface PlanPerson {
  id: string | null;
  name: string | null;
}

/** Where a version of the working theory stands (SPEC 2.21). */
export type TheoryState = "current" | "earlier" | "suggested" | "declined";

/** A version of a team's working theory, or a change suggested to it. */
export interface PlanTheory {
  id: string;
  text: string;
  state: TheoryState;
  by: PlanPerson;
  at: string | null;
  decided_by: PlanPerson | null;
  decided_at: string | null;
}

export type KnownKind = "fact" | "assumption";

/** The question that tests an assumption: on the plan, or suggested and waiting for approval (SPEC 2.21). */
export interface PlanKnownQuestion {
  id: string;
  text: string;
  state: PlanItemState;
  status: PlanQuestionStatus;
}

/** A fact or an assumption on a team's plan; an assumption may have been ruled out, and a question may test it. */
export interface PlanKnown {
  id: string;
  kind: KnownKind;
  text: string;
  source: string;
  by: PlanPerson;
  at: string | null;
  updated_at: string | null;
  ruled_out: { by: PlanPerson; at: string | null } | null;
  /** Null for a fact, and for an assumption that nothing tests. */
  question: PlanKnownQuestion | null;
}

/** The top of a team's plan (GET /workspaces/{id}/plan): `decides` says whether the reader writes the working theory
 * directly, or suggests a change. */
export interface PlanTop {
  workspace_id: string;
  theory: PlanTheory | null;
  suggestion: PlanTheory | null;
  earlier: number;
  facts: PlanKnown[];
  assumptions: PlanKnown[];
  decides: boolean;
}

/** Where a hypothesis on a team's plan stands: on the plan, or suggested and waiting for approval (SPEC 2.21). */
export type PlanItemState = "current" | "suggested";

/** What testing has shown of a hypothesis so far. A refuted one stays on the plan. */
export type HypothesisVerdict = "testing" | "supported" | "refuted";

/** A change suggested to a hypothesis, waiting for approval: what it would set, null for what it leaves alone. */
export interface PlanHypothesisChange {
  id: string;
  tactic: string | null;
  text: string | null;
  why: string | null;
  requirement_ids: string[] | null;
  by: PlanPerson;
  at: string | null;
}

/** What a team thinks the actor did at one stage (SPEC 2.21). Not a board's own hypothesis. */
export interface PlanHypothesis {
  id: string;
  /** The ATT&CK tactic, by its shortname ("initial-access"). */
  tactic: string;
  text: string;
  why: string;
  verdict: HypothesisVerdict;
  state: PlanItemState;
  /** The requirements on the list that it would help answer. */
  requirement_ids: string[];
  by: PlanPerson;
  at: string | null;
  updated_at: string | null;
  decided_by: PlanPerson | null;
  decided_at: string | null;
  /** The change waiting for approval, if one is. */
  change: PlanHypothesisChange | null;
}

/** How soon a question on a plan is worked. */
export type PlanLevel = "high" | "medium" | "low";

/** Where a question on a plan stands: reopened when someone said it was not actually answered. */
export type PlanQuestionStatus = "open" | "answered" | "reopened";

/** A change suggested to a question, waiting for approval: what it would set, null for what it leaves alone. One that
 * moves the question sets one of the two ids. */
export interface PlanQuestionChange {
  id: string;
  text: string | null;
  hypothesis_id: string | null;
  requirement_id: string | null;
  by: PlanPerson;
  at: string | null;
}

/** A question on a team's plan (SPEC 2.21), under a hypothesis or straight under a requirement. Not a question one
 * team asks another (SPEC 2.14). */
export interface PlanQuestion {
  id: string;
  text: string;
  /** What it sits under: a hypothesis, or a requirement; the other is null. */
  hypothesis_id: string | null;
  /** `on_list` is false once the requirement has closed. */
  requirement: { id: string; text: string; on_list: boolean } | null;
  level: PlanLevel;
  state: PlanItemState;
  status: PlanQuestionStatus;
  owner: PlanPerson | null;
  /** The current answer; kept, as the earlier one, while the question is reopened. */
  answer: { text: string; by: PlanPerson; at: string | null } | null;
  /** Why it was reopened; null unless it is. */
  reopened: { why: string; by: PlanPerson; at: string | null } | null;
  /** How many technical questions are on its investigation plan, how many of them are answered, and how many are
   * answered or have a query that has been started. */
  rows: number;
  rows_answered: number;
  rows_started: number;
  by: PlanPerson;
  at: string | null;
  updated_at: string | null;
  decided_by: PlanPerson | null;
  decided_at: string | null;
  /** The change waiting for approval, if one is. */
  change: PlanQuestionChange | null;
  /** The ones that work it, in their order, of those the reader may open. */
  investigations: PlanQuestionInvestigation[];
}

/** An investigation as a team's plan names it (SPEC 2.21). */
export interface PlanInvestigation {
  id: string;
  number: number;
  title: string;
  status: "draft" | "open" | "closed";
}

/** An investigation that works a question or a technical question, with how many TTP reports it has, the withdrawn
 * ones left out. */
export interface PlanQuestionInvestigation extends PlanInvestigation {
  ttp_reports: number;
}

/** A technical question that an investigation works. */
export interface BoardPlanRow {
  id: string;
  text: string;
  /** Its place on the question's investigation plan, from 1. */
  number: number;
  answered: boolean;
  /** What has come of each of its queries and actions. */
  outcomes: StepOutcome[];
}

/** A question an investigation serves, with what it sits under in words, and the technical questions of its
 * investigation plan that the investigation works. */
export interface BoardPlanQuestion extends PlanQuestion {
  under: { kind: "hypothesis" | "requirement"; text: string };
  worked_rows: BoardPlanRow[];
}

/** What an investigation has to do with its team's plan (GET /investigations/{id}/plan): the questions it serves, in
 * the order they are worked, and whether the reader may change which those are. */
export interface BoardPlan {
  questions: BoardPlanQuestion[];
  links: boolean;
}

/** What came of a query or an action on an investigation plan (SPEC 2.21). */
export type StepOutcome = "todo" | "running" | "done" | "found" | "nothing" | "cant";

/** A card that a result cites. */
export interface PlanCard {
  id: string;
  /** A few words of it. */
  label: string;
}

/** A query or an action on a source, and what came of it. */
export interface TechStep {
  id: string;
  what: string;
  looking_for: string;
  outcome: StepOutcome;
  note: string;
  /** Who recorded its result last, and when; null before anyone does. */
  by: PlanPerson | null;
  at: string | null;
  /** The cards its result cites, on the investigation that works its technical question, of those the reader may see. */
  cards: PlanCard[];
}

/** A source a technical question is looked into. */
export interface TechSource {
  id: string;
  name: string;
  /** What is missing from it; empty when nothing is. */
  gap: string;
  steps: TechStep[];
}

/** A technical question: a row of a question's investigation plan. */
export interface TechQuestion {
  id: string;
  text: string;
  why: string;
  /** Techniques by their id ("T1059.001"); `name` is null for one the server's catalog doesn't hold. */
  ttps: { id: string; name: string | null }[];
  sources: TechSource[];
  /** The one that works it; null when none does, or one that the reader may not open. */
  investigation: PlanQuestionInvestigation | null;
  answer: { text: string; by: PlanPerson; at: string | null } | null;
  /** Raised each time it is saved or a result on it is recorded; saving it sends back the one that was read. */
  version: number;
}

/** A question's investigation plan (GET /workspaces/{id}/plan/questions/{id}/rows). */
export interface InvestigationPlan {
  question: PlanQuestion;
  /** What the question sits under: one of the two; the other is null. */
  hypothesis: PlanHypothesis | null;
  requirement: PlanQuestion["requirement"];
  /** Its technical questions, in order. */
  rows: TechQuestion[];
  /** Adds and changes technical questions, and records results: the team and the Intel cell. */
  works: boolean;
  decides: boolean;
  orders: boolean;
}

/** Someone who can own a question (GET /workspaces/{id}/plan/people): on the team, or in the Intel cell. */
export interface PlanOwner {
  id: string;
  name: string;
}

/** Why a team expects to find nothing under a tactic, who said so, and when. */
export interface PlanNotExpected {
  reason: string;
  by: PlanPerson;
  at: string | null;
}

/** An ATT&CK tactic on a team's plan, with how many of the team's TTP reports fall under it. */
export interface PlanTactic {
  /** The tactic's shortname ("initial-access"). */
  id: string;
  name: string;
  ttp_reports: number;
  /** Set while the team expects to find nothing under it. */
  not_expected: PlanNotExpected | null;
}

/** What a team's plan lists under its top (GET /workspaces/{id}/plan/list). */
export interface PlanList {
  /** The ones on the plan, then those suggested, each oldest first. */
  hypotheses: PlanHypothesis[];
  /** The ones on the plan in the order they are worked (by level, then place), then those suggested, oldest first. */
  questions: PlanQuestion[];
  /** Every tactic, in the matrix's order. */
  tactics: PlanTactic[];
  /** Adds and changes hypotheses and questions directly, answers questions, and approves what others suggest:
   * Management and the Intel cell. */
  decides: boolean;
  /** Sets a question's priority and owner: those who decide, and the team's leads. */
  orders: boolean;
  /** The team's open and draft investigations that serve no question on the plan, of those the reader may open. */
  unlinked: PlanInvestigation[];
  /** Links the team's investigations to its questions: the team and the Intel cell. */
  links: boolean;
}

/** A published actor brief as a team reads it (GET /actor-briefs): its text and techniques, nothing that names
 * another team (SPEC 2.12). */
export interface TeamBrief {
  id: string;
  threat_actor: { id: string; name: string; kind: string; aliases: string[] };
  number: number;
  tlp: string;
  change_note: string;
  published_at: string | null;
  brief_text: string;
  techniques: { id: string; name: string | null; tactics: string[] }[];
}

export interface QuestionPeople {
  team: { id: string; name: string };
  people: { id: string; name: string; cell: "team" | "intel" }[];
}

export interface ReturnedQuestions {
  review_id: string;
  ttp_report_id: string;
  investigation_id: string;
  key: string;
  stage: string;
  by: string | null;
  at: string | null;
  questions: { text: string; added: boolean }[];
}

/** A value read from pasted findings (`POST /investigations/{id}/findings/preview`): whether the board
 * has it, it names a known system, it is too common to signal anything, and is usually an IOC. */
export interface FindingsValue {
  type: string;
  subtype: string | null;
  value: string;
  on_board: boolean;
  known_system: boolean;
  common: boolean;
  ioc_candidate: boolean;
}

/** An event suggested from one timestamped line, or one pasted email (`/findings/preview`). */
export interface SuggestedEvent {
  occurred_at: string;
  precision: string;
  kind: string;
  source: { type: string; value: string } | null;
  target: { type: string; value: string } | null;
  principal: { type: string; subtype: string | null; value: string } | null;
  description_analyst: string;
  observables: { type: string; subtype: string | null; value: string }[];
  line_start: number;
}

/** What pasted findings hold, and the evidence type and caption they would be saved with. */
export interface FindingsPreview {
  observables: FindingsValue[];
  events: SuggestedEvent[];
  evidence_type: string;
  caption: string;
}

/** What `POST /investigations/{id}/findings` made. */
export interface SavedFindings {
  card_id: string;
  query_card_id: string | null;
  evidence_id: string;
  observable_ids: string[];
  event_ids: string[];
}

/** What a person's coach answers from: a model (when the organization's policy allows one), or the question bank. */
export type CoachSource = "model" | "bank";

/** The signed-in person's coach (GET /me/coach): the question it is still answering (which holds it until
 * `until`), whether a model may answer, their choice, and their model allowance (a limit of 0 is no limit). */
export interface CoachStatus {
  busy: { investigation_id: string | null; since: string; until: string } | null;
  model_available: boolean;
  source: CoachSource;
  paused: boolean;
  allowance: { per_hour: number; used_hour: number; per_day: number; used_day: number };
}

/** A coach mode: what the coach may say, and how (SPEC 3.4). */
export type CoachMode = "training" | "guided" | "operational";

/** What one of the coach's checks found on a team's plan (SPEC 5), and what it is about. */
export type PlanCoachCheck =
  | { kind: "tactic_reports" | "tactic_not_expected_reports"; tactic: string; reports: number }
  | { kind: "assumption_untested"; known_id: string; text: string }
  | { kind: "hypothesis_no_question"; hypothesis_id: string; text: string; tactic: string }
  /** `position`: the requirement's place on the list when the review was asked for, from 0. */
  | { kind: "requirement_unsupported"; requirement_id: string; position: number; text: string };

/** Something the coach's model noticed about the plan, and what of the plan it read to see it. */
export interface PlanCoachObservation {
  text: string;
  read: string;
}

/** Why a review of a plan has its checks alone (SPEC 5). */
export type PlanChecksAlone = "no_model" | "bank" | "hour" | "day";

/** How a run of the coach on a plan stands: `queued` until a model has answered (or it ended without). */
export type PlanCoachRunStatus = "queued" | "ok" | "redacted" | "offline" | "limited" | "error" | "dropped";

/** One of the person's runs on a team's plan: a review (its checks as they were when it was asked for, and once a
 * model has answered, what it observed and one other reading), or a question and its answer (Markdown). */
export interface PlanCoachRun {
  id: number;
  kind: "review" | "ask";
  question: string | null;
  status: PlanCoachRunStatus;
  asked_at: string;
  checks: PlanCoachCheck[] | null;
  /** Why a review has its checks alone, as it was when it was asked for: no model under the policy, the question bank
   * chosen, or the allowance of the hour or the day used up; null for one a model answered, or a question. */
  alone: PlanChecksAlone | null;
  observations: PlanCoachObservation[];
  reading: string | null;
  answer: string | null;
  model: string | null;
  /** Why it ended without an answer, as a sentence for the person. */
  error: string | null;
}

/** The person's coach on a team's plan (GET /workspaces/{id}/plan/coach): its mode, whether a model may answer them,
 * what they chose to have it answer from, whether it is paused or still answering their last question, their model
 * allowance, and their own runs on this plan from the last day, newest first. */
export interface PlanCoach extends Omit<CoachStatus, "model_available"> {
  mode: CoachMode;
  /** A model may answer this person now: the policy leaves one, and they haven't chosen the question bank. */
  model_available: boolean;
  runs: PlanCoachRun[];
}
