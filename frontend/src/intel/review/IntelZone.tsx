import type { ReactElement } from "react";
import { toast } from "@shared/toast";
import type { TTPReport } from "@shared/types";
import { NoteComposer } from "../common/stream/NoteComposer";
import { AssessmentSection } from "./AssessmentSection";
import { AttributionSection } from "./AttributionSection";
import { postReportComment } from "./data";
import { GapsSection } from "./GapsSection";
import { IocVetting } from "./IocVetting";
import { useZoneForm } from "./useZoneForm";
import { zoneRights } from "./zoneForm";
import { ZoneStatus } from "./ZoneStatus";

interface IntelZoneProps {
  t: TTPReport;
  isLead: boolean;
  /** Called after any change the zone makes (save, claim, IOC decision, comment, re-attribution). */
  onSaved: () => void;
  onObservable: (id: string) => void;
}

/** The Intel zone. Analysts edit attribution, assessment, and TLP while the report is with the
 * Intel cell or an external stage; only the Intel lead finalizes the management text. */
export function IntelZone({ t, isLead, onSaved, onObservable }: IntelZoneProps): ReactElement {
  const rights = zoneRights(t, isLead);
  const zone = useZoneForm(t, rights.canFinalize, onSaved);
  return (
    <div className="col intel-zone" style={{ gap: 16 }}>
      <ZoneStatus t={t} isLead={isLead} underReview={rights.underReview} onClaimed={onSaved} />
      <AttributionSection t={t} isLead={isLead} rights={rights} zone={zone} onMoved={onSaved} />
      <AssessmentSection rights={rights} zone={zone} />
      <IocVetting t={t} onObservable={onObservable} onDecided={onSaved} />
      <ZoneComment t={t} onPosted={onSaved} />
      <GapsSection t={t} />
    </div>
  );
}

/** A comment to the team, posted on the origin board and anchored to the report. */
function ZoneComment({ t, onPosted }: { t: TTPReport; onPosted: () => void }): ReactElement {
  return (
    <section className="col" style={{ gap: 6 }}>
      <div className="section-title">Comment to the team</div>
      <p className="muted small" style={{ margin: 0 }}>
        Posted on the origin board, anchored to {t.key}. To send the report back, use Return.
      </p>
      <NoteComposer
        placeholder="Ask for context, suggest a pivot…"
        onPost={async (text) => {
          await postReportComment(t.id, text);
          toast(`Comment posted on ${t.key}`);
          onPosted();
        }}
      />
    </section>
  );
}
