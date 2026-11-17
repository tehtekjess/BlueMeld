import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp, Pencil, Plus } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { plural } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { toast, toastError } from "@shared/toast";
import type { Labels } from "@shared/types";
import { keys, useOrg, useWorkspaces, type AdminOrg, type AdminWorkspace } from "./data";
import { FileButton } from "@shared/ui/FileButton";
import { PageHead } from "./common/PageHead";
import { WorkspaceModal } from "./workspaces/WorkspaceModal";

/** Coach modes offered before the organization's options have loaded. */
const DEFAULT_COACH_MODES = ["training", "guided", "operational"];

/** The organization's word for investigations, in lower case. */
function investigationsOf(labels: Labels): string {
  return (labels.investigations || "investigations").toLowerCase();
}

/** The teams CSV import: whether one is running, the rows the last one skipped, and running one. */
function useTeamsImport(): {
  importing: boolean;
  skipped: string[];
  importCsv: (f: File) => Promise<void>;
  dismissSkipped: () => void;
} {
  const qc = useQueryClient();
  const [importing, setImporting] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const importCsv = async (f: File): Promise<void> => {
    setImporting(true);
    try {
      const r = await api.upload<{ created: number; skipped: string[] }>("/admin/import/workspaces", { file: f });
      toast(`${r.created} ${r.created === 1 ? "workspace" : "workspaces"} created`);
      setSkipped(r.skipped);
      void qc.invalidateQueries({ queryKey: keys.workspaces });
    } catch (e) {
      toastError(e);
    } finally {
      setImporting(false);
    }
  };
  return { importing, skipped, importCsv, dismissSkipped: () => setSkipped([]) };
}

/** The teams' workspaces: list, CSV import, create and edit. */
export function WorkspacesPage(): ReactElement {
  const { data: rows, isLoading, error, refetch } = useWorkspaces();
  const { data: org } = useOrg();
  const labels = useLabels();
  const [editing, setEditing] = useState<AdminWorkspace | "new" | null>(null);
  const { importing, skipped, importCsv, dismissSkipped } = useTeamsImport();
  const noun = (labels.workspace || "workspace").toLowerCase();
  const nouns = (labels.workspaces || "workspaces").toLowerCase();

  return (
    <div className="page" style={{ maxWidth: 1000 }}>
      <PageHead
        title={labels.workspaces || "Workspaces"}
        sub={`Each ${noun} is a team's private space: its ${investigationsOf(labels)}, systems, and network map.`}
        actions={
          <>
            <FileButton
              accept=".csv,text/csv"
              label="Import CSV"
              icon={<FileUp size={15} />}
              busy={importing}
              onFile={importCsv}
            />
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditing("new")}>
              New {noun}
            </Button>
          </>
        }
      />
      <p className="small muted" style={{ marginBottom: 12 }}>
        CSV header: <span className="mono">name,slug,code</span> (slug and code optional; existing slugs are skipped).
        The code prefixes the team's report keys, e.g. <span className="mono">CYAN-T3</span>. Members are assigned on
        the Users page.
      </p>
      <SkippedRows rows={skipped} onDismiss={dismissSkipped} />
      <section className="panel">
        {error && !rows ? (
          <LoadError error={error} onRetry={() => refetch()} title={`Could not load the ${nouns}`} />
        ) : (
          <WorkspacesList
            rows={rows}
            isLoading={isLoading}
            org={org}
            emptyTitle={`No ${nouns} yet`}
            onEdit={setEditing}
          />
        )}
      </section>
      {editing && (
        <WorkspaceModal
          ws={editing === "new" ? null : editing}
          modes={org?.options.coach_modes ?? DEFAULT_COACH_MODES}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

interface WorkspacesListProps {
  rows: AdminWorkspace[] | undefined;
  isLoading: boolean;
  org: AdminOrg | undefined;
  emptyTitle: string;
  onEdit: (w: AdminWorkspace) => void;
}

function WorkspacesList({ rows, isLoading, org, emptyTitle, onEdit }: WorkspacesListProps): ReactElement {
  if (isLoading) return <Loading />;
  if (!rows?.length) return <Empty title={emptyTitle} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Code</th>
            <th>Slug</th>
            <th>Members</th>
            <th>Coach mode</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => (
            <WorkspaceRow key={w.id} ws={w} org={org} onEdit={() => onEdit(w)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WorkspaceRow({
  ws: w,
  org,
  onEdit,
}: {
  ws: AdminWorkspace;
  org: AdminOrg | undefined;
  onEdit: () => void;
}): ReactElement {
  return (
    <tr className="clickable" onClick={onEdit}>
      <td style={{ fontWeight: 600 }}>{w.name}</td>
      <td className="nowrap">
        <span className="mono" style={{ fontWeight: 700 }}>
          {w.code}
        </span>
        <span className="tiny faint"> {w.reports ? plural(w.reports, "report") : "no reports yet"}</span>
      </td>
      <td className="mono small">{w.slug}</td>
      <td>{w.members}</td>
      <td className="small">
        {w.coach_mode ? (
          <>
            <span className="badge badge-coach">{w.coach_mode}</span>
            {org?.coach_mode_locked && <span className="tiny faint"> (ignored: organization mode is locked)</span>}
          </>
        ) : (
          <span className="muted">Organization default ({org?.coach_mode ?? "…"})</span>
        )}
      </td>
      <td>
        <Button size="sm" variant="ghost" icon={<Pencil size={14} />} aria-label="Edit" />
      </td>
    </tr>
  );
}

/** The rows a teams import skipped, by line, until dismissed; nothing when it skipped none. */
function SkippedRows({ rows, onDismiss }: { rows: string[]; onDismiss: () => void }): ReactElement | null {
  if (!rows.length) return null;
  return (
    <div className="callout callout-warn small">
      <div>
        Skipped:
        {rows.map((row) => (
          <div key={row}>{row}</div>
        ))}
      </div>
      <span className="spacer" />
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}
