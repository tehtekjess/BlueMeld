// COP diagram uploads: the map agent reads a network diagram into a proposal, which the Intel
// cell reviews and edits before anything enters the COP (POST /cop/build with a diagram, then
// /environment/uploads/{id} and its proposal/accept | proposal/discard). The edits here are pure.
import type { Band, CopSystem } from "@shared/types";

export interface ProposalHost {
  hostname: string;
  ip: string;
  role?: string;
  subnet?: string;
  band?: Band;
  kind?: string;
  owner?: string;
  criticality?: string;
  zone?: string;
  runs_on?: string;
  existing_system_id?: string | null;
}

export interface ProposalSubnet {
  cidr: string;
  name: string;
  zone?: string;
}

export interface ProposalLink {
  from: string;
  to: string;
}

export interface Proposal {
  hosts: ProposalHost[];
  subnets: ProposalSubnet[];
  links: ProposalLink[];
  summary?: string;
  source?: string;
}

export type UploadState = "uploaded" | "processing" | "proposal_ready" | "accepted" | "discarded" | "failed";

/** GET /environment/uploads/{id} (an EnvUpload). */
export interface UploadRow {
  id: string;
  kind: "diagram" | "asset_list";
  filename: string;
  status: UploadState;
  target: string;
  error: string | null;
  created_at: string;
  proposal_summary: string | null;
  proposal?: Proposal | null;
}

const WORKING: ReadonlySet<string> = new Set(["uploaded", "processing"]);

/** Whether the map agent is still reading the diagram. */
export function isWorking(status: string): boolean {
  return WORKING.has(status);
}

/** A copy of the proposal to edit, so the cached upload is never changed. */
export function cloneProposal(p: Proposal): Proposal {
  return {
    ...p,
    hosts: p.hosts.map((h) => ({ ...h })),
    subnets: p.subnets.map((x) => ({ ...x })),
    links: p.links.map((l) => ({ ...l })),
  };
}

/** Links and runs_on name hosts: carry a rename through them. `was` is lower case. */
function carryRename(p: Proposal, was: string, now: string): Proposal {
  const rename = (name: string) => (name.toLowerCase() === was ? now : name);
  return {
    ...p,
    links: p.links.map((l) => ({ from: rename(l.from), to: rename(l.to) })),
    hosts: p.hosts.map((h) => (h.runs_on?.toLowerCase() === was ? { ...h, runs_on: now } : h)),
  };
}

/** Change host `i`; a new hostname is carried through the links and runs_on that named the old one. */
export function patchHost(p: Proposal, i: number, patch: Partial<ProposalHost>): Proposal {
  const old = p.hosts[i];
  if (!old) return p;
  const renamed =
    patch.hostname !== undefined && old.hostname && patch.hostname !== old.hostname
      ? carryRename(p, old.hostname.toLowerCase(), patch.hostname)
      : p;
  return { ...renamed, hosts: renamed.hosts.map((h, j) => (j === i ? { ...h, ...patch } : h)) };
}

/** Remove host `i`, with the links to it; hosts that ran on it run on nothing. */
export function removeHost(p: Proposal, i: number): Proposal {
  const h = p.hosts[i];
  if (!h) return p;
  const names = new Set([h.hostname, h.ip].filter(Boolean).map((x) => x.toLowerCase()));
  return {
    ...p,
    hosts: p.hosts
      .filter((_, j) => j !== i)
      .map((x) => (x.runs_on && names.has(x.runs_on.toLowerCase()) ? { ...x, runs_on: "" } : x)),
    links: p.links.filter((l) => !names.has(l.from.toLowerCase()) && !names.has(l.to.toLowerCase())),
  };
}

/** Rename subnet `i`. */
export function renameSubnet(p: Proposal, i: number, name: string): Proposal {
  return { ...p, subnets: p.subnets.map((x, j) => (j === i ? { ...x, name } : x)) };
}

/** Remove subnet `i` (whose CIDR is `cidr`); its hosts are placed by IP instead. */
export function removeSubnet(p: Proposal, i: number, cidr: string): Proposal {
  return {
    ...p,
    subnets: p.subnets.filter((_, j) => j !== i),
    hosts: p.hosts.map((h) => (h.subnet === cidr ? { ...h, subnet: "" } : h)),
  };
}

/** Remove link `i`. */
export function removeLink(p: Proposal, i: number): Proposal {
  return { ...p, links: p.links.filter((_, j) => j !== i) };
}

/** COP system labels by lower-case hostname and IP, to show which rows update an existing system
 * (matched as the server does). */
export function existingByName(systems: CopSystem[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of systems)
    for (const i of s.identifiers) if (i.type === "host" || i.type === "ip") m.set(i.value.toLowerCase(), s.label);
  return m;
}
