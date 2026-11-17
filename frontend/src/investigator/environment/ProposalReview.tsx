// Review a map proposal (CSV, diagram, or organization map) before any system is created.
import { useState, type ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { Modal } from "@shared/ui/Modal";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { SYSTEM_KIND_LABEL, SYSTEM_KINDS } from "../systems/kinds";
import type { AcceptResult, EnvUpload, MapProposal, ProposalHost } from "./types";

interface HostCol {
  key: "hostname" | "ip" | "role" | "subnet" | "runs_on";
  label: string;
  mono?: boolean;
}
const HOST_COLS: readonly HostCol[] = [
  { key: "hostname", label: "Hostname", mono: true },
  { key: "ip", label: "IP", mono: true },
  { key: "role", label: "Role" },
  { key: "subnet", label: "Subnet", mono: true },
  { key: "runs_on", label: "Runs on", mono: true },
];
/** Links listed by name under the table; the rest are counted. */
const LINKS_SHOWN = 6;

export interface ProposalReviewProps {
  uploadId: string;
  onClose: () => void;
  /** After an accept or a discard (refresh the lists). */
  onDone: () => void;
  /** The org's word for a workspace. */
  workspaceLabel: string;
}

/** Discard and Accept, which run one at a time. */
function ReviewButtons({
  running,
  canAccept,
  rows,
  onDiscard,
  onAccept,
}: {
  running: "accept" | "discard" | null;
  canAccept: boolean;
  rows: number;
  onDiscard: () => void;
  onAccept: () => void;
}): ReactElement {
  return (
    <>
      <Button busy={running === "discard"} disabled={running !== null} onClick={onDiscard}>
        Discard
      </Button>
      <Button
        variant="primary"
        busy={running === "accept"}
        disabled={!canAccept || running !== null}
        onClick={onAccept}
      >
        Accept {rows} rows
      </Button>
    </>
  );
}

/** Review a map proposal (CSV, diagram, or organization map) before any system is created. */
export function ProposalReview({ uploadId, onClose, onDone, workspaceLabel }: ProposalReviewProps): ReactElement {
  const q = useQuery({
    queryKey: ["upload", uploadId],
    queryFn: () => api.get<EnvUpload>(`/environment/uploads/${uploadId}`),
  });
  const [rows, setRows] = useState<ProposalHost[] | null>(null);
  // Accept and Discard run one at a time, so a Discard can't land after an Accept
  const { running, run } = useExclusiveSubmit<"accept" | "discard">();
  const p = q.data?.proposal;
  const hosts: ProposalHost[] = rows ?? p?.hosts ?? [];
  const finish = () => {
    onDone();
    onClose();
  };
  // a failure is toasted by `run`, and the dialog stays open with the proposal
  const discard = () =>
    run("discard", async () => {
      await api.post(`/environment/uploads/${uploadId}/proposal/discard`);
      finish();
    });
  const accept = () =>
    run("accept", async () => {
      const r = await api.post<AcceptResult>(`/environment/uploads/${uploadId}/proposal/accept`, {
        proposal: { ...p, hosts },
      });
      toast(`Accepted: ${r.systems_created ?? 0} new systems, ${r.subnets ?? 0} subnets, ${r.links ?? 0} links`);
      finish();
    });
  return (
    <Modal
      title={q.data ? `Map ready: ${p?.summary || ""}` : "Map proposal"}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="grow muted small">
            {q.data?.target === "organization_map"
              ? "Accepted rows are placed in blue space."
              : `Nothing enters the ${workspaceLabel.toLowerCase()} map until you accept.`}
          </span>
          <ReviewButtons
            running={running}
            canAccept={!!p}
            rows={hosts.length}
            onDiscard={() => void discard()}
            onAccept={() => void accept()}
          />
        </>
      }
    >
      <ProposalBody q={q} p={p} hosts={hosts} onRows={setRows} />
    </Modal>
  );
}

function ProposalBody({
  q,
  p,
  hosts,
  onRows,
}: {
  q: UseQueryResult<EnvUpload>;
  p: MapProposal | null | undefined;
  hosts: ProposalHost[];
  onRows: (rows: ProposalHost[]) => void;
}): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the proposal" />;
  if (!p) return <Loading />;
  const edit = (i: number, k: string, val: string) => onRows(hosts.map((x, j) => (j === i ? { ...x, [k]: val } : x)));
  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            {HOST_COLS.map((c) => (
              <th key={c.key}>{c.label}</th>
            ))}
            <th>Kind</th>
            <th />
            <th />
          </tr>
        </thead>
        <tbody>
          {hosts.map((h, i) => (
            <HostRow
              key={i}
              h={h}
              onEdit={(k, val) => edit(i, k, val)}
              onRemove={() => onRows(hosts.filter((_, j) => j !== i))}
            />
          ))}
        </tbody>
      </table>
      <ProposalExtras p={p} />
    </div>
  );
}

function HostRow({
  h,
  onEdit,
  onRemove,
}: {
  h: ProposalHost;
  onEdit: (key: string, value: string) => void;
  onRemove: () => void;
}): ReactElement {
  return (
    <tr>
      {HOST_COLS.map((c) => (
        <td key={c.key}>
          <input
            className={`input input-sm${c.mono ? " mono" : ""}`}
            value={h[c.key] || ""}
            onChange={(e) => onEdit(c.key, e.target.value)}
            aria-label={c.label}
          />
        </td>
      ))}
      <td>
        <select
          className="select input-sm"
          value={h.kind || ""}
          onChange={(e) => onEdit("kind", e.target.value)}
          aria-label="Kind"
        >
          <option value="">(host)</option>
          {SYSTEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {SYSTEM_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </td>
      <td className="nowrap">
        {h.band && <span className={`badge band-${h.band}`}>{h.band}</span>}
        {(h.existing_system_id || h.existing_node_id) && (
          <span className="badge" style={{ marginLeft: 4 }} title="Already a system: the row updates it">
            exists
          </span>
        )}
      </td>
      <td>
        <button className="icon-x" onClick={onRemove} aria-label="Remove row">
          <Trash2 size={13} />
        </button>
      </td>
    </tr>
  );
}

/** The proposed subnets and links, under the table. */
function ProposalExtras({ p }: { p: MapProposal }): ReactElement {
  const subnets = p.subnets ?? [];
  const links = p.links ?? [];
  return (
    <>
      {subnets.length > 0 && (
        <div className="small muted" style={{ marginTop: 8 }}>
          Subnets: {subnets.map((s) => s.cidr).join(", ")}
        </div>
      )}
      {links.length > 0 && (
        <div className="small muted">
          Links: {links.length} (
          {links
            .slice(0, LINKS_SHOWN)
            .map((l) => `${l.from}→${l.to}`)
            .join(", ")}
          {links.length > LINKS_SHOWN ? "…" : ""})
        </div>
      )}
    </>
  );
}
