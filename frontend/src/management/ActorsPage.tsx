import { useMemo, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRight, Users } from "lucide-react";
import { actorColor, plural } from "@shared/format";
import type { ThreatActor } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { ActorTitle } from "./actors/ActorTitle";
import { ACTOR_KIND_LABEL } from "./constants";
import { useActors } from "./data";

/** Every threat actor in the catalog, with how many reports Management has for each. */
export function ActorsPage(): ReactElement {
  const query = useActors();
  const rows = useMemo(() => byStanding(query.data ?? []), [query.data]);
  return (
    <div className="page mg-page">
      <div className="page-head">
        <div className="titles">
          <h1>Threat actors</h1>
          <div className="sub">
            Who is behind the activity, as far as the analysts can tell. Open an actor for its brief, its reports, and a
            replay of what it did.
          </div>
        </div>
      </div>
      <ActorList query={query} rows={rows} />
    </div>
  );
}

/** Named actors before the default one, then by reports (most first), then by name. */
function byStanding(actors: ThreatActor[]): ThreatActor[] {
  return [...actors].sort(
    (a, b) =>
      Number(a.is_default) - Number(b.is_default) ||
      (b.counts?.reports ?? 0) - (a.counts?.reports ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

function ActorList({ query, rows }: { query: UseQueryResult<ThreatActor[]>; rows: ThreatActor[] }): ReactElement {
  if (query.isLoading) return <Loading />;
  if (query.error && !query.data)
    return <LoadError error={query.error} title="Could not load the threat actors" onRetry={() => query.refetch()} />;
  if (rows.length === 0) return <Empty icon={<Users size={28} />} title="No threat actors yet" />;
  return (
    <ul className="mg-actor-list">
      {rows.map((a) => (
        <li key={a.id}>
          <ActorCard a={a} />
        </li>
      ))}
    </ul>
  );
}

function ActorCard({ a }: { a: ThreatActor }): ReactElement {
  const c = a.counts ?? { reports: 0, accepted: 0, pending: 0 };
  return (
    <Link
      to={`/actors/${a.id}`}
      className={cx("mg-actor-card", !c.reports && "quiet")}
      style={{ borderLeftColor: actorColor(a.id, a.is_default) }}
    >
      <div className="row-wrap">
        <ActorTitle a={a} size="md" />
        <span className="badge">{ACTOR_KIND_LABEL[a.kind] || a.kind}</span>
        {a.curation === "proposed" && <span className="badge badge-outline">proposed by a team</span>}
      </div>
      {a.aliases.length > 0 && <div className="small muted">also known as {a.aliases.join(", ")}</div>}
      {a.description && <p className="small mg-clamp">{a.description}</p>}
      <div className="row-wrap small">
        {c.pending > 0 && <span className="badge badge-accent">{c.pending} awaiting decision</span>}
        <span className="muted">{c.reports ? plural(c.accepted, "accepted report") : "No reports yet"}</span>
        <span className="spacer" />
        <ArrowRight size={15} className="faint" />
      </div>
    </Link>
  );
}
