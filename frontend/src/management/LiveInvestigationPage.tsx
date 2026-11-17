import { useState, type ReactElement } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { Eye, Link2 } from "lucide-react";
import { useLabels, useMe } from "@shared/auth";
import { ago } from "@shared/format";
import { useLiveInvalidate } from "@shared/live";
import { TeamBadge } from "@shared/teams";
import type { Investigation, ManagementInvestigation } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { StatusPill } from "@shared/ui/StatusPill";
import { BackLink } from "./BackLink";
import { CommentBox, type ReportOption } from "./CommentBox";
import { isNotFound, mk, useLiveInvestigation } from "./data";
import { LiveReports } from "./live/LiveReports";
import { LiveTabs, type LiveTab } from "./live/LiveTabs";
import { VettedBadge } from "./live/VettedBadge";
import { PageUnavailable } from "./PageUnavailable";
import { SuggestDialog } from "./SuggestDialog";

/** The live investigation behind a report, read-only. Vetted items are in a report Management
 * has; working items are the team's work in progress. Management can comment or suggest a
 * change to a report. */
export function LiveInvestigationPage(): ReactElement {
  const { id } = useParams();
  const [params] = useSearchParams();
  const fromVersion = params.get("v") || undefined;
  // keyed by the investigation (and the report it was opened from), so a comment being written or a choice
  // made on one never carries over to another
  return <LiveInvestigationView key={`${id ?? ""}:${fromVersion ?? ""}`} id={id} fromVersion={fromVersion} />;
}

interface LiveInvestigationViewProps {
  id: string | undefined;
  /** The report version the page was opened from (`?v=`). */
  fromVersion: string | undefined;
}

function LiveInvestigationView({ id, fromVersion }: LiveInvestigationViewProps): ReactElement {
  const { data, isLoading, error, refetch } = useLiveInvestigation(id);
  useLiveInvalidate([id ? `inv:${id}` : null], [mk.inv(id)]); // the team's work as it happens
  const [tab, setTab] = useState<LiveTab>("stream");
  const [suggest, setSuggest] = useState<null | { observableId?: string }>(null);
  const labels = useLabels();
  const back = backLink(fromVersion, useLocation().state, labels.investigations || "Investigations");

  if (isLoading) return <Loading />;
  // a failed refetch keeps the board on screen; a refusal (no visible version relies on it any more) does not
  if (!data || isNotFound(error)) return <Unavailable back={back} error={error} onRetry={() => void refetch()} />;

  const inv = data.investigation;
  const { done, reports, defaultVer } = commentChoices(data, fromVersion);

  return (
    <div className="page mg-page mg-live">
      <BackLink to={back.to} label={back.label} />
      <LiveHeader inv={inv} workspaceName={data.workspace_name} />
      <LiveIntro />
      <div className="mg-vgrid">
        <aside className="mg-vside">
          <LiveReports reports={data.ttp_reports} />
          <TalkToTheTeam
            inv={inv}
            done={done}
            reports={reports}
            defaultVersionId={defaultVer}
            onSuggest={() => setSuggest({})}
          />
        </aside>

        <main className="mg-vmain">
          <LiveSummary inv={inv} />
          <LiveTabs
            data={data}
            tab={tab}
            onTab={setTab}
            onSuggest={reports.length ? (observableId) => setSuggest({ observableId }) : undefined}
          />
        </main>
      </div>
      {suggest && (
        <SuggestDialog
          invId={inv.id}
          versionId={defaultVer}
          observableId={suggest.observableId}
          onClose={() => setSuggest(null)}
        />
      )}
    </div>
  );
}

interface UnavailableProps {
  back: { to: string; label: string };
  error: unknown;
  onRetry: () => void;
}

/** The board can't be opened: Management may not see it (any more), or it failed to load. */
function Unavailable({ back, error, onRetry }: UnavailableProps): ReactElement {
  const readsLive = useMe().org.management_view === "live";
  return (
    <PageUnavailable
      backTo={back.to}
      backLabel={back.label}
      error={error}
      errorTitle="Could not load this investigation"
      onRetry={onRetry}
    >
      <Empty icon={<Eye size={28} />} title="This investigation is not available">
        {readsLive
          ? "It was not found: it may have been removed."
          : "You can open an investigation once a report you have received relies on it."}
      </Empty>
    </PageUnavailable>
  );
}

interface TalkToTheTeamProps {
  inv: Investigation;
  /** The board is closed or merged: it takes no comments. */
  done: boolean;
  reports: ReportOption[];
  defaultVersionId: string | undefined;
  onSuggest: () => void;
}

/** A comment for the team, or a suggested change to one of the board's reports; neither on a closed board. */
function TalkToTheTeam({ inv, done, reports, defaultVersionId, onSuggest }: TalkToTheTeamProps): ReactElement {
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Talk to the team</h3>
      </div>
      <div className="panel-pad col" style={{ gap: 10 }}>
        {done ? (
          <ClosedNote inv={inv} />
        ) : (
          <CommentBox invId={inv.id} reports={reports} defaultVersionId={defaultVersionId} />
        )}
        {reports.length > 0 && (
          <Button icon={<Link2 size={15} />} onClick={onSuggest}>
            Suggest a change to a report
          </Button>
        )}
      </div>
    </div>
  );
}

/** Back to the report the user came from, else to the board list as it was filtered (when it opened the board), else
 * to the report list. */
function backLink(fromVersion: string | undefined, state: unknown, boards: string): { to: string; label: string } {
  if (fromVersion) return { to: `/v/${fromVersion}`, label: "Back to the report" };
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from === "string" && from.startsWith("/boards")) return { to: from, label: boards };
  return { to: "/versions", label: "Reports" };
}

/** In place of the comment box on a board that is closed, or merged into another (which it links to). */
function ClosedNote({ inv }: { inv: Investigation }): ReactElement {
  if (inv.raw_status === "merged" && inv.merged_into_id)
    return (
      <p className="muted small">
        This board was merged into another, which takes the comments:{" "}
        <Link to={`/i/${inv.merged_into_id}`}>open it</Link>.
      </p>
    );
  return <p className="muted small">The board is closed, so it takes no more comments.</p>;
}

/** What a comment can be about: the board's reports that reached Management, the one the page was opened from
 * first; none on a closed or merged board, which takes no comments (the server refuses them). */
function commentChoices(
  data: ManagementInvestigation,
  fromVersion: string | undefined,
): { done: boolean; reports: ReportOption[]; defaultVer: string | undefined } {
  const done = data.investigation.raw_status === "closed" || data.investigation.raw_status === "merged";
  const reports = done ? [] : reportOptions(data);
  return { done, reports, defaultVer: reports.some((r) => r.version_id === fromVersion) ? fromVersion : undefined };
}

/** The investigation's reports that reached Management, as choices for a comment. */
function reportOptions(data: ManagementInvestigation): ReportOption[] {
  return data.ttp_reports.flatMap((r) =>
    r.version_id ? [{ version_id: r.version_id, label: `${r.key}${r.attack_id ? ` (${r.attack_id})` : ""}` }] : [],
  );
}

function LiveHeader({ inv, workspaceName }: { inv: Investigation; workspaceName: string }): ReactElement {
  return (
    <header className="mg-vhead">
      <div className="row-wrap">
        <TeamBadge workspaceId={inv.workspace_id} name={workspaceName} size="md" />
        <StatusPill status={inv.status} />
        <span className="muted small">
          investigation #{inv.number} · last activity {ago(inv.last_activity_at)}
        </span>
        <span className="badge badge-outline">
          <Eye size={11} /> live, read-only
        </span>
      </div>
      <h1>{inv.title}</h1>
    </header>
  );
}

function LiveIntro(): ReactElement {
  const labels = useLabels();
  return (
    <div className="callout callout-info small">
      <div>
        This is the team's working space, as it is right now. Items marked <VettedBadge vetted /> appear in a report you
        have received, reviewed by the {labels.intel_cell || "Intel cell"}; items marked <VettedBadge vetted={false} />{" "}
        are in none you have received.
      </div>
    </div>
  );
}

/** The team's summary and assessment, when they wrote one. */
function LiveSummary({ inv }: { inv: Investigation }): ReactElement | null {
  if (!inv.management_summary && !inv.assessment) return null;
  return (
    <section className="panel mg-leadpanel">
      {inv.management_summary && (
        <>
          <div className="section-title">The team's summary</div>
          <p className="mg-lead">{inv.management_summary}</p>
        </>
      )}
      {inv.assessment && (
        <div className="small">
          <span className="label">Team's assessment</span> {inv.assessment}
          {inv.assessment_confidence && <span className="muted"> ({inv.assessment_confidence} confidence)</span>}
        </div>
      )}
    </section>
  );
}
