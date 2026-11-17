import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { DraftGap, TTPReport, VersionDetail, VersionDraft } from "@shared/types";
import { ik } from "../keys";
import { useTtpReport } from "../review/data";
import { saveVersionDraft, usePreviousVersion, useVersionDraft } from "./data";
import {
  draftChanges,
  editsFromDraft,
  EMPTY_EDITS,
  rebaseEdits,
  type DraftChanges,
  type DraftEdits,
} from "./draftEdits";

/** The page's writes that run one at a time (see `useDraftActions`). */
export type DraftBusy = "save" | "forward";

/** Everything the version check page holds: the queries, the local edits, and the dialogs. */
export interface VersionEditorState {
  ttp: UseQueryResult<TTPReport>;
  draftQ: UseQueryResult<VersionDraft>;
  prevQ: UseQueryResult<VersionDetail>;
  edits: DraftEdits;
  setEdit: <K extends keyof DraftEdits>(k: K, v: DraftEdits[K]) => void;
  /** The PUT body for the unsaved edits; null until the draft has loaded. */
  changes: DraftChanges | null;
  dirty: boolean;
  /** Save the unsaved edits, if any; resolves to the fresh draft (or the loaded one). Rejects on failure. */
  save: () => Promise<VersionDraft | null>;
  /** Save the unsaved edits even when there are none (which stores the check); resolves to the fresh draft. */
  store: () => Promise<VersionDraft>;
  waiveGap: DraftGap | null;
  setWaiveGap: (g: DraftGap | null) => void;
  replay: boolean;
  setReplay: (on: boolean) => void;
}

/** The version check of TTP report `id`: its draft, the previous version, and the local edits,
 * reloaded whenever a fresh draft arrives from the server. */
export function useVersionEditor(id: string): VersionEditorState {
  const qc = useQueryClient();
  const ttp = useTtpReport(id);
  const draftQ = useVersionDraft(id);
  const d = draftQ.data;
  const prevQ = usePreviousVersion(d?.previous?.id);
  const [edits, setEdits] = useState<DraftEdits>(EMPTY_EDITS);
  const [loadedAt, setLoadedAt] = useState(0);
  const [waiveGap, setWaiveGap] = useState<DraftGap | null>(null);
  const [replay, setReplay] = useState(false);

  // What the edits were last measured against: the draft as loaded, or the edits as last sent. When a fresh
  // draft arrives (a reload, or the answer to a save), each edit made since then keeps its value and every
  // other field takes the fresh one, so neither a reload nor a save drops what the lead typed meanwhile.
  const based = useRef<DraftEdits | null>(null);
  // The effect is keyed on the draft's update time; it reads the draft and the last load through `latest`.
  const latest = useRef({ d, loadedAt });
  useLayoutEffect(() => {
    latest.current = { d, loadedAt };
  });
  const updatedAt = draftQ.dataUpdatedAt;
  useEffect(() => {
    const { d: draft, loadedAt: last } = latest.current;
    if (!draft || updatedAt === last) return;
    setLoadedAt(updatedAt);
    const next = editsFromDraft(draft);
    const base = based.current;
    setEdits((e) => (base ? rebaseEdits(e, base, next) : next));
    based.current = next;
  }, [updatedAt]);

  const changes = useMemo(() => (d ? draftChanges(d, edits) : null), [d, edits]);
  const dirty = !!changes && Object.keys(changes).length > 0;
  const store = async (): Promise<VersionDraft> => {
    const sent = edits;
    const res = await saveVersionDraft(id, changes ?? {});
    based.current = sent; // the answer replaces what was sent; later edits stay
    qc.setQueryData(ik.versionDraft(id), res);
    void qc.invalidateQueries({ queryKey: ik.ttp(id) });
    return res;
  };
  const save = async (): Promise<VersionDraft | null> => (dirty ? store() : (d ?? null));
  const setEdit = <K extends keyof DraftEdits>(k: K, v: DraftEdits[K]) => setEdits((e) => ({ ...e, [k]: v }));
  return {
    ttp,
    draftQ,
    prevQ,
    edits,
    setEdit,
    changes,
    dirty,
    save,
    store,
    waiveGap,
    setWaiveGap,
    replay,
    setReplay,
  };
}
