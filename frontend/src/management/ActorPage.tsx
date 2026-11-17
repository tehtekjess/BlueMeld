import { useState, type ReactElement } from "react";
import { useParams } from "react-router-dom";
import { useLabels } from "@shared/auth";
import type { ActorProfile } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { ActorLead } from "./actors/ActorLead";
import { ActorReplay } from "./actors/ActorReplay";
import { ActorReports } from "./actors/ActorReports";
import { ActorTitle } from "./actors/ActorTitle";
import { BriefHistory } from "./actors/BriefHistory";
import { SummaryTiles } from "./actors/SummaryTiles";
import { Techniques } from "./actors/Techniques";
import { Where } from "./actors/Where";
import { BackLink } from "./BackLink";
import { ACTOR_KIND_LABEL } from "./constants";
import { isNotFound, useActor, useAcks } from "./data";
import { PageUnavailable } from "./PageUnavailable";

/** One actor: published briefs, what it did (techniques, where), its reports, and a replay. */
export function ActorPage(): ReactElement {
  const { id } = useParams();
  // keyed by the actor, so one actor's open replay never carries over to another's
  return <ActorView key={id} id={id} />;
}

function ActorView({ id }: { id: string | undefined }): ReactElement {
  const { data: a, isLoading, error, refetch } = useActor(id);
  const acks = useAcks();
  const [replay, setReplay] = useState(false);
  if (isLoading) return <Loading />;
  // a failed refetch keeps the actor on screen; a refusal does not
  if (!a || isNotFound(error))
    return (
      <PageUnavailable
        backTo="/actors"
        backLabel="Threat actors"
        error={error}
        errorTitle="Could not load this actor"
        onRetry={() => refetch()}
      >
        <Empty title="This actor is not available" />
      </PageUnavailable>
    );
  const versions = a.versions ?? [];
  const pending = versions.filter((v) => v.state === "pending");

  return (
    <div className="page mg-page">
      <BackLink to="/actors" label="Threat actors" />
      <ActorHeader a={a} />
      <SummaryTiles
        s={a.summary}
        extra={pending.length ? { label: "Awaiting your decision", value: pending.length } : undefined}
      />
      <div className="mg-vgrid">
        <aside className="mg-vside">
          <BriefHistory briefs={a.brief_versions} acks={acks.data} />
          <Where s={a.summary} />
        </aside>
        <main className="mg-vmain">
          <ActorLead a={a} canReplay={versions.length > 0} onReplay={() => setReplay(true)} />
          <Techniques s={a.summary} />
          <ActorReports versions={versions} />
        </main>
      </div>
      {replay && <ActorReplay actorId={a.id} name={a.name} onClose={() => setReplay(false)} />}
    </div>
  );
}

function ActorHeader({ a }: { a: ActorProfile }): ReactElement {
  const labels = useLabels();
  return (
    <header className="mg-vhead">
      <div className="row-wrap">
        <span className="badge">{ACTOR_KIND_LABEL[a.kind] || a.kind}</span>
        {a.curation === "proposed" && (
          <span className="badge badge-outline">
            proposed by a team, not yet curated by the {labels.intel_cell || "Intel cell"}
          </span>
        )}
        {a.attack_group_id && <span className="badge badge-outline mono">{a.attack_group_id}</span>}
      </div>
      <h1>
        <ActorTitle a={a} />
      </h1>
      {a.aliases.length > 0 && <div className="muted">Also known as {a.aliases.join(", ")}</div>}
      {a.description && <p className="mg-actor-desc">{a.description}</p>}
    </header>
  );
}
