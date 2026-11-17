import type { ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import type { TTPReport } from "@shared/types";
import { ReplayOverlay } from "../common/ReplayOverlay";
import { fetchReportReplay } from "./data";
import { ForwardModal } from "./ForwardModal";
import { HoldModal } from "./HoldModal";
import { ReturnModal } from "./ReturnModal";

/** The dialogs the review page's header opens. */
export type ReviewModalKind = "return" | "hold" | "forward" | "replay";

interface ReviewModalsProps {
  modal: ReviewModalKind | null;
  t: TTPReport;
  /** The report id from the URL. */
  id: string;
  isLead: boolean;
  workspaceName: string;
  onClose: () => void;
  /** Called after a return, hold or forward. */
  onDone: () => void;
}

/** The open header dialog, if any. */
export function ReviewModals({
  modal,
  t,
  id,
  isLead,
  workspaceName,
  onClose,
  onDone,
}: ReviewModalsProps): ReactElement | null {
  const navigate = useNavigate();
  switch (modal) {
    case "return":
      return <ReturnModal t={t} onClose={onClose} onDone={onDone} />;
    case "hold":
      return <HoldModal t={t} onClose={onClose} onDone={onDone} />;
    case "forward":
      return (
        <ForwardModal
          t={t}
          isLead={isLead}
          onClose={onClose}
          onDone={onDone}
          onNeedsVersion={() => navigate(`/t/${id}/version`)}
        />
      );
    case "replay":
      return (
        <ReplayOverlay
          title={`${t.key} ${t.title}`}
          subtitle={`The report in context on ${workspaceName}'s map (draft)`}
          load={() => fetchReportReplay(id)}
          onClose={onClose}
        />
      );
    case null:
      return null;
  }
}
