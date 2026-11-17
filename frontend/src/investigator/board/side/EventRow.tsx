// One event in the Events tab: its summary, evidence, review lock, and the team's actions on it.
import type { ReactElement } from "react";
import { Lock, Pencil, Trash2, Wand2 } from "lucide-react";
import { EventSummary } from "@shared/board/EventSummary";
import { cx } from "@shared/ui/cx";
import { useSubmit } from "@shared/ui/useSubmit";
import type { TimelineEvent } from "@shared/types";
import { useSystemPanel } from "../../systems/context";
import { EvRefs } from "../common/EvRefs";
import { canEdit, useBoardCtx } from "../ctx";
import { draftFromEvent } from "../forms/eventDraft";

const FROZEN_TITLE = "Frozen while a report that cites it is under review";

interface EditActionsProps {
  e: TimelineEvent;
  frozen: boolean;
  onRewrite: (id: string) => Promise<void>;
  onDelete: (e: TimelineEvent) => void;
}

/** Rewrite (with the coach on), Edit, and Delete; Edit and Delete wait while a report under review
 * cites the event. */
function EditActions({ e, frozen, onRewrite, onDelete }: EditActionsProps): ReactElement {
  const b = useBoardCtx();
  const coachOn = b.board.coach.enabled && !b.board.coach.paused;
  const rewrite = useSubmit(() => onRewrite(e.id));
  return (
    <>
      {coachOn && !frozen && (
        <button
          className="linklike tiny"
          disabled={rewrite.busy}
          onClick={() => void rewrite.submit()}
          title="The coach drafts the management description"
        >
          <Wand2 size={10} /> Rewrite
        </button>
      )}
      <button
        className="linklike tiny"
        disabled={frozen}
        onClick={() => b.openEvent(draftFromEvent(e))}
        title={frozen ? FROZEN_TITLE : "Edit"}
      >
        <Pencil size={10} /> Edit
      </button>
      <button
        className="linklike tiny danger"
        disabled={frozen}
        onClick={() => onDelete(e)}
        title={frozen ? FROZEN_TITLE : "Delete"}
      >
        <Trash2 size={10} />
      </button>
    </>
  );
}

export interface EventRowProps {
  e: TimelineEvent;
  /** Selected for "Report as TTP". */
  picked: boolean;
  /** The open TTP draft's key when the event can be added to it (not cited yet). */
  addTo: string | null;
  /** Evidence id to its number on the board, and to the card it came from. */
  evIndex: Map<string, number>;
  evCard: Map<string, string | null>;
  /** Cite the event in the open draft; the row's Add waits until the board has reloaded. */
  onAddToDraft: (id: string) => Promise<void>;
  /** Ask the coach for the management description; the row's Rewrite waits for it. */
  onRewrite: (id: string) => Promise<void>;
  onDelete: (e: TimelineEvent) => void;
}

export function EventRow({
  e,
  picked,
  addTo,
  evIndex,
  evCard,
  onAddToDraft,
  onRewrite,
  onDelete,
}: EventRowProps): ReactElement {
  const b = useBoardCtx();
  const edit = canEdit(b);
  const systemPanel = useSystemPanel();
  const frozenBy = e.frozen_by;
  const add = useSubmit(() => onAddToDraft(e.id));
  const openEvidence = (id: string): void => {
    const card = evCard.get(id);
    if (card) b.focusCard(card);
  };
  return (
    <li className={cx(picked && "picked")} data-event-id={e.id}>
      <div className="row" style={{ alignItems: "flex-start", gap: 8 }}>
        {edit && (
          <input
            type="checkbox"
            className="ev-check"
            checked={picked}
            onChange={() => b.toggleEvent(e.id)}
            aria-label="Select for a TTP report"
          />
        )}
        <div className="grow" style={{ minWidth: 0 }}>
          <EventSummary ev={e} compact onSystem={systemPanel.open} />
        </div>
      </div>
      <div className="row small wrap" style={{ gap: 6 }}>
        <EvRefs ids={e.evidence_ids} index={evIndex} onOpen={openEvidence} />
        {!e.description_management && (e.source ?? e.target) && (
          <span className="badge badge-warn">no management text</span>
        )}
        {frozenBy && (
          <button
            type="button"
            className="linklike tiny"
            onClick={() => b.openTtp(frozenBy)}
            title="Cited by a TTP report under review; it unlocks when the report comes back"
          >
            <Lock size={10} /> cited by a report in review
          </button>
        )}
        <span className="spacer" />
        {addTo && (
          <button type="button" className="linklike tiny" disabled={add.busy} onClick={() => void add.submit()}>
            Add to {addTo}
          </button>
        )}
        {edit && e.kind !== "containment" && (
          <EditActions e={e} frozen={!!frozenBy} onRewrite={onRewrite} onDelete={onDelete} />
        )}
      </div>
    </li>
  );
}
