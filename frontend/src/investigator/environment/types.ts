// The environment as the API returns it: GET /workspaces/{ws}/environment and the uploads.
import type { System } from "@shared/types";

/** A value in a subnet, service, trust, or baseline row: text (a subnet's `band` among it), a flag
 * (the read-only `is_blue` a subnet still carries, which the page never sends), a system id, or
 * nothing. */
export type EnvValue = string | boolean | null;

/** A subnet, service, trust, or baseline row. The tables and the form read and write its fields
 * by key (see FIELDS); the other columns come along unread. */
export interface EnvRow {
  id: string;
  [field: string]: EnvValue | undefined;
}

/** A row's fields while the form edits them (no id for a new row). */
export type EnvValues = Record<string, EnvValue | undefined>;

/** An upload's lifecycle, from upload through the map agent's proposal to a decision. */
export type UploadStatus = "uploaded" | "processing" | "proposal_ready" | "accepted" | "discarded" | "failed";

/** One machine in a map proposal; the review table edits its fields by key. */
export interface ProposalHost {
  hostname?: string;
  ip?: string;
  role?: string;
  subnet?: string;
  runs_on?: string;
  kind?: string;
  band?: string | null;
  existing_system_id?: string | null;
  existing_node_id?: string | null;
  [field: string]: string | null | undefined;
}

/** What the map agent or the CSV reader proposes, reviewed before anything is created. */
export interface MapProposal {
  hosts?: ProposalHost[];
  subnets?: { cidr: string; name?: string }[];
  links?: { from: string; to: string }[];
  summary?: string;
  source?: string;
}

/** An uploaded diagram or systems list. */
export interface EnvUpload {
  id: string;
  filename: string;
  /** Bytes. */
  size: number;
  kind: "diagram" | "asset_list";
  status: UploadStatus;
  /** "workspace", "organization_map", or "cop". */
  target: string;
  error: string | null;
  created_at: string;
  proposal_summary: string | null;
  /** Only on GET /environment/uploads/{id} and build-map. */
  proposal?: MapProposal | null;
}

/** POST …/proposal/accept: what the accepted rows created. */
export interface AcceptResult {
  systems_created?: number;
  subnets?: number;
  links?: number;
}

/** GET /workspaces/{ws}/environment. */
export interface Environment {
  systems: System[];
  subnets: EnvRow[];
  services: EnvRow[];
  trusts: EnvRow[];
  baselines: EnvRow[];
  uploads: EnvUpload[];
}
