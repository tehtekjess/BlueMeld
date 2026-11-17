import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, Check } from "lucide-react";
import { useLabels } from "@shared/auth";
import { actorColor, ago, fmtUtc, plural } from "@shared/format";
import type { ActorGroup, BriefVersion, ThreatActor } from "@shared/types";
import { cx } from "@shared/ui/cx";
import { Tlp } from "@shared/ui/Tlp";
import { ACTOR_KIND_LABEL } from "../constants";
import { AcceptedBlock } from "./AcceptedBlock";
import { AwaitingBlock } from "./AwaitingBlock";

/** One actor: brief, reports awaiting a decision (bulk accept), accepted reports, and footprint. */
export function ActorSection({ g }: { g: ActorGroup }): ReactElement {
  const a = g.actor;
  const name = a?.name || "No actor assigned";
  const color = actorColor(a?.id, a?.is_default);
  return (
    <section className="panel mg-actor" style={{ borderTopColor: color }}>
      <header className="mg-actor-head">
        <ActorIdentity a={a} name={name} color={color} />
        {a && (
          <Link to={`/actors/${a.id}`} className="mg-open small">
            Actor page <ArrowRight size={14} />
          </Link>
        )}
      </header>
      {a?.description && <p className="mg-actor-desc">{a.description}</p>}

      <div className="mg-actor-grid">
        <div className="mg-actor-main">
          <AwaitingBlock versions={g.awaiting_decision} subject={`for ${name}`} showActor={false} />
          <AcceptedBlock versions={g.accepted} showActor={false} />
        </div>

        <aside className="mg-actor-side">
          {g.latest_brief ? <BriefCard brief={g.latest_brief} /> : a && <NoBrief />}
          <Footprint g={g} />
        </aside>
      </div>
    </section>
  );
}

interface ActorIdentityProps {
  a: ThreatActor | null;
  name: string;
  color: string;
}

function ActorIdentity({ a, name, color }: ActorIdentityProps): ReactElement {
  return (
    <div className="mg-actor-id">
      <span className="actor-dot" style={{ background: color }} />
      {a ? (
        <Link to={`/actors/${a.id}`} className="mg-actor-name">
          {name}
        </Link>
      ) : (
        <span className="mg-actor-name">{name}</span>
      )}
      {a && <ActorTags a={a} />}
    </div>
  );
}

function ActorTags({ a }: { a: ThreatActor }): ReactElement {
  return (
    <>
      <span className="badge">{ACTOR_KIND_LABEL[a.kind] || a.kind}</span>
      {a.curation === "proposed" && <span className="badge badge-outline">proposed by a team</span>}
      {a.aliases.length > 0 && <span className="muted small">also known as {a.aliases.join(", ")}</span>}
    </>
  );
}

function NoBrief(): ReactElement {
  return <div className="mg-brief-card empty small muted">No published brief yet.</div>;
}

/** The actor's latest published brief and whether this user acknowledged it. */
function BriefCard({ brief }: { brief: BriefVersion }): ReactElement {
  return (
    <Link to={`/briefs/${brief.id}`} className={cx("mg-brief-card", !brief.acknowledged && "unread")}>
      <div className="row-wrap">
        <BookOpen size={15} />
        <b>Actor brief v{brief.number}</b>
        <Tlp tlp={brief.tlp} />
      </div>
      <div className="small muted">
        published {ago(brief.published_at)} · {plural(brief.report_count, "report")}
      </div>
      {brief.change_note && <div className="small">{brief.change_note}</div>}
      {brief.acknowledged ? (
        <span className="badge badge-ok">
          <Check size={11} /> acknowledged
        </span>
      ) : (
        <span className="badge badge-warn">not yet acknowledged</span>
      )}
    </Link>
  );
}

/** When and where the actor was seen, its techniques, and the own systems it touched. */
function Footprint({ g }: { g: ActorGroup }): ReactElement {
  const labels = useLabels();
  const techNames = new Map(
    [...g.awaiting_decision, ...g.accepted].map((v) => [v.attack_id || "", v.technique?.name || ""]),
  );
  return (
    <dl className="kv mg-foot-kv">
      <dt>Seen</dt>
      <dd>{seenRange(g)}</dd>
      <dt>{labels.workspaces || "Teams"}</dt>
      <dd>{g.workspaces.join(", ") || "—"}</dd>
      <dt>Techniques</dt>
      <dd>
        <span className="row-wrap">
          {g.techniques.map((t) => (
            <span key={t} className="badge badge-outline mono" title={techNames.get(t) || undefined}>
              {t}
            </span>
          ))}
        </span>
      </dd>
      <dt>Own systems</dt>
      <dd>{g.blue_systems.length ? g.blue_systems.join(", ") : "—"}</dd>
    </dl>
  );
}

/** "2026-09-01 10:00Z → 2026-09-03 14:20Z", one time when first and last are the same, "—" when unknown. */
function seenRange(g: ActorGroup): string {
  if (!g.first_seen) return "—";
  const last = g.last_seen && g.last_seen !== g.first_seen ? ` → ${fmtUtc(g.last_seen, "minute")}` : "";
  return `${fmtUtc(g.first_seen, "minute")}${last}`;
}
