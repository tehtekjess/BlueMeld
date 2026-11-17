import type { ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { Tabs } from "@shared/ui/Tabs";
import { TTPView } from "@shared/ttp/TTPView";
import { CompletenessMeter } from "@shared/ttp/CompletenessMeter";
import { UserLine } from "@shared/ttp/UserLine";
import type { TTPReport } from "@shared/types";
import { IntelZone } from "./IntelZone";
import { StreamTab } from "./StreamTab";
import { VersionsTab } from "./VersionsTab";

/** The review page's main tabs. */
export type ReviewTab = "report" | "stream" | "versions";

interface ReviewBodyProps {
  t: TTPReport;
  /** The report id from the URL. */
  id: string;
  isLead: boolean;
  tab: ReviewTab;
  onTab: (tab: ReviewTab) => void;
  /** Called after anything on the page changes the report. */
  onChanged: () => void;
  onObservable: (id: string) => void;
}

/** The report, its investigation stream or its versions on the left; the Intel zone on the right. */
export function ReviewBody({ t, id, isLead, tab, onTab, onChanged, onObservable }: ReviewBodyProps): ReactElement {
  return (
    <div className="reader-body reader-body-ttp">
      <section className="reader-main" aria-label="TTP report">
        <div className="reader-tabs">
          <Tabs
            value={tab}
            onChange={onTab}
            tabs={[
              { value: "report", label: "Report" },
              { value: "stream", label: "Investigation stream" },
              { value: "versions", label: "Versions" },
            ]}
          />
        </div>
        <div className="reader-main-body">
          {tab === "report" && <ReportTab t={t} onObservable={onObservable} />}
          {tab === "stream" && <StreamTab t={t} onObservable={onObservable} />}
          {tab === "versions" && <VersionsTab ttpId={id} isLead={isLead} onChanged={onChanged} />}
        </div>
      </section>
      <aside className="reader-side">
        <div className="reader-side-body">
          <IntelZone t={t} isLead={isLead} onSaved={onChanged} onObservable={onObservable} />
        </div>
      </aside>
    </div>
  );
}

function ReportTab({ t, onObservable }: { t: TTPReport; onObservable: (id: string) => void }): ReactElement {
  const navigate = useNavigate();
  return (
    <>
      <div className="row-wrap" style={{ marginBottom: 10 }}>
        <CompletenessMeter c={t.completeness} />
        <UserLine name={t.created_by_name} at={t.created_at} />
      </div>
      <TTPView
        ttp={t}
        audience="intel"
        onActor={(aid) => navigate(`/actors/${aid}`)}
        onInvestigation={(iid) => navigate(`/b/${iid}`)}
        onObservable={(o) => onObservable(o.observable_id)}
        sectionExtra={{
          observables: <span className="muted small">click one to see where else it is seen</span>,
        }}
      />
    </>
  );
}
