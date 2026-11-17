// The Intel lead's local edits to a version draft, and the PUT body they make.
import type { VersionDraft } from "@shared/types";

/** What the version check edits, as the form holds it. */
export interface DraftEdits {
  text: string;
  tlp: string;
  note: string;
  /** Management descriptions by event id. */
  descs: Record<string, string>;
  /** Released (management-visible) evidence by id. */
  visible: Record<string, boolean>;
}

/** The PUT body of a draft save: only what differs from the draft as loaded. */
export interface DraftChanges {
  management_text?: string;
  tlp?: string;
  change_note?: string;
  events?: { id: string; description_management: string }[];
  evidence?: { id: string; management_visible: boolean | undefined }[];
}

/** Nothing loaded yet. */
export const EMPTY_EDITS: DraftEdits = { text: "", tlp: "", note: "", descs: {}, visible: {} };

/** The edits as the draft has them on the server. */
export function editsFromDraft(d: VersionDraft): DraftEdits {
  return {
    text: d.management_text || "",
    tlp: d.tlp || "",
    note: d.change_note || "",
    descs: Object.fromEntries(d.events.map((e) => [e.id, e.description_management || ""])),
    visible: Object.fromEntries(d.evidence.map((e) => [e.id, e.management_visible])),
  };
}

/** `record` after its copy `base` reloads as `next`: each entry edited since `base` keeps its value, every other
 * entry takes the fresh one. */
function rebaseRecord<V>(
  record: Record<string, V>,
  base: Record<string, V>,
  next: Record<string, V>,
): Record<string, V> {
  const merged = { ...next };
  for (const k of Object.keys(next)) if (k in record && record[k] !== base[k]) merged[k] = record[k] as V;
  return merged;
}

/**
 * The edits after the draft they were made on (`base`: as loaded, or as last sent) reloads as `next`: the text,
 * marking, change note, and each event description and evidence release keep the user's value when it was edited
 * since `base`, and take the fresh one otherwise. So a reload never drops an unsaved edit, and a save never drops
 * what was typed while it was in flight.
 */
export function rebaseEdits(edits: DraftEdits, base: DraftEdits, next: DraftEdits): DraftEdits {
  return {
    text: edits.text !== base.text ? edits.text : next.text,
    tlp: edits.tlp !== base.tlp ? edits.tlp : next.tlp,
    note: edits.note !== base.note ? edits.note : next.note,
    descs: rebaseRecord(edits.descs, base.descs, next.descs),
    visible: rebaseRecord(edits.visible, base.visible, next.visible),
  };
}

/** The fields, event descriptions and evidence releases that differ from the loaded draft. */
export function draftChanges(d: VersionDraft, edits: DraftEdits): DraftChanges {
  const body: DraftChanges = {};
  if (edits.text !== (d.management_text || "")) body.management_text = edits.text;
  if (edits.tlp !== (d.tlp || "")) body.tlp = edits.tlp;
  if (edits.note !== (d.change_note || "")) body.change_note = edits.note;
  const events = d.events
    .filter((e) => (edits.descs[e.id] ?? "") !== (e.description_management || ""))
    .map((e) => ({ id: e.id, description_management: edits.descs[e.id] || "" }));
  if (events.length) body.events = events;
  const evidence = d.evidence
    .filter((e) => !e.tombstoned && edits.visible[e.id] !== e.management_visible)
    .map((e) => ({ id: e.id, management_visible: edits.visible[e.id] }));
  if (evidence.length) body.evidence = evidence;
  return body;
}
