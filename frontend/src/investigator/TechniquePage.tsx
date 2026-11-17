import type { ReactElement } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { api, isNotFound, qs } from "@shared/api";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { tacticLabel } from "@shared/format";
import { ActorBadge } from "@shared/ttp/ActorBadge";
import { CompletenessMeter } from "@shared/ttp/CompletenessMeter";
import { TtpKey } from "@shared/ttp/TtpKey";
import { TtpStatusPill } from "@shared/ttp/TtpStatusPill";
import type { ResolvedTemplate, TTPReportRow } from "@shared/types";
import type { TechniqueDetail } from "./attack";
import { STALE_CONFIG_MS } from "./constants";
import { ttpHref } from "./data";
import { TemplateSummary } from "./TemplateSummary";

/** One ATT&CK technique: the team's TTP reports on it, what a report on it needs (its resolved
 * template), and MITRE's description. */
export function TechniquePage(): ReactElement {
  const { wsId = "", techId = "" } = useParams();
  const q = useQuery({
    queryKey: ["technique", techId, wsId],
    queryFn: () => api.get<TechniqueDetail>(`/techniques/${techId}?workspace_id=${wsId}`),
  });
  const tpl = useQuery({
    queryKey: ["ttp-template-resolve", techId],
    queryFn: () => api.get<ResolvedTemplate>(`/ttp-templates/resolve${qs({ attack_id: techId })}`),
    staleTime: STALE_CONFIG_MS,
  });
  // withdrawn reports are left out, as on the matrix
  const reports = useQuery({
    queryKey: ["ws-ttps", wsId, "attack", techId],
    queryFn: () =>
      api.get<TTPReportRow[]>(
        `/workspaces/${wsId}/ttp-reports${qs({ attack_id: techId, include_withdrawn: "false" })}`,
      ),
  });
  if (q.isLoading) return <Loading />;
  if (queryFailed(q) && !isNotFound(q.error))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the technique" />;
  if (!q.data) return <Empty title="Technique not found" />;
  const t = q.data;
  return (
    <div className="page" style={{ maxWidth: 960 }}>
      <Link to={`/w/${wsId}/attack`} className="btn btn-ghost btn-sm" style={{ marginBottom: 10 }}>
        <ArrowLeft size={14} /> Matrix
      </Link>
      <div className="page-head">
        <div className="titles">
          <div className="mono muted">{t.attack_id}</div>
          <h1>{t.name}</h1>
          <div className="sub">{t.tactics.map(tacticLabel).join(" · ")}</div>
        </div>
        {t.url && (
          <a className="btn btn-sm" href={t.url} target="_blank" rel="noreferrer">
            MITRE <ExternalLink size={13} />
          </a>
        )}
      </div>
      <div className="stack-lg">
        <div className="panel panel-pad">
          <div className="section-title">Your team's TTP reports on it</div>
          <TechniqueReports wsId={wsId} t={t} reports={reports} />
          <OwnInvestigations wsId={wsId} t={t} />
        </div>
        <div className="panel panel-pad">
          <div className="section-title">What a report on this technique needs</div>
          <TemplatePanel tpl={tpl} />
        </div>
        <TechniqueAbout wsId={wsId} t={t} />
      </div>
    </div>
  );
}

function TechniqueReports({
  wsId,
  t,
  reports,
}: {
  wsId: string;
  t: TechniqueDetail;
  reports: UseQueryResult<TTPReportRow[]>;
}): ReactElement {
  if (reports.isLoading) return <Loading />;
  if (queryFailed(reports))
    return <LoadError error={reports.error} onRetry={() => reports.refetch()} title="Could not load the reports" />;
  if (!reports.data?.length)
    return <div className="muted small">None yet. A TTP report starts from an investigation board.</div>;
  return (
    <ul className="tech-ttps">
      {reports.data.map((r) => (
        <li key={r.id}>
          <Link to={ttpHref(wsId, r.investigation_id, r.id)} className="tech-ttp">
            <TtpKey k={r.key} />
            <span className="grow ellipsis">
              {r.title}
              {r.attack_id && r.attack_id !== t.attack_id && <span className="mono faint small"> {r.attack_id}</span>}
            </span>
            {r.threat_actor && <ActorBadge actor={r.threat_actor} size="sm" />}
            {r.completeness && <CompletenessMeter c={r.completeness} compact />}
            {r.status_label && <TtpStatusPill status={r.status_label} />}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The boards the team's own reports on exactly this technique come from. */
function OwnInvestigations({ wsId, t }: { wsId: string; t: TechniqueDetail }): ReactElement | null {
  if (!t.own_investigations.length) return null;
  return (
    <div className="small muted" style={{ marginTop: 8 }}>
      From{" "}
      {t.own_investigations.map((i, n) => (
        <span key={i.id}>
          {n > 0 && ", "}
          <Link to={`/w/${wsId}/i/${i.id}`}>
            #{i.number} {i.title}
          </Link>
        </span>
      ))}
    </div>
  );
}

/** The resolved template; "No template." when none resolves (404), a load error with Try again otherwise. */
function TemplatePanel({ tpl }: { tpl: UseQueryResult<ResolvedTemplate> }): ReactElement {
  if (isNotFound(tpl.error) && !tpl.data) return <div className="muted small">No template.</div>;
  return (
    <QueryView query={tpl} errorTitle="Could not load the template">
      {(data) => <TemplateSummary tpl={data} />}
    </QueryView>
  );
}

/** MITRE's description, detection notes, and the parent and sub-techniques. */
function TechniqueAbout({ wsId, t }: { wsId: string; t: TechniqueDetail }): ReactElement {
  return (
    <div className="panel panel-pad stack-lg">
      {t.gloss && <p className="muted">In plain language: {t.gloss}.</p>}
      <p style={{ whiteSpace: "pre-wrap" }}>{t.description}</p>
      {t.detection && (
        <div>
          <div className="section-title">Detection</div>
          <p style={{ whiteSpace: "pre-wrap" }}>{t.detection}</p>
        </div>
      )}
      {t.parent_id && (
        <p>
          Sub-technique of <Link to={`/w/${wsId}/attack/${t.parent_id}`}>{t.parent_id}</Link>
        </p>
      )}
      {t.subtechniques.length > 0 && (
        <div>
          <div className="section-title">Sub-techniques</div>
          <ul>
            {t.subtechniques.map((s) => (
              <li key={s.attack_id}>
                <Link to={`/w/${wsId}/attack/${s.attack_id}`}>
                  {s.attack_id} {s.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
