// The bulletin composer's state: the form, its saved base, and saving.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "@shared/toast";
import type { Bulletin } from "@shared/types";
import { rebase } from "../common/rebase";
import { ik } from "../keys";
import { createBulletin, updateBulletin, useBulletin } from "./data";
import { EMPTY_FORM, sameForm, toBody, toForm, type BulletinForm } from "./form";

/** Set one field of the form. */
export type SetField = <K extends keyof BulletinForm>(k: K, v: BulletinForm[K]) => void;

/** What the composer reads and does. */
export interface BulletinFormState {
  q: UseQueryResult<Bulletin>;
  form: BulletinForm;
  set: SetField;
  /** The form differs from what was last loaded or saved. */
  dirty: boolean;
  /** Create or update the draft; its id, or null (with a toast) when the title is missing.
   * API errors are thrown to the caller. A new draft's page is replaced by its own URL. Saves run one
   * at a time, in order. */
  save: () => Promise<string | null>;
}

/** The composer's form for bulletin `bid` (a new draft when undefined). A live refresh replaces every
 * field without unsaved edits, and keeps the edits. */
export function useBulletinForm(
  bid: string | undefined,
  isLead: boolean,
  onCreated?: (id: string) => void,
): BulletinFormState {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useBulletin(bid);
  const [form, setForm] = useState<BulletinForm>(EMPTY_FORM);
  const [base, setBase] = useState<BulletinForm>(EMPTY_FORM);
  // The effect is keyed on the fetch time only; it reads the latest data and base through `latest`.
  const latest = useRef({ data: q.data, base });
  useLayoutEffect(() => {
    latest.current = { data: q.data, base };
  });
  const updatedAt = q.dataUpdatedAt;
  useEffect(() => {
    const { data, base: saved } = latest.current;
    if (!data) return;
    const f = toForm(data);
    setForm((current) => rebase(current, saved, f));
    setBase(f);
  }, [updatedAt]);

  // Saves run one after another, and a new draft's id is kept once created: a Publish asked for while a
  // Save is running waits for it, then updates that draft instead of creating a second one.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const created = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!bid) created.current = undefined; // composing another new one: forget the last draft created
  }, [bid]);

  const set: SetField = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const write = async (): Promise<string | null> => {
    if (!form.title.trim()) {
      toast("A title is required", { error: true });
      return null;
    }
    const sent = form;
    const body = toBody(sent, isLead);
    const id = bid ?? created.current;
    if (!id) {
      const fresh = await createBulletin(body);
      created.current = fresh.id;
      void qc.invalidateQueries({ queryKey: ik.bulletins });
      setBase(sent);
      onCreated?.(fresh.id);
      void navigate(`/bulletins/${fresh.id}`, { replace: true });
      return fresh.id;
    }
    const res = await updateBulletin(id, body);
    qc.setQueryData(ik.bulletin(id), { ...q.data, ...res });
    void qc.invalidateQueries({ queryKey: ik.bulletins });
    const f = toForm(res);
    // fields edited while the save was in flight keep the edits; the others take what was saved
    setForm((current) => rebase(current, sent, f));
    setBase(f);
    return id;
  };
  const save = (): Promise<string | null> => {
    const next = queue.current.then(write);
    queue.current = next.catch(() => undefined); // the caller shows the failure; the next save still runs
    return next;
  };
  return { q, form, set, dirty: !sameForm(form, base), save };
}
