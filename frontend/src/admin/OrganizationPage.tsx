import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { api } from "@shared/api";
import { useRefreshMe } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { toast, toastError } from "@shared/toast";
import { keys, useOrg, type AdminOrg } from "./data";
import { PageHead } from "./common/PageHead";
import { ArchivePanel } from "./organization/ArchivePanel";
import { BoardsPanel } from "./organization/BoardsPanel";
import { CoachPanel } from "./organization/CoachPanel";
import { GeneralPanel } from "./organization/GeneralPanel";
import { IndicatorsPanel } from "./organization/IndicatorsPanel";
import { KitPanel } from "./organization/KitPanel";
import { LabelsPanel } from "./organization/LabelsPanel";
import { ManagementPanel } from "./organization/ManagementPanel";
import { PlayPanel } from "./organization/PlayPanel";
import { RetentionPanel } from "./organization/RetentionPanel";
import { draftBody, draftProblem, rebaseDraft, toDraft, type OrgDraft, type SetDraft } from "./organization/orgDraft";

/** The organization's settings, edited as one draft and saved together, and archiving the incident (which acts at
 * once). */
export function OrganizationPage(): ReactElement {
  const { data: org, isLoading, error, refetch } = useOrg();
  const [d, setD] = useState<OrgDraft | null>(null);
  // What the draft was last measured against: the settings as loaded, or the draft as last saved.
  const base = useRef<OrgDraft | null>(null);

  useEffect(() => {
    if (!org) return;
    const next = toDraft(org);
    const was = base.current;
    setD((current) => (current && was ? rebaseDraft(current, was, next) : next));
    base.current = next;
  }, [org]);

  const dirty = useMemo(() => !!org && !!d && JSON.stringify(toDraft(org)) !== JSON.stringify(d), [org, d]);

  if (error && !org)
    return <LoadError error={error} onRetry={() => refetch()} title="Could not load the organization settings" />;
  if (isLoading || !org || !d) return <Loading />;
  return (
    <OrganizationForm
      org={org}
      draft={d}
      dirty={dirty}
      onDraft={setD}
      onSaved={(sent) => {
        base.current = sent;
      }}
    />
  );
}

interface OrganizationFormProps {
  org: AdminOrg;
  draft: OrgDraft;
  /** True when the draft differs from the saved settings. */
  dirty: boolean;
  onDraft: (d: OrgDraft) => void;
  /** The draft `sent` was saved: the settings that come back replace it, not what was typed since. */
  onSaved: (sent: OrgDraft) => void;
}

function OrganizationForm({ org, draft: d, dirty, onDraft, onSaved }: OrganizationFormProps): ReactElement {
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [busy, setBusy] = useState(false);
  const set: SetDraft = (k, v) => onDraft({ ...d, [k]: v });

  const save = async (): Promise<void> => {
    const problem = draftProblem(d, org);
    if (problem) {
      toast(problem, { error: true });
      return;
    }
    setBusy(true);
    try {
      const sent = d;
      await api.put("/admin/organization", draftBody(sent, org));
      onSaved(sent);
      await qc.invalidateQueries({ queryKey: keys.org });
      await refreshMe();
      toast("Organization settings saved");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  const panel = { org, draft: d, set };
  return (
    <div className="page">
      <PageHead
        title="Organization"
        sub={
          <>
            <span className="mono small">{org.slug}</span> · {org.id}
          </>
        }
        actions={
          <>
            {dirty && (
              <Button variant="ghost" onClick={() => onDraft(toDraft(org))}>
                Discard changes
              </Button>
            )}
            <Button variant="primary" icon={<Save size={15} />} busy={busy} disabled={!dirty} onClick={save}>
              Save
            </Button>
          </>
        }
      />
      <div className="admin-grid">
        <div className="col" style={{ gap: 16 }}>
          <GeneralPanel {...panel} />
          <IndicatorsPanel {...panel} />
          <ManagementPanel {...panel} />
          <CoachPanel {...panel} />
          <PlayPanel {...panel} />
        </div>
        <div className="col" style={{ gap: 16 }}>
          <LabelsPanel {...panel} />
          <RetentionPanel {...panel} />
          <BoardsPanel {...panel} />
          <KitPanel />
          <ArchivePanel org={org} />
        </div>
      </div>
    </div>
  );
}
