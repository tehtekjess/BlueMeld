// The editable copy of a system's details, kept in step with live changes from other people.
import { useEffect, useRef, useState } from "react";
import type { System } from "@shared/types";

/** The fields the details form edits. */
export type SystemDraft = Pick<
  System,
  "label" | "kind" | "device_type" | "band" | "role" | "owner" | "criticality" | "notes" | "subnet_id"
>;

/** The draft's fields, in the order a save sends them. */
const DRAFT_KEYS = [
  "label",
  "kind",
  "device_type",
  "band",
  "role",
  "owner",
  "criticality",
  "notes",
  "subnet_id",
] as const satisfies readonly (keyof SystemDraft)[];

type DraftKey = (typeof DRAFT_KEYS)[number];

/** The stored values, as the form edits them. */
export function draftOf(s: System): SystemDraft {
  return {
    label: s.label,
    kind: s.kind,
    device_type: s.device_type || "",
    band: s.band,
    role: s.role,
    owner: s.owner,
    criticality: s.criticality,
    notes: s.notes,
    subnet_id: s.subnet_id,
  };
}

const same = (a: SystemDraft, b: SystemDraft, k: DraftKey): boolean => (a[k] ?? "") === (b[k] ?? "");

function copyField<K extends DraftKey>(to: SystemDraft, from: Pick<SystemDraft, K>, k: K): void {
  to[k] = from[k];
}

/** Every field this user has not touched follows the new stored value. */
function followLive(cur: SystemDraft, synced: SystemDraft, next: SystemDraft): SystemDraft {
  const out = { ...cur };
  for (const k of DRAFT_KEYS) if (same(cur, synced, k)) copyField(out, next, k);
  return out;
}

export interface SystemDraftState {
  draft: SystemDraft;
  setDraft: (d: SystemDraft) => void;
  /** The stored values. */
  base: SystemDraft;
  /** The fields that differ from the stored values, in save order. */
  changed: DraftKey[];
}

/** The details form's draft of `s`. When someone else saves (a live refresh), every field this
 * user has not touched follows the new value, so it is neither shown as an unsaved change nor
 * written back on Save. */
export function useSystemDraft(s: System): SystemDraftState {
  const base = draftOf(s);
  const baseKey = JSON.stringify(base);
  const [draft, setDraft] = useState<SystemDraft>(() => draftOf(s));
  // The stored values the form last took in, and the newest ones (read when they change).
  const synced = useRef(base);
  const latest = useRef(base);
  latest.current = base;
  useEffect(() => {
    const prev = synced.current;
    const next = latest.current;
    setDraft((cur) => followLive(cur, prev, next));
    synced.current = next;
  }, [baseKey]);
  const changed = DRAFT_KEYS.filter((k) => !same(draft, base, k));
  return { draft, setDraft, base, changed };
}
