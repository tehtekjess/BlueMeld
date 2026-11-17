import type { ReactElement } from "react";
import type { QueryLike } from "@shared/ui/QueryState";
import type { Bulletin, Workspace } from "@shared/types";
import { DeliveryPanel } from "./DeliveryPanel";
import type { BulletinForm } from "./form";
import { ReleaseSettings } from "./ReleaseSettings";
import { SourcesPanel } from "./SourcesPanel";
import type { SetField } from "./useBulletinForm";

interface ComposerAsideProps {
  /** The bulletin as saved, once loaded. */
  b: Bulletin | undefined;
  form: BulletinForm;
  set: SetField;
  readOnly: boolean;
  isLead: boolean;
  /** The workspaces the bulletin can be released to. */
  workspaces: QueryLike<Workspace[]>;
  wsName: (id: string) => string;
}

/** The composer's side column: release settings, source reports, and (once published) delivery. */
export function ComposerAside({
  b,
  form,
  set,
  readOnly,
  isLead,
  workspaces,
  wsName,
}: ComposerAsideProps): ReactElement {
  return (
    <aside className="col" style={{ gap: 12, minWidth: 0 }}>
      <ReleaseSettings form={form} set={set} readOnly={readOnly} isLead={isLead} workspaces={workspaces} />
      <SourcesPanel
        value={form.source_ttp_report_ids}
        sources={b?.sources ?? []}
        onChange={(v) => set("source_ttp_report_ids", v)}
        disabled={readOnly}
      />
      {b?.status === "published" && <DeliveryPanel b={b} wsName={wsName} />}
    </aside>
  );
}
