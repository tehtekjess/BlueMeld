import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast, toastError } from "@shared/toast";
import type { TTPReport } from "@shared/types";
import { rebase } from "../common/rebase";
import { ik } from "../keys";
import { saveZone } from "./data";
import { changedKeys, zoneChanges, zoneOf, type ZoneForm, type ZoneKey } from "./zoneForm";

/** The Intel zone's form state and its save. */
export interface ZoneFormState {
  form: ZoneForm;
  set: <K extends ZoneKey>(k: K, v: ZoneForm[K]) => void;
  /** The fields edited since the last load or save. */
  dirtyKeys: ZoneKey[];
  busy: boolean;
  save: () => Promise<void>;
  /** Drop the unsaved edits. */
  discard: () => void;
}

/** The Intel zone's form on report `t`: it takes fresh server values in every field the analyst
 * hasn't edited, and saves only the edited fields. */
export function useZoneForm(t: TTPReport, canFinalize: boolean, onSaved: () => void): ZoneFormState {
  const qc = useQueryClient();
  const server = zoneOf(t);
  const [form, setForm] = useState<ZoneForm>(server);
  const base = useRef<ZoneForm>(server);
  const [busy, setBusy] = useState(false);
  const dirtyKeys = changedKeys(form, base.current);
  // On a reload, the fields the analyst edited keep their edits and every other field takes the fresh
  // server value, so Save sends only the edits. The effect is keyed on the fields the zone shows; it
  // reads the latest report through `latest`.
  const latest = useRef(t);
  useLayoutEffect(() => {
    latest.current = t;
  });
  useEffect(() => {
    const next = zoneOf(latest.current);
    const prev = base.current;
    setForm((f) => rebase(f, prev, next));
    base.current = next;
  }, [
    t.updated_at,
    t.threat_actor?.id,
    t.attribution_confidence,
    t.tlp,
    t.management_text,
    t.intel_assessment,
    t.attribution_rationale,
  ]);
  const set = <K extends ZoneKey>(k: K, v: ZoneForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    const sent = form;
    const body = zoneChanges(sent, dirtyKeys, canFinalize);
    if (!Object.keys(body).length) return;
    setBusy(true);
    try {
      const res = await saveZone(t.id, body);
      qc.setQueryData(ik.ttp(t.id), res);
      base.current = zoneOf(res);
      // fields edited while the save was in flight keep the edits; the others take what was saved
      setForm((current) => rebase(current, sent, zoneOf(res)));
      toast("Intel zone saved");
      onSaved();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { form, set, dirtyKeys, busy, save, discard: () => setForm(base.current) };
}
