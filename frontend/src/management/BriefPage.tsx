import { useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { PlayCircle } from "lucide-react";
import { useLabels } from "@shared/auth";
import { fmtTime, plural } from "@shared/format";
import type { BriefVersion } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { Tlp } from "@shared/ui/Tlp";
import { ActorTitle } from "./actors/ActorTitle";
import { BriefAcknowledge } from "./actors/BriefAcknowledge";
import { BriefReplay } from "./actors/BriefReplay";
import { SummaryTiles } from "./actors/SummaryTiles";
import { Techniques } from "./actors/Techniques";
import { Where } from "./actors/Where";
import { BackLink } from "./BackLink";
import { isNotFound, useBrief } from "./data";
import { MovedFromBrief } from "./MovedFromBrief";
import { PageUnavailable } from "./PageUnavailable";
import { VersionLine } from "./VersionLine";

/** A published, immutable actor brief: the text, the summary at the time, the reports it
 * covers, and a frozen replay. Management acknowledges it. */
export function BriefPage(): ReactElement {
  const { id } = useParams();
  // keyed by the brief, so one brief's open replay never carries over to another's
  return <BriefView key={id} id={id} />;
}

function BriefView({ id }: { id: string | undefined }): ReactElement {
  const { data: b, isLoading, error, refetch } = useBrief(id);
  const [replay, setReplay] = useState(false);
  if (isLoading) return <Loading />;
  // a failed refetch keeps the brief on screen; a refusal (above clearance) does not
  if (!b || isNotFound(error))
    return (
      <PageUnavailable
        backTo="/actors"
        backLabel="Threat actors"
        error={error}
        errorTitle="Could not load this brief"
        onRetry={() => refetch()}
      >
        <Empty title="This brief is not available">It may be above your TLP clearance.</Empty>
      </PageUnavailable>
    );
  const actor = b.threat_actor;

  return (
    <div className="page mg-page">
      <BackLink to={actor ? `/actors/${actor.id}` : "/actors"} label={actor ? actor.name : "Threat actors"} />
      <BriefHeader b={b} />
      <MovedFromBrief b={b} full />

      <div className="mg-vgrid">
        <aside className="mg-vside">
          <BriefAcknowledge b={b} />
          <Where s={b.summary} />
        </aside>
        <main className="mg-vmain">
          <section className="panel mg-leadpanel">
            <div className="section-title">The brief</div>
            {b.brief_text ? <p className="mg-brief-text">{b.brief_text}</p> : <p className="muted">No text.</p>}
            <button type="button" className="mg-replay-btn" onClick={() => setReplay(true)}>
              <PlayCircle size={30} />
              <span>
                <b>Replay as briefed</b>
                <span className="small">
                  The {plural(b.report_count, "report")} this brief covers, frozen at publication
                </span>
              </span>
            </button>
          </section>
          <SummaryTiles s={b.summary} />
          <Techniques s={b.summary} />
          <BriefReports b={b} />
        </main>
      </div>
      {replay && (
        <BriefReplay id={b.id} name={actor?.name || "Actor"} version={b.number} onClose={() => setReplay(false)} />
      )}
    </div>
  );
}

function BriefHeader({ b }: { b: BriefVersion }): ReactElement {
  const labels = useLabels();
  const actor = b.threat_actor;
  return (
    <header className="mg-vhead">
      <div className="row-wrap">
        <Tlp tlp={b.tlp} />
        <span className="badge">Brief v{b.number}</span>
        <span className="muted small">
          Published {fmtTime(b.published_at)}
          {b.published_by_name ? ` by ${b.published_by_name}` : ` by the ${labels.intel_cell || "Intel cell"}`}
        </span>
      </div>
      <h1>{actor ? <ActorTitle a={actor} /> : "Actor brief"}</h1>
      {b.change_note && <div className="muted">{b.change_note}</div>}
    </header>
  );
}

function BriefReports({ b }: { b: BriefVersion }): ReactElement {
  const versions = b.versions ?? [];
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Reports in this brief</h3>
        <span className="badge">{versions.length}</span>
      </div>
      <div className="panel-pad">
        {versions.length === 0 ? (
          <div className="muted small">No reports within your TLP clearance.</div>
        ) : (
          <ul className="mg-rows tight">
            {versions.map((v) => (
              <li key={v.id}>
                <VersionLine v={v} showActor={false} compact />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
