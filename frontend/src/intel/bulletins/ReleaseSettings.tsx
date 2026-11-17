import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { Field } from "@shared/ui/Field";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import type { Workspace } from "@shared/types";
import { TlpSelect } from "../common/TlpSelect";
import { BULLETIN_DEFAULT_TLP, type BulletinForm } from "./form";
import type { SetField } from "./useBulletinForm";

interface ReleaseSettingsProps {
  form: BulletinForm;
  set: SetField;
  readOnly: boolean;
  isLead: boolean;
  workspaces: QueryLike<Workspace[]>;
}

/** Who receives the bulletin: its marking, its workspaces, and whether it names the source. */
export function ReleaseSettings({ form, set, readOnly, isLead, workspaces }: ReleaseSettingsProps): ReactElement {
  const labels = useLabels();
  const toggleWorkspace = (id: string, on: boolean) =>
    set("workspace_ids", on ? [...form.workspace_ids, id] : form.workspace_ids.filter((x) => x !== id));
  return (
    <div className="panel panel-pad col" style={{ gap: 12 }}>
      <Field label="TLP">
        <TlpSelect value={form.tlp} onChange={(v) => set("tlp", v || BULLETIN_DEFAULT_TLP)} disabled={readOnly} />
      </Field>
      <Field label={`Release to`}>
        <label className="check">
          <input
            type="checkbox"
            checked={form.all_workspaces}
            onChange={(e) => set("all_workspaces", e.target.checked)}
            disabled={readOnly}
          />{" "}
          All {labels.workspaces.toLowerCase()}
        </label>
        {!form.all_workspaces && (
          <QueryView
            query={workspaces}
            errorTitle={`Could not load the ${labels.workspaces.toLowerCase() || "workspaces"}`}
          >
            {(list) => (
              <div className="ws-checks">
                {list.map((w) => (
                  <label key={w.id} className="check">
                    <input
                      type="checkbox"
                      checked={form.workspace_ids.includes(w.id)}
                      disabled={readOnly}
                      onChange={(e) => toggleWorkspace(w.id, e.target.checked)}
                    />{" "}
                    {w.name}
                  </label>
                ))}
              </div>
            )}
          </QueryView>
        )}
      </Field>
      <SourceAttribution form={form} set={set} readOnly={readOnly} isLead={isLead} />
    </div>
  );
}

/** Naming the source: off by default, and only the Intel lead can turn it on. */
function SourceAttribution({ form, set, readOnly, isLead }: Omit<ReleaseSettingsProps, "workspaces">): ReactElement {
  const labels = useLabels();
  return (
    <Field label="Source attribution">
      <label className="check">
        <input
          type="checkbox"
          checked={form.name_source}
          onChange={(e) => set("name_source", e.target.checked)}
          disabled={readOnly || !isLead}
        />{" "}
        Name the source
      </label>
      {form.name_source ? (
        <>
          <div className="callout callout-warn small">
            Recipients will see the source note below. By default {labels.bulletins.toLowerCase()} never name the source{" "}
            {labels.workspace.toLowerCase()}.
          </div>
          <input
            className="input"
            value={form.source_note}
            onChange={(e) => set("source_note", e.target.value)}
            placeholder="e.g. Reported by Blue team 1"
            disabled={readOnly}
          />
        </>
      ) : (
        <div className="muted small">
          {isLead ? "Off: the source is never named." : `Only the ${labels.intel_cell} lead can name the source.`}
        </div>
      )}
    </Field>
  );
}
