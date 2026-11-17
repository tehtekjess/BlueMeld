// What changes from the previous version to the one being prepared, as table rows (shared/ui/DiffTable.tsx).
import type { DiffCell, DiffRow } from "@shared/diff";
import { ATTRIBUTION_LABEL, fmtUtc } from "@shared/format";
import type {
  Evidence,
  SystemRef,
  TimelineEvent,
  TTPReportObservable,
  TTPSnapshot,
  VersionDetail,
} from "@shared/types";

/** The edits that go into this version but are not in the snapshot yet. */
export interface DraftText {
  text: string;
  tlp: string;
  descs: Record<string, string>;
}

const text = (s: string): DiffCell => ({ kind: "text", text: s });
const orDash = (s: string | null | undefined): DiffCell => text(s || "—");
const row = (label: string, from: DiffCell, to: DiffCell, changed: boolean): DiffRow[] =>
  changed ? [{ label, from, to }] : [];

/** The items only in `b` (added) and only in `a` (removed), by key. */
export function setDiff<T>(a: readonly T[], b: readonly T[], key: (x: T) => string): { added: T[]; removed: T[] } {
  const ak = new Set(a.map(key));
  const bk = new Set(b.map(key));
  return { added: b.filter((x) => !ak.has(key(x))), removed: a.filter((x) => !bk.has(key(x))) };
}

function actorText(s: TTPSnapshot): string {
  return `${s.threat_actor?.name || "—"} (${ATTRIBUTION_LABEL[s.attribution_confidence] || s.attribution_confidence})`;
}

function actorChanged(ps: TTPSnapshot, snap: TTPSnapshot): boolean {
  return ps.threat_actor?.id !== snap.threat_actor?.id || ps.attribution_confidence !== snap.attribution_confidence;
}

function seenRows(ps: TTPSnapshot, snap: TTPSnapshot): DiffRow[] {
  return [
    ...row(
      "First seen",
      text(fmtUtc(ps.first_seen, ps.precision)),
      text(fmtUtc(snap.first_seen, snap.precision)),
      ps.first_seen !== snap.first_seen,
    ),
    ...row(
      "Last seen",
      text(fmtUtc(ps.last_seen, ps.precision)),
      text(fmtUtc(snap.last_seen, snap.precision)),
      ps.last_seen !== snap.last_seen,
    ),
  ];
}

/** The single-value fields, in display order. */
function fieldRows(prev: VersionDetail, snap: TTPSnapshot, draft: DraftText, management: string): DiffRow[] {
  const ps = prev.snapshot;
  const tlp = draft.tlp || null;
  return [
    ...row(
      `Text for ${management}`,
      orDash(ps.management_text),
      orDash(draft.text),
      (ps.management_text || "") !== draft.text,
    ),
    ...row("TLP", { kind: "tlp", tlp: prev.tlp }, { kind: "tlp", tlp }, prev.tlp !== tlp),
    ...row("Technique", orDash(ps.attack_id), orDash(snap.attack_id), ps.attack_id !== snap.attack_id),
    ...row("Actor", text(actorText(ps)), text(actorText(snap)), actorChanged(ps, snap)),
    ...seenRows(ps, snap),
    ...row(
      "Assessment",
      orDash(ps.intel_assessment),
      orDash(snap.intel_assessment),
      (ps.intel_assessment || "") !== (snap.intel_assessment || ""),
    ),
  ];
}

function listRow(label: string, added: string[], removed: string[]): DiffRow[] {
  if (!added.length && !removed.length) return [];
  return [
    {
      label,
      from: removed.length ? { kind: "list", change: "del", items: removed } : text("—"),
      to: added.length ? { kind: "list", change: "add", items: added } : text("—"),
    },
  ];
}

const systemText = (s: SystemRef) => `${s.label} (${s.role})`;
const observableText = (o: TTPReportObservable) => `${o.value}${o.field_label ? ` · ${o.field_label}` : ""}`;
const eventText = (e: TimelineEvent) => `${fmtUtc(e.occurred_at, e.precision)} ${e.kind}`;
const evidenceText = (e: Evidence) => e.caption || e.filename || e.id;

/** Systems, observables, events and evidence added or removed. */
function listRows(ps: TTPSnapshot, snap: TTPSnapshot): DiffRow[] {
  const sys = setDiff(ps.systems, snap.systems, (s) => `${s.system_id}:${s.role}`);
  const obs = setDiff(ps.observables, snap.observables, (o) => `${o.observable_id}:${o.field_key}`);
  const evs = setDiff(ps.events, snap.events, (e) => e.id);
  const evd = setDiff(ps.evidence, snap.evidence, (e) => e.id);
  return [
    ...listRow("Systems", sys.added.map(systemText), sys.removed.map(systemText)),
    ...listRow("Observables", obs.added.map(observableText), obs.removed.map(observableText)),
    ...listRow("Events", evs.added.map(eventText), evs.removed.map(eventText)),
    ...listRow("Evidence", evd.added.map(evidenceText), evd.removed.map(evidenceText)),
  ];
}

/** Events in both versions whose description for Management changed. */
function rewordRows(ps: TTPSnapshot, snap: TTPSnapshot, descs: Record<string, string>): DiffRow[] {
  const prevEv = new Map(ps.events.map((e) => [e.id, e]));
  const reworded = snap.events.filter((e) => {
    const before = prevEv.get(e.id);
    return (
      before !== undefined && (before.description_management || "") !== (descs[e.id] ?? e.description_management ?? "")
    );
  });
  if (!reworded.length) return [];
  return [
    {
      label: "Event descriptions",
      from: text(`${reworded.length} reworded`),
      to: { kind: "lines", lines: reworded.map((e) => ({ id: e.id, text: descs[e.id] ?? e.description_management })) },
    },
  ];
}

/** Every change from `prev` to the version being prepared (snapshot `snap` plus the draft's edits). */
export function versionDiff(prev: VersionDetail, snap: TTPSnapshot, draft: DraftText, management: string): DiffRow[] {
  return [
    ...fieldRows(prev, snap, draft, management),
    ...listRows(prev.snapshot, snap),
    ...rewordRows(prev.snapshot, snap, draft.descs),
  ];
}
