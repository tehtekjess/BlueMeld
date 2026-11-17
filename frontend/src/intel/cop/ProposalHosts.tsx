import type { ReactElement } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { SYSTEM_KINDS } from "./constants";
import { patchHost, removeHost, type Proposal, type ProposalHost, type ProposalSubnet } from "./proposal";

interface ProposalHostsProps {
  edit: Proposal;
  /** COP system labels by lower-case hostname and IP. */
  existing: Map<string, string>;
  onEdit: (p: Proposal) => void;
}

/** The proposal's systems, editable; a row that matches an existing COP system keeps its kind and band. */
export function ProposalHosts({ edit, existing, onEdit }: ProposalHostsProps): ReactElement {
  const hostNames = edit.hosts.map((h) => h.hostname).filter(Boolean);
  return (
    <div className="table-wrap">
      <table className="table cop-proposal">
        <thead>
          <tr>
            <th>Hostname</th>
            <th>IP</th>
            <th>Kind</th>
            <th>Role</th>
            <th>Subnet</th>
            <th>Runs on</th>
            <th>Band</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {edit.hosts.map((h, i) => (
            <HostRow
              key={i}
              h={h}
              match={existing.get((h.hostname || "").toLowerCase()) || existing.get((h.ip || "").toLowerCase())}
              subnets={edit.subnets}
              hostNames={hostNames}
              onPatch={(patch) => onEdit(patchHost(edit, i, patch))}
              onRemove={() => onEdit(removeHost(edit, i))}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface HostRowProps {
  h: ProposalHost;
  /** The label of the existing COP system this row updates. */
  match: string | undefined;
  subnets: ProposalSubnet[];
  hostNames: string[];
  onPatch: (patch: Partial<ProposalHost>) => void;
  onRemove: () => void;
}

function HostRow({ h, match, subnets, hostNames, onPatch, onRemove }: HostRowProps): ReactElement {
  return (
    <tr>
      <td>
        <input
          className="input mono"
          value={h.hostname || ""}
          onChange={(e) => onPatch({ hostname: e.target.value })}
          aria-label="Hostname"
        />
        {match && <div className="tiny muted">updates COP system {match}</div>}
      </td>
      <td>
        <input
          className="input mono"
          value={h.ip || ""}
          onChange={(e) => onPatch({ ip: e.target.value })}
          aria-label="IP address"
          style={{ width: 130 }}
        />
      </td>
      <td>
        <KindSelect h={h} match={match} onPatch={onPatch} />
      </td>
      <td>
        <input
          className="input"
          value={h.role || ""}
          onChange={(e) => onPatch({ role: e.target.value })}
          aria-label="Role"
        />
      </td>
      <td>
        <SubnetSelect h={h} subnets={subnets} onPatch={onPatch} />
      </td>
      <td>
        <RunsOnSelect h={h} hostNames={hostNames} onPatch={onPatch} />
      </td>
      <td className="nowrap">
        <BandBadge h={h} match={match} />
      </td>
      <td>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 size={13} />}
          aria-label={`Remove ${h.hostname || h.ip}`}
          onClick={onRemove}
        />
      </td>
    </tr>
  );
}

interface HostCellProps {
  h: ProposalHost;
  onPatch: (patch: Partial<ProposalHost>) => void;
}

function KindSelect({ h, match, onPatch }: HostCellProps & { match: string | undefined }): ReactElement {
  return (
    <select
      className="select"
      value={h.kind || ""}
      onChange={(e) => onPatch({ kind: e.target.value || undefined })}
      aria-label="Kind"
      disabled={!!match}
      title={match ? "An existing COP system keeps its kind" : undefined}
    >
      <option value="">host</option>
      {SYSTEM_KINDS.filter((k) => k !== "host").map((k) => (
        <option key={k} value={k}>
          {k.replace("_", " ")}
        </option>
      ))}
    </select>
  );
}

function SubnetSelect({ h, subnets, onPatch }: HostCellProps & { subnets: ProposalSubnet[] }): ReactElement {
  return (
    <select
      className="select"
      value={h.subnet || ""}
      onChange={(e) => onPatch({ subnet: e.target.value })}
      aria-label="Subnet"
      style={{ width: 150 }}
    >
      <option value="">(by IP)</option>
      {h.subnet && !subnets.some((s) => s.cidr === h.subnet) && <option value={h.subnet}>{h.subnet}</option>}
      {subnets.map((s) => (
        <option key={s.cidr} value={s.cidr}>
          {s.cidr}
          {s.name ? ` ${s.name}` : ""}
        </option>
      ))}
    </select>
  );
}

function RunsOnSelect({ h, hostNames, onPatch }: HostCellProps & { hostNames: string[] }): ReactElement {
  return (
    <select
      className="select"
      value={h.runs_on || ""}
      onChange={(e) => onPatch({ runs_on: e.target.value })}
      aria-label="Runs on"
      style={{ width: 140 }}
    >
      <option value="">(none)</option>
      {h.runs_on && !hostNames.includes(h.runs_on) && <option value={h.runs_on}>{h.runs_on}</option>}
      {hostNames
        .filter((n) => n !== h.hostname)
        .map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
    </select>
  );
}

/** The band a new system takes, or "kept" when the row updates an existing COP system. */
function BandBadge({ h, match }: { h: ProposalHost; match: string | undefined }): ReactElement {
  const band = h.band || "blue";
  return (
    <span
      className={`badge band-badge band-${match ? "grey" : band}`}
      title={match ? "An existing COP system keeps its band" : "The band the map agent read from the diagram"}
    >
      {match ? "kept" : band}
    </span>
  );
}
