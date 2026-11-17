// One evidence item in the Evidence tab: its number, caption, type, hash, what relies on it,
// and its handling (management-visible, download, tombstone).
import type { ReactElement } from "react";
import { Download, XCircle } from "lucide-react";
import { download } from "@shared/api";
import { evidenceUrl } from "@shared/board/evidence";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { toastError } from "@shared/toast";
import { bytes, EVIDENCE_TYPE_LABEL, fmtTime, plural } from "@shared/format";
import type { Evidence } from "@shared/types";
import { useFieldDraft } from "../common/useFieldDraft";
import { canEdit, useBoardCtx } from "../ctx";

/** How much of a text item names it in the caption's placeholder, and when it has no caption. */
const PLACEHOLDER_TEXT_CHARS = 60;
const NAME_TEXT_CHARS = 80;
/** Hash characters shown in the row (the full hash is in the title). */
const HASH_SHOWN_CHARS = 12;

const EVIDENCE_TYPES = Object.entries(EVIDENCE_TYPE_LABEL);

/** What relies on the item, from its `referenced_by` ("event:<id>", "observable:<id>", "ttp…"). */
function refCounts(refs: string[] = []): { events: number; observables: number; ttp: number } {
  const c = { events: 0, observables: 0, ttp: 0 };
  for (const r of refs) {
    const kind = r.split(":")[0] ?? r;
    if (kind === "event") c.events++;
    else if (kind === "observable") c.observables++;
    else if (kind.startsWith("ttp")) c.ttp++;
  }
  return c;
}

/** Updates an evidence item; settles once the board has reloaded (a failure is toasted). */
export type EvidencePatch = (id: string, body: Record<string, unknown>) => Promise<void>;

function Caption({ e, editable, patch }: { e: Evidence; editable: boolean; patch: EvidencePatch }): ReactElement {
  if (!editable)
    return <span className="ellipsis grow">{e.caption || e.filename || (e.text || "").slice(0, NAME_TEXT_CHARS)}</span>;
  return <CaptionBox e={e} patch={patch} />;
}

/** The caption box: saved on blur or Enter when changed; a caption saved meanwhile (by someone else, or a
 * refresh) doesn't replace what is being typed. */
function CaptionBox({ e, patch }: { e: Evidence; patch: EvidencePatch }): ReactElement {
  const draft = useFieldDraft(e.caption);
  return (
    <input
      className="input input-sm grow"
      value={draft.text}
      placeholder={
        e.kind === "image"
          ? "Caption: what to look at"
          : e.filename || (e.text || "").slice(0, PLACEHOLDER_TEXT_CHARS) || "Caption"
      }
      onChange={(x) => draft.setText(x.target.value)}
      onFocus={draft.onFocus}
      onBlur={() => {
        draft.onBlur();
        if (draft.text !== e.caption) void patch(e.id, { caption: draft.text });
      }}
      onKeyDown={(x) => x.key === "Enter" && x.currentTarget.blur()}
      aria-label="Caption"
    />
  );
}

/** The type select: quick changes are saved one at a time, the last one winning. */
function EvidenceTypeSelect({ e, patch }: { e: Evidence; patch: EvidencePatch }): ReactElement {
  const type = useLatestChoice(e.evidence_type, (v) => patch(e.id, { evidence_type: v }));
  return (
    <select
      className="select input-sm"
      style={{ width: 118 }}
      value={type.value}
      onChange={(x) => type.choose(x.target.value)}
      aria-label="Evidence type"
    >
      {EVIDENCE_TYPES.map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}

function EvidenceType({ e, editable, patch }: { e: Evidence; editable: boolean; patch: EvidencePatch }): ReactElement {
  if (!editable) return <span className="badge">{EVIDENCE_TYPE_LABEL[e.evidence_type] || e.evidence_type}</span>;
  return <EvidenceTypeSelect e={e} patch={patch} />;
}

/** "2 events · 1 TTP report", or "unreferenced". */
function Reliance({ refs }: { refs: string[] | undefined }): ReactElement {
  const c = refCounts(refs);
  if (!c.events && !c.observables && !c.ttp) return <span className="badge badge-warn">unreferenced</span>;
  return (
    <span title="What relies on it">
      {[
        c.events && plural(c.events, "event"),
        c.observables && plural(c.observables, "observable"),
        c.ttp && plural(c.ttp, "TTP report"),
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

function Meta({ e }: { e: Evidence }): ReactElement {
  return (
    <div className="faint tiny row wrap" style={{ gap: 6 }}>
      <span className="mono" title={`SHA-256 ${e.sha256}`}>
        sha256 {e.sha256.slice(0, HASH_SHOWN_CHARS)}…
      </span>
      <span>{bytes(e.size)}</span>
      <span>
        {e.uploaded_by_name || ""} {fmtTime(e.created_at)}
      </span>
      {e.tombstoned ? <span className="badge badge-danger">tombstoned</span> : <Reliance refs={e.referenced_by} />}
      {e.management_visible && <span className="badge badge-info">management-visible</span>}
    </div>
  );
}

interface ControlsProps {
  e: Evidence;
  patch: EvidencePatch;
  onTombstone: (e: Evidence) => void;
}

/** The management-visible switch: quick changes are saved one at a time, the last one winning. */
function ManagementVisible({ e, patch }: { e: Evidence; patch: EvidencePatch }): ReactElement {
  const visible = useLatestChoice(e.management_visible, (v) => patch(e.id, { management_visible: v }));
  return (
    <label className="check tiny" title="Management may download this item with the reports that cite it">
      <input type="checkbox" checked={visible.value} onChange={(x) => visible.choose(x.target.checked)} /> mgmt
    </label>
  );
}

/** Management-visible, Download, and Tombstone: none of them for a tombstoned item. */
function Controls({ e, patch, onTombstone }: ControlsProps): ReactElement | null {
  const b = useBoardCtx();
  if (e.tombstoned) return null;
  return (
    <>
      {b.perms.can_mark_management_visible && <ManagementVisible e={e} patch={patch} />}
      <Button
        size="sm"
        variant="ghost"
        icon={<Download size={13} />}
        onClick={() => download(`/evidence/${e.id}/download`).catch(toastError)}
        aria-label="Download"
        title="Download"
      />
      {b.perms.can_tombstone && (
        <Button
          size="sm"
          variant="ghost"
          icon={<XCircle size={13} />}
          onClick={() => onTombstone(e)}
          aria-label="Tombstone"
          title="Tombstone…"
        />
      )}
    </>
  );
}

export interface EvidenceRowProps {
  e: Evidence;
  /** The item's number on the board ("E3"). */
  n: number;
  patch: EvidencePatch;
  onTombstone: (e: Evidence) => void;
}

export function EvidenceRow({ e, n, patch, onTombstone }: EvidenceRowProps): ReactElement {
  const b = useBoardCtx();
  const live = !e.tombstoned;
  const cardId = e.card_id;
  return (
    <li className={cx(e.tombstoned && "tombstoned")} data-evidence-id={e.id}>
      <button className="ev-ref" onClick={() => cardId && b.focusCard(cardId)} title="Show the card">
        E{n}
      </button>
      {e.kind === "image" && live && (
        <a href={evidenceUrl(e.id)} target="_blank" rel="noreferrer">
          <img className="r-thumb" src={evidenceUrl(e.id)} alt="" />
        </a>
      )}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row" style={{ gap: 6 }}>
          <Caption e={e} editable={canEdit(b) && live} patch={patch} />
          <EvidenceType e={e} editable={b.perms.can_post && live} patch={patch} />
        </div>
        <Meta e={e} />
      </div>
      <div className="row" style={{ gap: 2 }}>
        <Controls e={e} patch={patch} onTombstone={onTombstone} />
      </div>
    </li>
  );
}
