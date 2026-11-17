import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Save } from "lucide-react";
import { api, errorText } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import type { QueryLike } from "@shared/ui/QueryState";
import { toast } from "@shared/toast";
import { keys, useClients, useOrg, usePipeline, type ApiClientRow, type Stage } from "./data";
import { ErrorList } from "./common/ErrorList";
import { PageHead } from "./common/PageHead";
import { StageCard } from "./pipeline/StageCard";
import { MANAGEMENT_STAGE, movedStage, pipelineErrors, stripStage, withExternalStage } from "./pipeline/stages";

/** The review stages a submitted TTP report passes through, edited as a list and saved together. */
export function PipelinePage(): ReactElement {
  const { data: stages, isLoading, error, refetch } = usePipeline();
  const clients = useClients();
  const { data: org } = useOrg();
  const meLabels = useLabels();
  const [draft, setDraft] = useState<Stage[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  // What the draft was last measured against: the pipeline as loaded, or the draft as last saved. A refetch
  // replaces the draft only when it has no unsaved edits, so someone else's save never drops them.
  const base = useRef<Stage[] | null>(null);

  useEffect(() => {
    if (!stages) return;
    const next = stages.map((s) => ({ ...s }));
    const was = base.current;
    setDraft((current) => (current && was && !sameStages(current, was) ? current : next));
    base.current = next;
  }, [stages]);

  const dirty = useMemo(() => !!stages && !!draft && !sameStages(stages, draft), [stages, draft]);

  if (error && !stages)
    return <LoadError error={error} onRetry={() => refetch()} title="Could not load the pipeline" />;
  if (isLoading || !draft) return <Loading />;
  return (
    <PipelineEditor
      labels={{ ...meLabels, ...(org?.labels ?? {}) }}
      clients={clients}
      draft={draft}
      onDraft={setDraft}
      errors={errors}
      onErrors={setErrors}
      dirty={dirty}
      onDiscard={() => {
        if (stages) setDraft(stages.map((s) => ({ ...s })));
        setErrors([]);
      }}
      onSaved={(sent) => {
        base.current = sent;
      }}
    />
  );
}

interface PipelineEditorProps {
  /** The organization's display labels, as saved. */
  labels: Record<string, string>;
  /** The API clients an external stage's service account is chosen from. */
  clients: QueryLike<ApiClientRow[]>;
  draft: Stage[];
  onDraft: (stages: Stage[]) => void;
  errors: string[];
  onErrors: (errors: string[]) => void;
  /** True when the draft differs from the saved pipeline. */
  dirty: boolean;
  onDiscard: () => void;
  /** The draft `sent` was saved: the pipeline that comes back replaces it, not what was edited since. */
  onSaved: (sent: Stage[]) => void;
}

function PipelineEditor(props: PipelineEditorProps): ReactElement {
  const { labels, clients, draft, onDraft, errors, onErrors, dirty, onDiscard, onSaved } = props;
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const mgmtLabel = labels.management || "Management";
  const hasMgmt = draft.some((s) => s.owner_role === "management");

  const save = async (): Promise<void> => {
    const errs = pipelineErrors(draft, mgmtLabel);
    onErrors(errs);
    if (errs.length) return;
    setBusy(true);
    try {
      const sent = draft;
      await api.put("/admin/pipeline", { stages: sent.map(stripStage) });
      onSaved(sent);
      await qc.invalidateQueries({ queryKey: keys.pipeline });
      toast("Pipeline saved");
    } catch (e) {
      onErrors([errorText(e)]);
    } finally {
      setBusy(false);
    }
  };
  const move = (i: number, dir: -1 | 1): void => {
    const next = movedStage(draft, i, dir);
    if (next) onDraft(next);
  };

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <PageHead
        title="Pipeline"
        sub={`The review stages every submitted TTP report passes through after the team. Every stage can return, hold, or forward; the last one accepts. Forwarding a TTP report into ${mgmtLabel} creates a version of it.`}
        actions={
          <>
            {dirty && (
              <Button variant="ghost" onClick={onDiscard}>
                Discard changes
              </Button>
            )}
            <Button variant="primary" icon={<Save size={15} />} busy={busy} disabled={!dirty} onClick={save}>
              Save pipeline
            </Button>
          </>
        }
      />
      <ErrorList errors={errors} />
      <div className="stage-list">
        <SubmitStage workspace={labels.workspace || "workspace"} />
        {draft.map((s, i) => (
          <StageCard
            key={`${s.id ?? "new"}-${i}`}
            stage={s}
            index={i}
            count={draft.length}
            labels={labels}
            clients={clients}
            onChange={(patch) => onDraft(draft.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
            onMove={(dir) => move(i, dir)}
            onRemove={() => onDraft(draft.filter((_, j) => j !== i))}
          />
        ))}
      </div>
      <div className="row-wrap" style={{ marginTop: 16 }}>
        <Button
          icon={<Plus size={15} />}
          onClick={() => onDraft(withExternalStage(draft, clients.data?.[0]?.id ?? null))}
        >
          Add external stage
        </Button>
        {!hasMgmt && (
          <Button icon={<Plus size={15} />} onClick={() => onDraft([...draft, { ...MANAGEMENT_STAGE }])}>
            Add {mgmtLabel} stage
          </Button>
        )}
      </div>
      <PipelineHelp mgmtLabel={mgmtLabel} />
    </div>
  );
}

/** Stage 0: the team's submission, which every pipeline starts with. */
function SubmitStage({ workspace }: { workspace: string }): ReactElement {
  return (
    <div className="stage" style={{ background: "var(--surface-2)" }}>
      <div className="stage-n" style={{ background: "var(--surface-3)", color: "var(--muted)" }}>
        0
      </div>
      <div>
        <div style={{ fontWeight: 650 }}>The {workspace.toLowerCase()} submits a TTP report</div>
        <div className="small muted">
          One ATT&amp;CK technique occurrence per report. It passes the completeness check, then enters the first stage.
        </div>
      </div>
      <div />
    </div>
  );
}

function PipelineHelp({ mgmtLabel }: { mgmtLabel: string }): ReactElement {
  return (
    <div className="callout callout-info small" style={{ marginTop: 16 }}>
      <div>
        Common shapes: real-world <span className="mono">[intel, management]</span>; exercise{" "}
        <span className="mono">[intel, judging, management]</span> with exercise control holding the Management role, or{" "}
        <span className="mono">[intel, judging]</span> with judging accepting. Stages cannot be removed while TTP
        reports are in review.
        <div style={{ marginTop: 6 }}>
          Action requests: {mgmtLabel} always approves them, whatever the pipeline. An external stage approves them too
          only when <b>May approve action requests</b> is ticked and its service account has the{" "}
          <span className="mono">actions:approve</span> scope.
        </div>
      </div>
    </div>
  );
}

/** Whether two pipelines have the same stages, ignoring ids and positions. */
function sameStages(a: readonly Stage[], b: readonly Stage[]): boolean {
  return JSON.stringify(a.map(stripStage)) === JSON.stringify(b.map(stripStage));
}
