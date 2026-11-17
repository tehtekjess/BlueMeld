import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Undo2 } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago } from "@shared/format";
import type { ReturnedFeedback, TTPReport } from "@shared/types";
import { FeedbackQuestions } from "./FeedbackQuestions";

interface ReportCalloutsProps {
  t: TTPReport;
  isLead: boolean;
}

/** Notes under the header: why the report came back, that it was withdrawn, or that Management has it. */
export function ReportCallouts({ t, isLead }: ReportCalloutsProps): ReactElement {
  const labels = useLabels();
  return (
    <>
      {t.returned_feedback && t.raw_status === "returned" && <ReturnedCallout f={t.returned_feedback} />}
      {t.raw_status === "withdrawn" && (
        <div className="callout reader-callout small">
          Withdrawn{t.withdrawn_reason ? `: ${t.withdrawn_reason}` : ""}.
        </div>
      )}
      {t.raw_status === "with_management" && t.current_version && (
        <div className="callout callout-info reader-callout small">
          With {labels.management} as <Link to={`/versions/${t.current_version.id}`}>v{t.current_version.number}</Link>,
          forwarded {ago(t.current_version.created_at)}.{" "}
          {isLead ? "Recall the version from the Versions tab if it needs correction." : ""}
        </div>
      )}
    </>
  );
}

function ReturnedCallout({ f }: { f: ReturnedFeedback }): ReactElement {
  return (
    <div className="callout callout-warn reader-callout small">
      <Undo2 size={15} />
      <div>
        <b>
          {f.recall ? `v${f.version} recalled by` : "Returned by"} {f.stage_label}
        </b>{" "}
        {ago(f.at)}
        {f.feedback && <div style={{ whiteSpace: "pre-wrap" }}>{f.feedback}</div>}
        <FeedbackQuestions questions={f.questions} />
      </div>
    </div>
  );
}
