import type { ReactElement } from "react";
import { EVIDENCE_TYPE_LABEL } from "@shared/format";
import { typeLabel } from "@shared/observables/labels";
import { Modal } from "@shared/ui/Modal";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import type { ResolvedTemplate } from "@shared/types";
import { KIND_LABEL } from "./attrs";
import type { MergedField } from "./fields";

interface ResolvedModalProps {
  title: string;
  /** The saved resolution's query; its Try again refetches it. */
  resolved: QueryLike<ResolvedTemplate>;
  /** The level merged here with its unsaved edits; null when there are none. */
  local: MergedField[] | null;
  onClose: () => void;
}

/** The form a report on this technique gets: the saved resolution, or the local one with unsaved edits. */
export function ResolvedModal({ title, resolved, local, onClose }: ResolvedModalProps): ReactElement {
  return (
    <Modal wide title={`Resolved form: ${title}`} onClose={onClose}>
      {local ? (
        <div className="callout callout-info small">
          Includes your unsaved changes (computed here; the server resolves the same way on save).
        </div>
      ) : null}
      <ResolvedBody resolved={resolved} local={local} />
    </Modal>
  );
}

function ResolvedBody({ resolved, local }: Omit<ResolvedModalProps, "title" | "onClose">): ReactElement | null {
  const saved = resolved.data;
  if (!local && !saved) return <QueryState query={resolved} errorTitle="Could not resolve" />;
  const fields: MergedField[] = local ?? saved?.fields ?? [];
  return (
    <>
      {saved && (
        <div className="small muted" style={{ marginBottom: 8 }}>
          Chain: {saved.chain.map((c) => c || "base").join(" → ")}
          {saved.tactics.length > 0 && <> · tactics: {saved.tactics.join(", ")}</>}
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Field</th>
              <th>Kind</th>
              <th>Requirement</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.key}>
                <td>
                  <b>{f.label}</b> <span className="mono muted tiny">{f.key}</span>
                  {f.help && <div className="muted tiny">{f.help}</div>}
                </td>
                <td className="small">{kindText(f) || <span className="badge badge-danger">no kind</span>}</td>
                <td className="small">
                  {f.requirement}
                  {f.required_group && <div className="muted tiny">one of “{f.required_group}”</div>}
                </td>
                <td className="small">
                  <FieldDetails f={f} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function kindText(f: MergedField): string | undefined {
  return f.kind ? KIND_LABEL[f.kind] || f.kind : undefined;
}

/** The accepted types and subtypes. */
function TypeDetails({ f }: { f: MergedField }): ReactElement {
  return (
    <>
      {f.types?.length ? <div>{typesText(f, f.types)}</div> : null}
      {f.subtypes?.length ? <div className="muted">only {f.subtypes.join(", ")}</div> : null}
    </>
  );
}

function typesText(f: MergedField, types: string[]): string {
  if (f.kind === "evidence") return types.map((t) => EVIDENCE_TYPE_LABEL[t] || t).join(", ");
  return types.map(typeLabel).join(", ");
}

/** Types, subtypes, role, minimum, options and hints of one resolved field. */
function FieldDetails({ f }: { f: MergedField }): ReactElement {
  return (
    <>
      <TypeDetails f={f} />
      {f.role && <div>role: {f.role}</div>}
      {f.min ? <div>at least {f.min}</div> : null}
      {f.options?.length ? <div>{f.options.join(" / ")}</div> : null}
      {f.ioc && <span className="badge badge-danger">IOC hint</span>}{" "}
      {f.multiple && <span className="badge">several</span>}
    </>
  );
}
