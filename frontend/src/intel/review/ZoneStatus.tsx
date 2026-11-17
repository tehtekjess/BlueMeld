import type { ReactElement } from "react";
import { Undo2 } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago } from "@shared/format";
import type { ReturnedFeedback, TTPReport } from "@shared/types";
import { ClaimButton } from "./ClaimButton";
import { FeedbackQuestions } from "./FeedbackQuestions";

interface ZoneStatusProps {
  t: TTPReport;
  isLead: boolean;
  underReview: boolean;
  onClaimed: () => void;
}

/** The Intel zone's heading and why it is (or is not) editable now. */
export function ZoneStatus({ t, isLead, underReview, onClaimed }: ZoneStatusProps): ReactElement {
  const labels = useLabels();
  return (
    <section>
      <h3 className="rview-h">
        Intel zone <span className="badge badge-intel">{labels.intel_cell}</span>
      </h3>
      {t.raw_status === "submitted" && (
        <div className="callout callout-info small row-wrap">
          <span className="grow">
            Submitted and not yet claimed. Claim it to start the review; the team sees "Under review".
          </span>
          <ClaimButton id={t.id} onDone={onClaimed} />
        </div>
      )}
      {!underReview && (
        <div className="callout small">
          The report is {t.status_label.label.toLowerCase()}; the Intel zone is read-only until it is submitted again.
        </div>
      )}
      {t.raw_status === "with_management" && !isLead && (
        <div className="callout small">
          With {labels.management}: only the {labels.intel_cell} lead can change the Intel zone now.
        </div>
      )}
      {t.returned_feedback && t.raw_status !== "returned" && <LastReturn f={t.returned_feedback} />}
    </section>
  );
}

/** The last return or recall, while the report is under review again. */
function LastReturn({ f }: { f: ReturnedFeedback }): ReactElement {
  return (
    <div className="callout small" style={{ marginTop: 8 }}>
      <Undo2 size={14} />
      <div>
        Last {f.recall ? "recalled" : "returned"} by {f.stage_label} {ago(f.at)}
        {f.version ? ` (v${f.version})` : ""}
        {f.feedback && <div className="muted">{f.feedback}</div>}
        <FeedbackQuestions questions={f.questions} />
      </div>
    </div>
  );
}
