import type { ReactElement } from "react";
import { CheckCircle2 } from "lucide-react";
import { useLabels } from "@shared/auth";
import type { Gap, TTPReport } from "@shared/types";

/** The report's open gaps and the waived ones, with who waived each and at which stage. */
export function GapsSection({ t }: { t: TTPReport }): ReactElement {
  const labels = useLabels();
  const waived = t.stored_gaps.filter((g) => g.waived);
  const openGaps = t.gaps.filter((g) => !g.waived);
  return (
    <section className="col" style={{ gap: 6 }}>
      <div className="section-title">Gaps</div>
      {!openGaps.length && !waived.length && (
        <div className="callout callout-ok small">
          <CheckCircle2 size={14} /> The template is satisfied.
        </div>
      )}
      {openGaps.length > 0 && (
        <ul className="gap-list">
          {openGaps.map((g, i) => (
            <li key={g.id || i} className={g.blocking ? "blocking" : ""}>
              <div className="small">{g.text}</div>
            </li>
          ))}
        </ul>
      )}
      {waived.length > 0 && (
        <>
          <div className="muted small">Waived</div>
          <ul className="gap-list">
            {waived.map((g) => (
              <li key={g.id} className="waived">
                <div className="small">{g.text}</div>
                <div className="tiny">
                  <span className="badge badge-outline">waived</span> {g.waiver_reason}
                </div>
                <div className="tiny muted">{waiverLine(g, labels.intel_cell)}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Who waived a stored gap and at which stage: the team at submit, or the Intel lead in the version check. */
function waiverLine(g: Gap, cell: string): string {
  const who = g.waived_by_name || "";
  if (g.source === "version")
    return who
      ? `Waived by ${who} (${cell} lead) in the version check`
      : `Waived by the ${cell} lead in the version check`;
  return who ? `Waived by ${who} (team) at submit` : "Waived by the team at submit";
}
