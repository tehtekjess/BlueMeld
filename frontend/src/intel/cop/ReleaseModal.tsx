import { useEffect, useRef, useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import type { CopRelease, Workspace } from "@shared/types";
import { useWorkspaces } from "../common/hooks";
import { TlpSelect } from "../common/TlpSelect";
import { DEFAULT_TLP } from "../constants";
import { COP_LAYERS, LAYER_LABEL } from "./constants";
import { useRefreshCop } from "./data";

/** `arr` with `v` added (on) or removed (off). */
function toggle(arr: string[], v: string, on: boolean): string[] {
  return on ? [...arr, v] : arr.filter((x) => x !== v);
}

interface ReleaseModalProps {
  onClose: () => void;
  /** Called after the release is published, before the dialog closes. */
  onDone: () => void;
}

/** Publish a release of chosen COP layers to chosen workspaces, or to Management only. */
export function ReleaseModal({ onClose, onDone }: ReleaseModalProps): ReactElement {
  const refresh = useRefreshCop();
  const { list: workspaces, query: wsQuery } = useWorkspaces();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tlp, setTlp] = useState(DEFAULT_TLP);
  const [layers, setLayers] = useState<string[]>(["baseline"]);
  const [ws, setWs] = useState<string[]>([]);
  const [mgmtOnly, setMgmtOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  // When the workspaces load (or their number changes) and none is chosen yet, choose them all.
  // Only the count triggers it, so unticking every workspace afterwards sticks.
  const latest = useRef({ workspaces, ws });
  latest.current = { workspaces, ws };
  useEffect(() => {
    const { workspaces: all, ws: chosen } = latest.current;
    if (all.length && !chosen.length) setWs(all.map((w) => w.id));
  }, [workspaces.length]);
  const publish = async () => {
    setBusy(true);
    try {
      const r = await api.post<CopRelease>("/intel/cop/releases", {
        title: title.trim() || null,
        note,
        tlp,
        layers,
        workspace_ids: mgmtOnly ? [] : ws,
        management_only: mgmtOnly,
      });
      toast(`Release #${r.number} published`);
      refresh();
      onDone();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      wide
      title="Release the COP"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!layers.length || (!mgmtOnly && !ws.length)}
            onClick={publish}
          >
            Publish release
          </Button>
        </>
      }
    >
      <p className="muted small">
        A release freezes the chosen layers of the COP. Each team gets it in its map with a diff and imports what it
        wants; nothing changes on a team's map until it imports.
      </p>
      <Field label="Title">
        <input
          className="input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="COP vN (default)"
          autoFocus
        />
      </Field>
      <Field label="Note to the teams">
        <AutoTextarea value={note} onChange={(e) => setNote(e.target.value)} minRows={2} />
      </Field>
      <Field label="TLP">
        <TlpSelect value={tlp} onChange={(v) => setTlp(v || DEFAULT_TLP)} allowEmpty={false} />
      </Field>
      <Field
        label="Layers"
        hint="Red infrastructure first adds a COP system for every vetted IP and domain IOC. Actor TTPs are accepted reports drawn on COP systems, without the reporting team."
      >
        <div className="col" style={{ gap: 4 }}>
          {COP_LAYERS.map((l) => (
            <label key={l} className="check">
              <input
                type="checkbox"
                checked={layers.includes(l)}
                onChange={(e) => setLayers(toggle(layers, l, e.target.checked))}
              />{" "}
              {LAYER_LABEL[l]}
            </label>
          ))}
        </div>
      </Field>
      <ReleaseTo workspaces={wsQuery} chosen={ws} onChosen={setWs} mgmtOnly={mgmtOnly} onMgmtOnly={setMgmtOnly} />
    </Modal>
  );
}

interface ReleaseToProps {
  /** The workspaces to tick from; their load error stands in for the checklist when they fail. */
  workspaces: QueryLike<Workspace[]>;
  chosen: string[];
  onChosen: (ids: string[]) => void;
  mgmtOnly: boolean;
  onMgmtOnly: (on: boolean) => void;
}

function ReleaseTo({ workspaces, chosen, onChosen, mgmtOnly, onMgmtOnly }: ReleaseToProps): ReactElement {
  const labels = useLabels();
  return (
    <Field label="Release to">
      <label className="check">
        <input type="checkbox" checked={mgmtOnly} onChange={(e) => onMgmtOnly(e.target.checked)} /> {labels.management}{" "}
        only (no team receives it)
      </label>
      {!mgmtOnly && (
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
                    checked={chosen.includes(w.id)}
                    onChange={(e) => onChosen(toggle(chosen, w.id, e.target.checked))}
                  />{" "}
                  {w.name}
                </label>
              ))}
            </div>
          )}
        </QueryView>
      )}
    </Field>
  );
}
