// The TTP reports that name a system, with the role the system plays in each.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Empty } from "@shared/ui/Empty";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import type { SystemHub, TeamStatus } from "@shared/types";
import { ttpHref } from "../data";

/** A report's status as the authoring team sees it (the Intel stages read "Under review"). */
const TTP_STATUS: Record<string, TeamStatus> = {
  draft: { code: "draft", label: "Draft", stage: null },
  submitted: { code: "under_review", label: "Under review", stage: null },
  intel_review: { code: "under_review", label: "Under review", stage: null },
  external_review: { code: "under_review", label: "Under review", stage: null },
  with_management: { code: "under_review", label: "Under review", stage: null },
  returned: { code: "returned", label: "Returned", stage: null },
  accepted: { code: "accepted", label: "Accepted", stage: null },
  withdrawn: { code: "withdrawn", label: "Withdrawn", stage: null },
};
const ROLE_LABEL: Record<string, string> = { source: "source", target: "target", affected: "affected" };

export interface SystemTtpsProps {
  wsId: string;
  reports: SystemHub["ttp_reports"];
}

/** The TTP reports that name this system: links to their drawers, with status and role. */
export function SystemTtps({ wsId, reports }: SystemTtpsProps): ReactElement {
  if (!reports.length) return <Empty title="No TTP report names this system yet" />;
  return (
    <ul className="sys-list">
      {reports.map((t) => (
        <li key={t.id}>
          <Link
            to={ttpHref(wsId, t.investigation_id, t.id)}
            className="grow col"
            style={{ gap: 2, alignItems: "flex-start" }}
          >
            <span className="row" style={{ gap: 6 }}>
              <TtpKey k={t.key} />
              <span className="ellipsis">{t.title}</span>
            </span>
            <TechniqueLabel attackId={t.attack_id} name={t.technique_name} />
          </Link>
          <span className="col small" style={{ alignItems: "flex-end", gap: 3 }}>
            <TtpStatusPill status={TTP_STATUS[t.status] ?? { code: t.status, label: t.status, stage: null }} />
            <span className="muted">{ROLE_LABEL[t.role] || t.role}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
