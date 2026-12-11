// Under the header: the what's-next strip, the questions on the plan it serves, the current hypothesis, and where a
// consolidated board went.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { GitMerge, Lightbulb } from "lucide-react";
import type { BoardHeader, Card } from "@shared/types";
import { BoardPlanBanner } from "./BoardPlanBanner";
import type { ModalState } from "./modalState";
import { NextSteps } from "./NextSteps";

export interface BoardBannersProps {
  b: BoardHeader;
  wsId: string;
  /** A click on the hypothesis bar: change it (H), or read it in the Summary tab. */
  onHypothesis: () => void;
  /** Open one of the board's dialogs (the what's-next strip's actions). */
  onModal: (m: ModalState) => void;
  /** Show the Summary tab's Plan section. */
  onShowPlan: () => void;
  /** The board's cards, once loaded (the what's-next strip counts their untagged values). */
  cards: readonly Card[] | undefined;
}

export function BoardBanners({ b, wsId, onHypothesis, onModal, onShowPlan, cards }: BoardBannersProps): ReactElement {
  const inv = b.investigation;
  return (
    <>
      <NextSteps b={b} cards={cards} onModal={onModal} onHypothesis={onHypothesis} />
      <BoardPlanBanner invId={inv.id} wsId={wsId} onShowPlan={onShowPlan} />
      {b.hypothesis && (
        <button type="button" className="hyp-bar" onClick={onHypothesis} title="Current hypothesis (H to change)">
          <Lightbulb size={13} /> <span className="ellipsis">{b.hypothesis.text}</span>
        </button>
      )}
      {inv.raw_status === "merged" && inv.merged_into_id && (
        <div className="callout callout-info" style={{ margin: "8px 16px 0" }}>
          <GitMerge size={15} /> Consolidated.{" "}
          <Link to={`/w/${wsId}/i/${inv.merged_into_id}`}>Open the surviving board</Link>
        </div>
      )}
    </>
  );
}
