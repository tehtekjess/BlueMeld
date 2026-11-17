// Import a COP release: the diff against this workspace (new / changed / same), picked by
// system and narrowed by subnet, zone, or layer. The team's local edits are kept unless they
// choose to overwrite a field.
import { useState, type ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Cloud, Download } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Modal } from "@shared/ui/Modal";
import { Tlp } from "@shared/ui/Tlp";
import { toast, toastError } from "@shared/toast";
import { fmtTime, plural } from "@shared/format";
import { useCopDiff, useInvalidateSystems, type CopDiff, type DiffRow } from "../data";
import { DiffItem } from "./DiffItem";
import { ImportFilterBar } from "./ImportFilterBar";
import { FIELD_LABEL, importMessage, STATUS_TITLE, type ImportResult } from "./importLabels";
import { useImportPicks, type ImportPicks } from "./useImportPicks";

export interface ImportDialogProps {
  wsId: string;
  releaseId: string;
  onClose: () => void;
}

/** Import the ticked rows that are shown, or (`markOnly`) just record the release as imported. */
function useRunImport({ wsId, releaseId, onClose }: ImportDialogProps, picks: ImportPicks) {
  const invalidate = useInvalidateSystems(wsId);
  const [busy, setBusy] = useState(false);
  const run = async (markOnly: boolean) => {
    setBusy(true);
    try {
      const r = await api.post<ImportResult>(
        `/workspaces/${wsId}/cop/releases/${releaseId}/import`,
        markOnly
          ? { mark_only: true }
          : {
              cop_system_ids: picks.toImport,
              overwrite_local: [...picks.overwrite].filter((f) => picks.editedFields.includes(f)),
            },
      );
      toast(importMessage(markOnly ? null : r));
      void invalidate();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** The release's diff against this workspace, to pick what to import. */
export function ImportDialog(props: ImportDialogProps): ReactElement {
  const { wsId, releaseId, onClose } = props;
  const q = useCopDiff(wsId, releaseId);
  const picks = useImportPicks(q.data);
  const { busy, run } = useRunImport(props, picks);
  const rel = q.data?.release;
  const nothingNew = !!q.data && q.data.counts.new + q.data.counts.changed === 0;
  return (
    <Modal
      title={
        <span className="row" style={{ gap: 8 }}>
          <Cloud size={16} /> {rel ? `COP release v${rel.number}` : "COP release"}
        </span>
      }
      onClose={onClose}
      wide
      footer={
        <ImportFooter
          picks={picks}
          loaded={!!q.data}
          nothingNew={nothingNew}
          busy={busy}
          onRun={run}
          onClose={onClose}
        />
      }
    >
      <ImportBody q={q} picks={picks} />
    </Modal>
  );
}

function ImportFooter({
  picks,
  loaded,
  nothingNew,
  busy,
  onRun,
  onClose,
}: {
  picks: ImportPicks;
  /** The diff is here; with nothing to import, the release can still be marked imported. */
  loaded: boolean;
  nothingNew: boolean;
  busy: boolean;
  onRun: (markOnly: boolean) => void;
  onClose: () => void;
}): ReactElement {
  const count = picks.toImport.length;
  return (
    <>
      <span className="grow muted small">Your team's own edits to a system are kept on import.</span>
      <Button onClick={onClose}>Cancel</Button>
      {count === 0 && loaded ? (
        <Button
          variant="primary"
          busy={busy}
          onClick={() => onRun(true)}
          title={
            nothingNew
              ? "Nothing is new or changed: record the release as imported"
              : "Record the release as imported without importing any system"
          }
        >
          Mark as imported
        </Button>
      ) : (
        <Button
          variant="primary"
          icon={<Download size={14} />}
          busy={busy}
          disabled={!count}
          onClick={() => onRun(false)}
        >
          Import {plural(count, "system")}
        </Button>
      )}
    </>
  );
}

function ImportBody({ q, picks }: { q: UseQueryResult<CopDiff>; picks: ImportPicks }): ReactElement {
  if (q.error && !q.data)
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the release" />;
  if (q.isLoading || !q.data) return <Loading />;
  return <ReleaseDiffView diff={q.data} picks={picks} />;
}

function ReleaseDiffView({ diff, picks }: { diff: CopDiff; picks: ImportPicks }): ReactElement {
  const rel = diff.release;
  return (
    <div className="cop-import">
      <div className="row-wrap" style={{ gap: 8 }}>
        <b>{rel.title}</b>
        <Tlp tlp={rel.tlp} />
        <span className="muted small">published {fmtTime(rel.published_at, { date: true })}</span>
        <span className="spacer" />
        <span className="small">
          <span className="badge badge-accent">{diff.counts.new} new</span>{" "}
          <span className="badge badge-warn">{diff.counts.changed} changed</span>{" "}
          <span className="badge">{diff.counts.same} same</span>
        </span>
      </div>
      {rel.note && (
        <p className="small muted" style={{ margin: "6px 0 0" }}>
          {rel.note}
        </p>
      )}
      <ImportFilterBar picks={picks} />
      {!picks.groups.length && <Empty title="Nothing matches these filters" />}
      {picks.groups.map((g) => (
        <DiffGroup key={g.status} status={g.status} rows={g.rows} picks={picks} />
      ))}
      {picks.editedFields.length > 0 && <OverwriteChoices picks={picks} />}
    </div>
  );
}

function DiffGroup({
  status,
  rows,
  picks,
}: {
  status: DiffRow["status"];
  rows: DiffRow[];
  picks: ImportPicks;
}): ReactElement {
  const ids = rows.map((r) => r.cop_system_id);
  const all = ids.every(picks.isPicked);
  return (
    <section className={`cop-group cop-${status}`}>
      <label className="cop-group-head check">
        <input type="checkbox" checked={all} onChange={(e) => picks.toggle(ids, e.target.checked)} />
        <b>{STATUS_TITLE[status]}</b>
        <span className="badge">{rows.length}</span>
      </label>
      <ul>
        {rows.map((r) => (
          <DiffItem
            key={r.cop_system_id}
            r={r}
            checked={picks.isPicked(r.cop_system_id)}
            onToggle={(on) => picks.toggle([r.cop_system_id], on)}
          />
        ))}
      </ul>
    </section>
  );
}

/** The fields the team edited on systems being imported: keep theirs, or take the release's. */
function OverwriteChoices({ picks }: { picks: ImportPicks }): ReactElement {
  return (
    <div className="callout callout-warn" style={{ marginTop: 10 }}>
      <div className="col" style={{ gap: 6 }}>
        <div>
          Your team edited some of these systems. Those edits are kept unless you choose to take the release's value:
        </div>
        <div className="row-wrap" style={{ gap: 12 }}>
          {picks.editedFields.map((f) => (
            <label key={f} className="check small">
              <input
                type="checkbox"
                checked={picks.overwrite.has(f)}
                onChange={(e) => picks.toggleOverwrite(f, e.target.checked)}
              />
              Overwrite {FIELD_LABEL[f]?.toLowerCase() || f}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
