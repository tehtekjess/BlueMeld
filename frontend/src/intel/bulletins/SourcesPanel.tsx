import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { TtpKey } from "@shared/ttp/TtpKey";
import type { Bulletin, IntelTTPRow } from "@shared/types";
import { useWorkspaces } from "../common/hooks";
import { useSourceReports } from "./data";
import { TtpPickList } from "./TtpPickList";

type Source = NonNullable<Bulletin["sources"]>[number];

interface KnownReport {
  key?: string;
  title: string;
  workspace_id: string;
}

/** What is known about each source id: the bulletin's own sources, then any loaded report. */
function knownReports(sources: Source[], loaded: IntelTTPRow[]): Map<string, KnownReport> {
  const known = new Map<string, KnownReport>();
  sources.forEach((s) => known.set(s.id, s));
  loaded.forEach((t) => known.set(t.id, { key: t.key, title: t.title, workspace_id: t.workspace_id }));
  return known;
}

interface SourcesPanelProps {
  /** The source report ids in the form. */
  value: string[];
  /** The sources as the server has them (with their titles). */
  sources: Source[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}

/** The TTP reports a draft is composed from (Intel only; never shown to recipients). */
export function SourcesPanel({ value, sources, onChange, disabled }: SourcesPanelProps): ReactElement | null {
  const labels = useLabels();
  const { name: wsName } = useWorkspaces();
  const [picking, setPicking] = useState(false);
  const [sel, setSel] = useState<string[]>(value);
  const all = useSourceReports(picking || value.some((id) => !sources.find((s) => s.id === id)));
  const known = knownReports(sources, all.data ?? []);
  if (!value.length && disabled) return null;
  return (
    <div className="panel panel-pad">
      <div className="row">
        <div className="section-title grow">Composed from ({labels.intel_cell} only)</div>
        {!disabled && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSel(value);
              setPicking(true);
            }}
          >
            Edit
          </Button>
        )}
      </div>
      {value.length ? (
        <ul className="plain-list">
          {value.map((id) => {
            const s = known.get(id);
            return (
              <li key={id} className="row" style={{ gap: 6 }}>
                {s?.key && <TtpKey k={s.key} />}
                <Link to={`/t/${id}`} className="ellipsis">
                  {s?.title || id}
                </Link>
                {s && <span className="muted small nowrap">· {wsName(s.workspace_id)}</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="muted small">Not linked to any TTP report.</div>
      )}
      {picking && (
        <Modal
          wide
          title="Source TTP reports"
          onClose={() => setPicking(false)}
          footer={
            <>
              <Button onClick={() => setPicking(false)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(sel);
                  setPicking(false);
                }}
              >
                Use {sel.length} report{sel.length === 1 ? "" : "s"}
              </Button>
            </>
          }
        >
          <p className="muted small">
            Sources are recorded for the {labels.intel_cell} only. Changing them does not change the draft's indicators;
            add or remove those by hand.
          </p>
          <TtpPickList reports={all} sel={sel} onChange={setSel} />
        </Modal>
      )}
    </div>
  );
}
