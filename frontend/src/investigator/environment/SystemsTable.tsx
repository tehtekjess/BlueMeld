// The Environment page's systems: a searchable table, duplicates, and "Add system".
import { useMemo, useState, type ReactElement } from "react";
import { Cloud, Copy, Plus, Search } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { DeviceBadge } from "@shared/map/DeviceBadge";
import { deviceOf } from "@shared/map/devices";
import type { System } from "@shared/types";
import { BandDot } from "../systems/BandDot";
import { SYSTEM_KIND_LABEL } from "../systems/kinds";
import { MergeSuggestionList } from "../systems/MergeSuggestionList";

/** Identifiers shown in a row; the rest are counted. */
const IDENTIFIERS_SHOWN = 3;

export interface SystemsTableProps {
  wsId: string;
  systems: System[];
  loading: boolean;
  /** Pairs of systems that look like one machine. */
  dupeCount: number;
  onOpen: (id: string) => void;
  onAdd: () => void;
}

function matchesText(s: System, t: string): boolean {
  return (
    s.label.toLowerCase().includes(t) ||
    s.role.toLowerCase().includes(t) ||
    s.identifiers.some((i) => i.value.toLowerCase().includes(t)) ||
    (s.subnet?.cidr || "").includes(t)
  );
}

/** The workspace's systems with a search box; a row opens the system's panel. */
export function SystemsTable({ wsId, systems, loading, dupeCount, onOpen, onAdd }: SystemsTableProps): ReactElement {
  const [text, setText] = useState("");
  const [showDupes, setShowDupes] = useState(false);
  const rows = useMemo(() => {
    const t = text.trim().toLowerCase();
    if (!t) return systems;
    return systems.filter((s) => matchesText(s, t));
  }, [systems, text]);
  return (
    <>
      <div className="panel-head">
        <div className="search-box">
          <Search size={14} />
          <input
            className="input"
            placeholder="Find a system, address, role, or subnet"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <span className="spacer" />
        <Button
          size="sm"
          icon={<Copy size={14} />}
          onClick={() => setShowDupes((v) => !v)}
          variant={showDupes ? "primary" : "default"}
        >
          {dupeCount ? `${dupeCount} possible duplicate${dupeCount === 1 ? "" : "s"}` : "Find duplicates"}
        </Button>
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={onAdd}>
          Add system
        </Button>
      </div>
      {showDupes && (
        <div className="env-dupes">
          <MergeSuggestionList wsId={wsId} onOpen={onOpen} compact />
        </div>
      )}
      <SystemsBody loading={loading} systems={systems} rows={rows} onOpen={onOpen} />
    </>
  );
}

function SystemsBody({
  loading,
  systems,
  rows,
  onOpen,
}: {
  loading: boolean;
  systems: System[];
  rows: System[];
  onOpen: (id: string) => void;
}): ReactElement {
  if (loading) return <Loading />;
  if (!rows.length)
    return (
      <Empty title={systems.length ? "No system matches" : "No systems yet"}>
        {systems.length
          ? null
          : "Import a systems CSV, upload a diagram, import a COP release, or add one by hand. Events with a source and target add systems too."}
      </Empty>
    );
  const byId = new Map(systems.map((s) => [s.id, s]));
  return (
    <div className="table-scroll">
      <table className="table sys-table">
        <thead>
          <tr>
            <th>System</th>
            <th>Identifiers</th>
            <th>Space</th>
            <th className="hide-sm">Device</th>
            <th className="hide-sm">Role</th>
            <th className="hide-sm">Subnet</th>
            <th className="hide-sm">Runs on</th>
            <th>COP</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <SystemRow key={s.id} s={s} host={s.runs_on_id ? byId.get(s.runs_on_id) : undefined} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The device badge and name, and how many systems were merged into it. */
function NameCell({ s }: { s: System }): ReactElement {
  return (
    <td>
      <span className="dev-name">
        <DeviceBadge system={s} size={24} />
        <b>{s.label}</b>
      </span>
      {!!s.aliases?.length && (
        <span className="faint small" title={`Merged: ${s.aliases.map((a) => a.label).join(", ")}`}>
          {" "}
          +{s.aliases.length} merged
        </span>
      )}
    </td>
  );
}

function IdentifiersCell({ s }: { s: System }): ReactElement {
  return (
    <td className="mono small">
      {s.identifiers
        .slice(0, IDENTIFIERS_SHOWN)
        .map((i) => i.value)
        .join(", ")}
      {s.identifiers.length > IDENTIFIERS_SHOWN && (
        <span className="faint"> +{s.identifiers.length - IDENTIFIERS_SHOWN}</span>
      )}
    </td>
  );
}

function SystemRow({
  s,
  host,
  onOpen,
}: {
  s: System;
  /** The system it runs on, when it is a guest. */
  host: System | undefined;
  onOpen: (id: string) => void;
}): ReactElement {
  return (
    <tr
      className="clickable"
      onClick={() => onOpen(s.id)}
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen(s.id)}
    >
      <NameCell s={s} />
      <IdentifiersCell s={s} />
      <td className="nowrap">
        <span className={`badge band-${s.band}`}>
          <BandDot band={s.band} size={7} /> {s.band}
        </span>
      </td>
      <td className="hide-sm small">
        {deviceOf(s).label}
        {s.kind !== "host" && <div className="muted tiny">{SYSTEM_KIND_LABEL[s.kind] || s.kind}</div>}
      </td>
      <td className="hide-sm small">{s.role}</td>
      <td className="hide-sm mono small">{s.subnet ? s.subnet.name || s.subnet.cidr : ""}</td>
      <td className="hide-sm small">{s.runs_on_id ? host?.label || "…" : ""}</td>
      <td>
        {s.cop_system_id && (
          <span className="badge badge-intel" title="Linked to the common operating picture">
            <Cloud size={10} /> COP
          </span>
        )}
      </td>
    </tr>
  );
}
